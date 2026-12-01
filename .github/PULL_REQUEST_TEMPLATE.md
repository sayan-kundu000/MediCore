## Clinical & Engineering Change Summary
Describe what changed and which Assessment(s) or issue(s) this PR addresses.

## Security, Privacy & Clinical Data Checklist (Mandatory)
- [ ] All inputs are validated server-side (Zod / Pydantic) and no stack traces or secrets leak in responses.
- [ ] Role-based & resource-level authorization (`assertPatientAccess` / `requireRoles`) enforced for all touched endpoints.
- [ ] Consent scopes checked before sharing clinical, lab, billing, or FHIR data.
- [ ] Audit log entries generated for both `ALLOWED` and `DENIED` outcomes.
- [ ] Database migrations reviewed for backward compatibility, constraints, transactions, and indexes.
- [ ] Only synthetic data used in tests, fixtures, and screenshots (no real PII/PHI).

## Automated Test Evidence
- [ ] `npm --workspace apps/api run test` passed
- [ ] `npm --workspace apps/web run test` passed
- [ ] `pytest` in `services/analytics` passed
