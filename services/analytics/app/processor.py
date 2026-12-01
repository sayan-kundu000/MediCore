from __future__ import annotations

import csv
import io
import math
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any

# Synthetic clinical unit and reference catalog (non-diagnostic operational validation)
UNIT_CATALOG: dict[str, dict[str, Any]] = {
    "2093-3": {"name": "Total Cholesterol (Synthetic)", "allowed_units": {"mg/dL", "mmol/L"}, "std_unit": "mg/dL", "factor_to_std": {"mg/dL": 1.0, "mmol/L": 38.67}},
    "718-7": {"name": "Hemoglobin (Synthetic)", "allowed_units": {"g/dL"}, "std_unit": "g/dL", "factor_to_std": {"g/dL": 1.0}},
    "2345-7": {"name": "Glucose Fasting (Synthetic)", "allowed_units": {"mg/dL", "mmol/L"}, "std_unit": "mg/dL", "factor_to_std": {"mg/dL": 1.0, "mmol/L": 18.018}},
    "6690-2": {"name": "WBC Count (Synthetic)", "allowed_units": {"10^9/L"}, "std_unit": "10^9/L", "factor_to_std": {"10^9/L": 1.0}},
}

ALLOWED_APPT_STATUSES = {"SCHEDULED", "CHECKED_IN", "IN_PROGRESS", "COMPLETED", "CANCELLED", "NO_SHOW"}
OPERATIONAL_DISCLAIMER = (
    "Operational analytics only. MediCore does not generate medical diagnoses or treatment recommendations."
)


@dataclass
class ValidationIssue:
    row_index: int
    code: str
    message: str


def _parse_iso(ts: str | None) -> datetime | None:
    if not ts or not isinstance(ts, str):
        return None
    cleaned = ts.strip()
    if cleaned.endswith("Z"):
        cleaned = cleaned[:-1] + "+00:00"
    try:
        return datetime.fromisoformat(cleaned)
    except ValueError:
        return None


def process_synthetic_lab_csv(csv_text: str) -> dict[str, Any]:
    if not csv_text or not csv_text.strip():
        return {
            "totalRows": 0,
            "validCount": 0,
            "rejectedCount": 0,
            "abnormalBreakdown": {},
            "validatedRows": [],
            "rejectedRows": [],
            "disclaimer": OPERATIONAL_DISCLAIMER,
        }

    reader = csv.DictReader(io.StringIO(csv_text.strip()))
    required_cols = {"sample_id", "test_code", "value", "unit", "ref_low", "ref_high"}
    if not reader.fieldnames or not required_cols.issubset(set(reader.fieldnames)):
        missing = sorted(required_cols - set(reader.fieldnames or []))
        raise ValueError(f"Missing required CSV columns: {', '.join(missing)}")

    validated: list[dict[str, Any]] = []
    rejected: list[dict[str, Any]] = []
    abnormal_counts = {"NORMAL": 0, "LOW": 0, "HIGH": 0, "CRITICAL": 0}

    for idx, row in enumerate(reader, start=1):
        sample_id = (row.get("sample_id") or "").strip()
        test_code = (row.get("test_code") or "").strip()
        unit = (row.get("unit") or "").strip()
        value_str = (row.get("value") or "").strip()
        low_str = (row.get("ref_low") or "").strip()
        high_str = (row.get("ref_high") or "").strip()

        if not sample_id or not test_code or not unit or not value_str or not low_str or not high_str:
            rejected.append({"row": idx, "sample_id": sample_id or None, "code": "MISSING_REQUIRED_FIELD"})
            continue

        try:
            raw_val = float(value_str)
            ref_low = float(low_str)
            ref_high = float(high_str)
        except ValueError:
            rejected.append({"row": idx, "sample_id": sample_id, "code": "INVALID_NUMERIC_VALUE"})
            continue

        if any(math.isnan(v) or math.isinf(v) for v in (raw_val, ref_low, ref_high)) or raw_val < 0 or ref_high < ref_low:
            rejected.append({"row": idx, "sample_id": sample_id, "code": "INVALID_RANGE_OR_VALUE"})
            continue

        catalog = UNIT_CATALOG.get(test_code)
        if catalog and unit not in catalog["allowed_units"]:
            rejected.append({"row": idx, "sample_id": sample_id, "code": "UNSUPPORTED_UNIT", "unit": unit})
            continue

        factor = catalog["factor_to_std"].get(unit, 1.0) if catalog else 1.0
        std_unit = catalog["std_unit"] if catalog else unit
        normalized_val = round(raw_val * factor, 3)

        if raw_val < ref_low * 0.6 or raw_val > ref_high * 1.5:
            flag = "CRITICAL"
        elif raw_val < ref_low:
            flag = "LOW"
        elif raw_val > ref_high:
            flag = "HIGH"
        else:
            flag = "NORMAL"

        abnormal_counts[flag] += 1
        validated.append(
            {
                "sampleId": sample_id,
                "testCode": test_code,
                "rawValue": raw_val,
                "rawUnit": unit,
                "normalizedValue": normalized_val,
                "normalizedUnit": std_unit,
                "referenceLow": ref_low,
                "referenceHigh": ref_high,
                "operationalFlag": flag,
            }
        )

    return {
        "totalRows": len(validated) + len(rejected),
        "validCount": len(validated),
        "rejectedCount": len(rejected),
        "abnormalBreakdown": abnormal_counts,
        "validatedRows": validated,
        "rejectedRows": rejected,
        "disclaimer": OPERATIONAL_DISCLAIMER,
    }


def compute_appointment_utilization(appointments: list[dict[str, Any]]) -> dict[str, Any]:
    total = len(appointments)
    by_status: dict[str, int] = {}
    by_department: dict[str, dict[str, int]] = {}
    malformed = 0

    for appt in appointments:
        status = str(appt.get("status", "")).upper()
        if status not in ALLOWED_APPT_STATUSES:
            malformed += 1
            continue
        by_status[status] = by_status.get(status, 0) + 1
        dept = str(appt.get("department_name") or appt.get("department") or "General")
        bucket = by_department.setdefault(dept, {"total": 0, "completed": 0, "cancelled": 0})
        bucket["total"] += 1
        if status == "COMPLETED":
            bucket["completed"] += 1
        elif status in {"CANCELLED", "NO_SHOW"}:
            bucket["cancelled"] += 1

    valid_total = total - malformed
    active_or_done = valid_total - by_status.get("CANCELLED", 0) - by_status.get("NO_SHOW", 0)
    utilization_pct = round((active_or_done / valid_total) * 100.0, 1) if valid_total > 0 else 0.0
    no_show_pct = round((by_status.get("NO_SHOW", 0) / valid_total) * 100.0, 1) if valid_total > 0 else 0.0

    return {
        "totalAppointments": valid_total,
        "malformedIgnored": malformed,
        "completedAppointments": by_status.get("COMPLETED", 0),
        "cancelledAppointments": by_status.get("CANCELLED", 0),
        "utilizationRatePercent": utilization_pct,
        "noShowRatePercent": no_show_pct,
        "byStatus": by_status,
        "byDepartment": by_department,
        "disclaimer": OPERATIONAL_DISCLAIMER,
    }


def compute_wait_times(appointments: list[dict[str, Any]]) -> dict[str, Any]:
    leads: list[float] = []
    for appt in appointments:
        sched = _parse_iso(appt.get("starts_at"))
        checked = _parse_iso(appt.get("checked_in_at"))
        if sched and checked:
            diff_min = (sched - checked).total_seconds() / 60.0
            if -240.0 <= diff_min <= 240.0:
                leads.append(round(diff_min, 2))

    avg_lead = round(sum(leads) / len(leads), 2) if leads else 0.0
    return {
        "sampleSize": len(leads),
        "averageCheckInLeadMinutes": avg_lead,
        "minCheckInLeadMinutes": min(leads) if leads else 0.0,
        "maxCheckInLeadMinutes": max(leads) if leads else 0.0,
        "disclaimer": OPERATIONAL_DISCLAIMER,
    }


def compute_lab_turnaround(lab_orders: list[dict[str, Any]]) -> dict[str, Any]:
    tat_minutes: list[float] = []
    by_priority: dict[str, int] = {}
    verified = 0

    for order in lab_orders:
        prio = str(order.get("priority", "routine")).lower()
        by_priority[prio] = by_priority.get(prio, 0) + 1
        if str(order.get("status", "")).upper() == "VERIFIED":
            verified += 1
        ordered_at = _parse_iso(order.get("ordered_at"))
        verified_at = _parse_iso(order.get("verified_at"))
        if ordered_at and verified_at and verified_at >= ordered_at:
            tat_minutes.append(round((verified_at - ordered_at).total_seconds() / 60.0, 2))

    avg_tat = round(sum(tat_minutes) / len(tat_minutes), 2) if tat_minutes else 0.0
    sla_breaches = sum(1 for m in tat_minutes if m > 180.0)
    return {
        "totalOrders": len(lab_orders),
        "verifiedOrders": verified,
        "averageTurnaroundMinutes": avg_tat,
        "slaBreachesOver180Min": sla_breaches,
        "byPriority": by_priority,
        "disclaimer": OPERATIONAL_DISCLAIMER,
    }


def compute_population_overview(patients: list[dict[str, Any]]) -> dict[str, Any]:
    sex_counts: dict[str, int] = {}
    age_bands = {"0-17": 0, "18-39": 0, "40-64": 0, "65+": 0, "unknown": 0}
    today_year = datetime.now(timezone.utc).year

    for p in patients:
        sex = str(p.get("sex", "unknown")).lower()
        sex_counts[sex] = sex_counts.get(sex, 0) + 1
        dob_raw = str(p.get("date_of_birth", ""))
        try:
            birth_year = int(dob_raw[:4])
            age = today_year - birth_year
            if age < 18:
                age_bands["0-17"] += 1
            elif age < 40:
                age_bands["18-39"] += 1
            elif age < 65:
                age_bands["40-64"] += 1
            else:
                age_bands["65+"] += 1
        except (ValueError, IndexError):
            age_bands["unknown"] += 1

    return {
        "syntheticPatientCount": len(patients),
        "sexDistribution": sex_counts,
        "ageBandDistribution": age_bands,
        "disclaimer": OPERATIONAL_DISCLAIMER,
    }
