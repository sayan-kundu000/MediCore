from __future__ import annotations

import hmac
import hashlib
import os
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

load_dotenv(Path(__file__).resolve().parents[3] / ".env")

from app.processor import (
    OPERATIONAL_DISCLAIMER,
    compute_appointment_utilization,
    compute_lab_turnaround,
    compute_population_overview,
    compute_wait_times,
    process_synthetic_lab_csv,
)

SERVICE_SHARED_SECRET = os.getenv("SERVICE_SHARED_SECRET", "dev_only_service_secret_replace_in_production")
REQUIRE_SIGNATURE = os.getenv("REQUIRE_SERVICE_SIGNATURE", "false").lower() == "true"

app = FastAPI(
    title="MediCore Clinical Analytics & Processing Service",
    version="1.0.0",
    description="Operational processing and aggregate analytics for synthetic MediCore hospital datasets.",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[os.getenv("CORS_ORIGIN", "http://localhost:3000")],
    allow_methods=["*"],
    allow_headers=["*"],
)


class SnapshotPayload(BaseModel):
    appointments: list[dict[str, Any]] = Field(default_factory=list)
    labOrders: list[dict[str, Any]] = Field(default_factory=list)
    patients: list[dict[str, Any]] = Field(default_factory=list)


class CsvProcessPayload(BaseModel):
    csvText: str = Field(..., max_length=2_000_000)


def _verify_service_signature(raw_body: bytes, signature: str | None) -> None:
    if not REQUIRE_SIGNATURE and not signature:
        return
    if not signature:
        raise HTTPException(status_code=401, detail="Missing X-MediCore-Signature header")
    expected = hmac.new(SERVICE_SHARED_SECRET.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, signature):
        raise HTTPException(status_code=401, detail="Invalid service signature")


@app.get("/health")
def health() -> dict[str, Any]:
    return {"status": "ok", "service": "medicore-analytics"}


@app.get("/ready")
def ready() -> dict[str, Any]:
    return {"ready": True, "service": "medicore-analytics"}


@app.post("/api/v1/analytics/compute-snapshot")
async def compute_snapshot(
    request: Request,
    payload: SnapshotPayload,
    x_medicore_signature: str | None = Header(default=None),
) -> dict[str, Any]:
    raw_body = await request.body()
    _verify_service_signature(raw_body, x_medicore_signature)
    return {
        "disclaimer": OPERATIONAL_DISCLAIMER,
        "utilization": compute_appointment_utilization(payload.appointments),
        "waitTimes": compute_wait_times(payload.appointments),
        "labTurnaround": compute_lab_turnaround(payload.labOrders),
        "population": compute_population_overview(payload.patients),
    }


@app.post("/api/v1/analytics/appointments/utilization")
def appointment_utilization(payload: SnapshotPayload) -> dict[str, Any]:
    return compute_appointment_utilization(payload.appointments)


@app.post("/api/v1/analytics/appointments/wait-times")
def appointment_wait_times(payload: SnapshotPayload) -> dict[str, Any]:
    return compute_wait_times(payload.appointments)


@app.post("/api/v1/analytics/labs/turnaround")
def lab_turnaround(payload: SnapshotPayload) -> dict[str, Any]:
    return compute_lab_turnaround(payload.labOrders)


@app.post("/api/v1/analytics/population/overview")
def population_overview(payload: SnapshotPayload) -> dict[str, Any]:
    return compute_population_overview(payload.patients)


@app.post("/api/v1/analytics/datasets/process")
def process_dataset(payload: CsvProcessPayload) -> dict[str, Any]:
    try:
        return process_synthetic_lab_csv(payload.csvText)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
