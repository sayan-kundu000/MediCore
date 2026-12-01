# MediCore Architecture, Entity-Relationship & Data-Flow Diagrams

## 1. High-Level System Architecture

```mermaid
flowchart LR
  User["Browser / 7 Hospital Roles"] -->|"HTTPS / Port 3000"| Web["Next.js 15 App Router (TypeScript + Tailwind + TanStack Query)"]
  Web -->|"REST + JWT Bearer / Port 4000"| API["Node.js + Express Core API (RBAC, Consent, Transactions, Audit)"]
  Web -->|"CSV Batch Upload / Port 8000"| Analytics["Python FastAPI Analytics Service (Pydantic + Operational Metrics)"]
  API -->|"HMAC Signed Snapshot"| Analytics
  API -->|"System of Record (Transactions + Triggers + GiST)"| PG[("PostgreSQL 16 / Embedded PGlite")]
  API -->|"Cache & Retry-Safe Jobs"| Redis[("Redis + BullMQ / DB Fallback Queue")]
  API -->|"Consent-Gated R4 Export"| FHIR["FHIR R4 Sandbox / External HAPI Test"]
  API -->|"Idempotent Async Worker"| Notif["Email & SMS Sandbox Inbox"]
```

## 2. Clinical Relational Database ER Diagram

```mermaid
erDiagram
  USERS ||--o{ REFRESH_TOKENS : owns
  USERS ||--o| PATIENTS : links
  USERS ||--o| PROVIDERS : links
  DEPARTMENTS ||--o{ PROVIDERS : houses
  PROVIDERS ||--o{ PROVIDER_SCHEDULES : defines
  PATIENTS ||--o{ CONSENTS : controls
  PATIENTS ||--o{ APPOINTMENTS : books
  PROVIDERS ||--o{ APPOINTMENTS : attends
  PATIENTS ||--o{ WAITLIST_ENTRIES : queues
  APPOINTMENTS ||--o| ENCOUNTERS : initiates
  ENCOUNTERS ||--o{ DIAGNOSES : records
  ENCOUNTERS ||--o{ MEDICATION_ORDERS : prescribes
  ENCOUNTERS ||--o{ LAB_ORDERS : requests
  LAB_ORDERS ||--o| LAB_RESULTS : produces
  ENCOUNTERS ||--o{ INVOICES : bills
  PATIENTS ||--o{ FHIR_SYNC_RECORDS : exports
  PATIENTS ||--o{ AUDIT_LOGS : audited_for
```

## 3. Concurrent Appointment Booking & Waitlist Promotion Flow

```mermaid
sequenceDiagram
  participant Rec as Receptionist / Patient
  participant API as Express API
  participant DB as PostgreSQL (Tx + Trigger)
  participant Queue as Idempotent Job Queue

  Rec->>API: POST /api/v1/appointments (Idempotency-Key)
  API->>DB: BEGIN + SELECT provider FOR UPDATE
  DB-->>API: Provider locked
  API->>DB: Check active overlap [starts_at, ends_at)
  alt Overlap Exists
    DB-->>API: Conflict detected (or trigger SQLSTATE 23P01)
    API-->>Rec: 409 APPOINTMENT_TIME_CONFLICT (or 202 Waitlisted)
  else Slot Available
    API->>DB: INSERT appointment + COMMIT
    API->>Queue: Enqueue SEND_NOTIFICATION (idempotent)
    API-->>Rec: 201 Created + X-Request-Id
  end
```
