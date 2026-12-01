# MediCore — All 15 Mandatory Assessments & Design Trade-Offs

## Assessment Evidence Matrix

| Assessment | Scope | Primary Files | Automated Verification |
|---|---|---|---|
| **01** Healthcare role-based frontend | 7 role experiences, guarded views, semantic badges | `apps/web/src/app/**`, `apps/web/src/lib/auth-context.tsx` | `npm run test:web` + Playwright E2E |
| **02** Hospital backend APIs | Modular Express REST APIs, Zod validation, audit hooks | `apps/api/src/modules/**` | `npm run test:api` |
| **03** Clinical relational database | 20 PostgreSQL tables, indexes, triggers, migrations, seed | `apps/api/src/db/migrations/*.sql`, `seed.ts` | Verified in `api.test.ts` + `db:migrate` |
| **04** Clinical data security | Scrypt passwords, JWT + rotating refresh tokens, RBAC, IDOR, consent | `apps/api/src/middleware/auth.ts`, `consentService.ts` | Replay, IDOR & consent revocation tests |
| **05** Python clinical data processing | Synthetic CSV/JSON validation, unit normalization, quarantine, benchmark | `services/analytics/app/processor.py`, `benchmarks/` | `pytest` + `process_benchmark.py` |
| **06** FastAPI clinical analytics | Utilization, wait-time, lab TAT, non-diagnostic population endpoints | `services/analytics/app/main.py` | `services/analytics/tests/test_analytics.py` |
| **07** Appointment & care workflow | Overlap prevention, IANA timezones, waitlist promotion, Rx/Lab state machines | `appointmentRoutes.ts`, `encounterRoutes.ts`, `labRoutes.ts` | Concurrency & state transition tests |
| **08** Healthcare interoperability | FHIR R4 sandbox + external retry client + Email/SMS sandbox queue | `fhirRoutes.ts`, `notificationRoutes.ts` | Consent-blocked FHIR sync & queue tests |
| **09** Docker healthcare environment | Non-root multi-stage Dockerfiles, private DB/Redis network, healthchecks | `docker-compose.yml`, `**/Dockerfile` | `docker compose` config & CI build job |
| **10** Git & clinical change review | CODEOWNERS, PR clinical security checklist, branch protection guide | `.github/CODEOWNERS`, `PULL_REQUEST_TEMPLATE.md` | Enforced repository governance docs |
| **11** Healthcare CI/CD | Automated lint, typecheck, tests, audit, Docker build, gated release | `.github/workflows/ci.yml`, `release.yml` | GitHub Actions workflow definitions |
| **12** Privacy & workflow testing | Collisions, role boundaries, consent toggles, invalid Rx, lab mismatch | `apps/api/tests/api.test.ts`, `tests/e2e/medicore.spec.ts` | Vitest + Supertest + Playwright + pytest |
| **13** Healthcare API documentation | OpenAPI 3.1 + Swagger UI (`/api/docs`) + Postman collection | `docs/api/openapi.yaml`, `medicore.postman_collection.json` | Live Swagger UI served by Express |
| **14** Secure hospital deployment | TLS Nginx config, Prometheus alerts, backup & restore verification scripts | `infra/nginx/`, `infra/monitoring/`, `infra/scripts/` | Local backup & checksum restore verified |
| **15** Incident simulation | All 5 incident drills scripted, UI-toggleable, and documented | `simulateIncidents.ts`, `incident-simulation-report.md` | `npm run incidents:simulate` |

## Explicit Disclosure of Mocks / Sandbox Integrations
1. **Zero-Install Local Database Mode (`DB_MODE=pglite`)**: Uses `@electric-sql/pglite` (real compiled PostgreSQL WASM) in local dev when an external PostgreSQL 16 server is not running; `DB_MODE=postgres` connects to full PostgreSQL 16 (`docker-compose.yml`).
2. **Background Queue Fallback**: Uses PostgreSQL `background_jobs` table with retry/backoff/dead-letter when `REDIS_ENABLED=false`; switches to Redis/BullMQ in containerized deployment.
3. **FHIR R4 & Notifications Sandbox**: Defaults to local FHIR R4 sandbox + database-backed Email/SMS inbox (`FHIR_MODE=local`, `NOTIFICATION_MODE=sandbox`) so zero external credentials or real patient communications occur. `FHIR_MODE=external` supports targeting `https://hapi.fhir.org/baseR4`.
4. **Synthetic Data Only**: Every patient, encounter, diagnosis, lab result, and invoice uses synthetic placeholder records enforced by `CHECK (is_synthetic = TRUE)`.

## Key Architectural Trade-Offs
- **PostgreSQL as Single System of Record**: Express owns transactional writes while FastAPI computes operational metrics from snapshots without duplicating authoritative tables.
- **Database Trigger + GiST + Row Locking**: Overlap prevention is enforced at both the API transaction layer (`SELECT ... FOR UPDATE`) and inside PostgreSQL (`trg_prevent_overlapping_appointment`), ensuring safety even across concurrent writers.
