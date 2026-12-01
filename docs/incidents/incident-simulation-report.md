# Assessment 15 — Healthcare Incident Simulation & Root-Cause Report

All five clinical and operational incident scenarios were systematically reproduced against the MediCore backend (`apps/api/src/scripts/simulateIncidents.ts` and `apps/api/tests/api.test.ts`).

| # | Incident Scenario | Expected Failure / Guard | Root Cause Prevention & Verification |
|---|---|---|---|
| 1 | **Unauthorized Record Access (Cross-Patient IDOR)** | HTTP `403 FORBIDDEN_IDOR` + `DENIED` audit row | `assertPatientAccess` enforces `actor.patientId === patientId` for patients and care-relationship + consent checks for clinicians; automated regression test in `api.test.ts`. |
| 2 | **Concurrent Appointment Double-Booking** | One `201 Created`, one `409 APPOINTMENT_TIME_CONFLICT` | Transactional `SELECT ... FOR UPDATE` on provider row + PL/pgSQL trigger `trg_prevent_overlapping_appointment` (`23P01`) + GiST exclusion constraint on Postgres 16. |
| 3 | **Delayed / Failed Notification Delivery** | Job transitions `FAILED`, records backoff, recovers on retry | `JobQueueManager` tracks attempts, exponential backoff, `DEAD_LETTER` state, and `POST /api/v1/notifications/jobs/:id/retry` without duplicating sent messages (`idempotency_key`). |
| 4 | **Database Outage & Graceful Degradation** | `GET /ready` returns `503 NOT_READY` with zero stack trace leaks | `DbClient.ping()` fails safely, `errorHandler` sanitizes 5xx/503 responses, and `/ready` returns `200` automatically once database connectivity returns. |
| 5 | **Incorrect Lab Result Patient Association** | HTTP `400 LAB_PATIENT_MISMATCH` + `DENIED` audit log | API compares submitted `patientId` against `lab_orders.patient_id`, backed by PostgreSQL trigger `trg_enforce_lab_result_patient_match` (`23514`) preventing mismatched DB writes. |

Run `npm run incidents:simulate` to execute all five live simulations and emit JSON verification evidence.
