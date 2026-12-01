from pathlib import Path
from fastapi.testclient import TestClient

from app.main import app
from benchmarks.process_benchmark import run_benchmark

client = TestClient(app)


def test_health_and_ready():
    r1 = client.get("/health")
    assert r1.status_code == 200
    assert r1.json()["status"] == "ok"

    r2 = client.get("/ready")
    assert r2.status_code == 200
    assert r2.json()["ready"] is True


def test_csv_processing_valid_and_quarantined():
    sample_path = Path(__file__).resolve().parent.parent / "samples" / "synthetic_labs.csv"
    csv_text = sample_path.read_text(encoding="utf-8")
    resp = client.post("/api/v1/analytics/datasets/process", json={"csvText": csv_text})
    assert resp.status_code == 200
    data = resp.json()
    assert data["totalRows"] == 8
    assert data["validCount"] == 5
    assert data["rejectedCount"] == 3
    codes = {row["code"] for row in data["rejectedRows"]}
    assert "UNSUPPORTED_UNIT" in codes
    assert "INVALID_NUMERIC_VALUE" in codes
    assert "MISSING_REQUIRED_FIELD" in codes
    assert "diagnoses" not in data


def test_csv_missing_required_headers():
    resp = client.post("/api/v1/analytics/datasets/process", json={"csvText": "foo,bar\n1,2"})
    assert resp.status_code == 400
    assert "Missing required CSV columns" in resp.json()["detail"]


def test_analytics_snapshot_empty_and_populated():
    empty = client.post("/api/v1/analytics/compute-snapshot", json={"appointments": [], "labOrders": [], "patients": []})
    assert empty.status_code == 200
    assert empty.json()["utilization"]["utilizationRatePercent"] == 0.0
    assert "does not generate medical diagnoses" in empty.json()["disclaimer"].lower()

    populated = client.post(
        "/api/v1/analytics/compute-snapshot",
        json={
            "appointments": [
                {
                    "status": "COMPLETED",
                    "department_name": "Cardiology",
                    "starts_at": "2026-12-01T10:00:00Z",
                    "checked_in_at": "2026-12-01T09:48:00Z",
                },
                {"status": "CANCELLED", "department_name": "Cardiology"},
                {"status": "INVALID_BOGUS", "department_name": "Cardiology"},
            ],
            "labOrders": [
                {
                    "status": "VERIFIED",
                    "priority": "urgent",
                    "ordered_at": "2026-12-01T08:00:00Z",
                    "verified_at": "2026-12-01T09:30:00Z",
                }
            ],
            "patients": [{"date_of_birth": "1988-04-12", "sex": "male"}],
        },
    )
    assert populated.status_code == 200
    body = populated.json()
    assert body["utilization"]["totalAppointments"] == 2
    assert body["utilization"]["malformedIgnored"] == 1
    assert body["waitTimes"]["averageCheckInLeadMinutes"] == 12.0
    assert body["labTurnaround"]["averageTurnaroundMinutes"] == 90.0
    assert body["population"]["syntheticPatientCount"] == 1


def test_processing_benchmark():
    stats = run_benchmark(2000)
    assert stats["rowsProcessed"] == 2000
    assert stats["validCount"] == 1800
    assert stats["rejectedCount"] == 200
    assert stats["elapsedMs"] < 5000
