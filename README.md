# MediCore — Hospital, Appointment & Patient Care Management Platform

> **Educational Synthetic Data Platform** — Built to satisfy all 15 hands-on assessments for Project 03 (MediCore). All patient records, clinical notes, lab values, prescriptions, and invoices are 100% synthetic.

## Localhost 3000 Direct Links
Once running locally:
- **Portal Launcher & Role Switcher:** [http://localhost:3000](http://localhost:3000)
- **Login & Synthetic Registration:** [http://localhost:3000/login](http://localhost:3000/login)
- **Role Dashboard:** [http://localhost:3000/dashboard](http://localhost:3000/dashboard)
- **Appointments & Conflict Scheduler:** [http://localhost:3000/appointments](http://localhost:3000/appointments)
- **Patient Registry:** [http://localhost:3000/patients](http://localhost:3000/patients)
- **Encounters, Diagnoses & Prescriptions:** [http://localhost:3000/encounters](http://localhost:3000/encounters)
- **Laboratory Workflow:** [http://localhost:3000/labs](http://localhost:3000/labs)
- **Billing & Sandbox Payments:** [http://localhost:3000/billing](http://localhost:3000/billing)
- **Consent Governance Matrix:** [http://localhost:3000/consent](http://localhost:3000/consent)
- **FastAPI Operational Analytics:** [http://localhost:3000/analytics](http://localhost:3000/analytics)
- **FHIR R4 & Notification Sandbox:** [http://localhost:3000/interop](http://localhost:3000/interop)
- **Audit Logs & Incident Simulator:** [http://localhost:3000/admin/audit](http://localhost:3000/admin/audit)
- **Express Swagger API Docs:** [http://localhost:4000/api/docs](http://localhost:4000/api/docs)
- **FastAPI Analytics Docs:** [http://localhost:8000/docs](http://localhost:8000/docs)

## Technology Stack
- **Frontend:** Next.js 15 App Router, React 19, TypeScript, Tailwind CSS, TanStack Query v5, Zod
- **Core Backend:** Node.js 22, Express.js, TypeScript, Scrypt + JWT + rotating Refresh Tokens, OpenAPI/Swagger
- **Python Service:** Python 3, FastAPI, Pydantic v2, pytest, HTTPX
- **Database & Queue:** PostgreSQL 16 (plus zero-install embedded `@electric-sql/pglite` mode for local development), Redis + BullMQ / PostgreSQL idempotent job queue
- **Testing & DevOps:** Vitest, Supertest, React Testing Library, Playwright, pytest, Docker Compose, GitHub Actions

## Quick Local Setup (Zero-Install DB Mode)
1. Copy environment template:
   ```bash
   cp .env.example .env
   ```
2. Install Node dependencies:
   ```bash
   npm install
   ```
3. Run migrations & synthetic data seed:
   ```bash
   npm run db:migrate
   npm run db:seed
   ```
4. Setup & run Python FastAPI Analytics Service (`services/analytics`):
   ```bash
   cd services/analytics
   uv venv .venv && uv pip install -r requirements.txt
   uvicorn app.main:app --port 8000
   ```
5. Start Express API (`4000`) & Next.js Web (`3000`):
   ```bash
   npm run dev:api
   npm run dev:web
   ```

## Automated Test & Incident Commands
```bash
npm run test:api           # Vitest + Supertest security, concurrency, consent & lab integrity tests
npm run test:web           # Vitest + React Testing Library UI role-boundary tests
npm run incidents:simulate # Reproduces all 5 Assessment 15 clinical/SRE incidents
cd services/analytics && pytest -v && python benchmarks/process_benchmark.py
```

## Docker Compose Full Stack (PostgreSQL 16 + Redis 7)
```bash
docker compose up --build
```

## Documentation Deliverables
- [Assessment 01–15 Evidence Matrix](docs/assessments/README.md)
- [Architecture, ER & Data-Flow Diagrams](docs/diagrams/architecture.md)
- [OpenAPI 3.1 Spec](docs/api/openapi.yaml) & [Postman Collection](docs/api/medicore.postman_collection.json)
- [Git Workflow & Branch Protection](docs/governance/git-workflow-and-branch-protection.md)
- [Production Deployment Runbook](docs/deployment/production-deployment-runbook.md)
- [Incident Simulation Report](docs/incidents/incident-simulation-report.md)
