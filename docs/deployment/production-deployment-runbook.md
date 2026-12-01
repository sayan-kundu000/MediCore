# Assessment 14 — Secure Hospital Deployment & Operations Runbook

## 1. Network Segmentation & Least-Privilege Access
- PostgreSQL 16 and Redis 7 run exclusively inside the private internal Docker network (`medicore_private`). Neither service publishes host ports in `docker-compose.prod.yml`.
- All external traffic enters solely through Nginx TLS (`infra/nginx/medicore.conf`) over HTTPS (`443`), redirecting HTTP (`80`) to HTTPS with HSTS, `X-Frame-Options: DENY`, and `X-Content-Type-Options: nosniff`.
- All application containers (`web`, `api`, `analytics`) run as dedicated non-root users (`nextjs`, `medicore`, `appuser`) with `no-new-privileges:true`.

## 2. Secret Management
- Secrets (`JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `SERVICE_SHARED_SECRET`, `POSTGRES_PASSWORD`) are injected at runtime via environment secret stores (GitHub Environment Secrets / cloud secrets manager) and never committed to Git.
- Rotate JWT signing secrets on a 90-day cadence and revoke active refresh token families if compromise is suspected.

## 3. Audit Log Retention
- `audit_logs` records are append-only in PostgreSQL and retained for **7 years (`AUDIT_RETENTION_DAYS=2555`)** using partitioned archival backups in production.

## 4. Backup & Restore Validation
- **PostgreSQL production:** Run `./infra/scripts/backup.sh` nightly and validate integrity regularly via `./infra/scripts/restore_and_verify.sh <archive>`.
- **Local PGlite mode (Windows):** Run `.\infra\scripts\backup.ps1` and verify checksums + full extraction via `.\infra\scripts\restore_and_verify.ps1`.

## 5. Monitoring & Incident Contacts
- Liveness: `GET /health`
- Readiness: `GET /ready` (returns HTTP `503` if PostgreSQL fails ping)
- Prometheus Metrics: `GET /metrics` (`infra/monitoring/alerts.yml`)
- **Primary On-Call (Synthetic SRE):** `sre-oncall@medicore.local`
- **Clinical Privacy Officer:** `privacy@medicore.local`
- **Database Engineering Lead:** `db-lead@medicore.local`
