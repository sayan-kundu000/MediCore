import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import { DbClient } from '../src/db/client.js';
import { runMigrations } from '../src/db/migrate.js';
import { DEMO_PASSWORD, SEED_IDS, seedSyntheticData } from '../src/db/seed.js';

describe('MediCore API — Security, Concurrency, Workflow & Integrity Tests', () => {
  const config = {
    ...loadConfig(),
    nodeEnv: 'test',
    dbMode: 'pglite' as const,
    pgliteDataDir: 'memory://',
    fhirMode: 'local' as const
  };
  const db = new DbClient(config, true);
  const { app, jobQueue } = createApp(config, db);

  let tokens: Record<string, string> = {};

  async function loginAs(email: string) {
    const res = await request(app).post('/api/v1/auth/login').send({ email, password: DEMO_PASSWORD });
    expect(res.status).toBe(200);
    return res.body.data as { accessToken: string; refreshToken: string; user: { id: string } };
  }

  beforeAll(async () => {
    process.env.LOG_SILENT = 'true';
    await runMigrations(db);
    await seedSyntheticData(db);

    const accounts = {
      admin: 'admin@medicore.local',
      maya: 'dr.maya@medicore.local',
      arjun: 'dr.arjun@medicore.local',
      nurse: 'nurse.claire@medicore.local',
      lab: 'lab.sam@medicore.local',
      reception: 'reception.nina@medicore.local',
      billing: 'billing.omar@medicore.local',
      alex: 'patient.alex@medicore.local',
      priya: 'patient.priya@medicore.local'
    };

    for (const [k, email] of Object.entries(accounts)) {
      const auth = await loginAs(email);
      tokens[k] = auth.accessToken;
    }
  });

  afterAll(async () => {
    jobQueue.stopWorker();
    await db.close();
  });

  it('returns healthy liveness and readiness status', async () => {
    const health = await request(app).get('/health');
    expect(health.status).toBe(200);
    expect(health.body.data.status).toBe('ok');

    const ready = await request(app).get('/ready');
    expect(ready.status).toBe(200);
    expect(ready.body.data.database).toBe(true);
  });

  it('rotates refresh tokens and revokes family on replay reuse', async () => {
    const auth = await loginAs('patient.alex@medicore.local');
    const firstRefresh = auth.refreshToken;

    const r1 = await request(app).post('/api/v1/auth/refresh').send({ refreshToken: firstRefresh });
    expect(r1.status).toBe(200);
    expect(r1.body.data.refreshToken).not.toBe(firstRefresh);

    // Replaying old refresh token must fail and revoke family
    const replay = await request(app).post('/api/v1/auth/refresh').send({ refreshToken: firstRefresh });
    expect(replay.status).toBe(401);
    expect(replay.body.error.code).toBe('REFRESH_TOKEN_REUSED');

    // Subsequent attempt using rotated token in same family must also fail
    const r2 = await request(app).post('/api/v1/auth/refresh').send({ refreshToken: r1.body.data.refreshToken });
    expect(r2.status).toBe(401);
  });

  it('blocks cross-patient IDOR and records DENIED audit log', async () => {
    const res = await request(app)
      .get(`/api/v1/patients/${SEED_IDS.patients.priya}`)
      .set('Authorization', `Bearer ${tokens.alex}`);

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN_IDOR');

    const audits = await request(app)
      .get('/api/v1/audit-logs?outcome=DENIED')
      .set('Authorization', `Bearer ${tokens.admin}`);
    expect(audits.status).toBe(200);
    expect(audits.body.data.some((row: { patient_id: string }) => row.patient_id === SEED_IDS.patients.priya)).toBe(true);
  });

  it('blocks doctor without care relationship and enforces patient consent toggles', async () => {
    // Dr. Arjun has NO care relationship with Alex Mercer
    const noRel = await request(app)
      .get(`/api/v1/patients/${SEED_IDS.patients.alex}`)
      .set('Authorization', `Bearer ${tokens.arjun}`);
    expect(noRel.status).toBe(403);
    expect(noRel.body.error.code).toBe('CARE_RELATIONSHIP_REQUIRED');

    // Dr. Maya DOES have care relationship with Alex -> initially allowed
    const allowed = await request(app)
      .get(`/api/v1/patients/${SEED_IDS.patients.alex}`)
      .set('Authorization', `Bearer ${tokens.maya}`);
    expect(allowed.status).toBe(200);

    // Alex revokes clinical access for doctors
    const revoke = await request(app)
      .put(`/api/v1/consent/patient/${SEED_IDS.patients.alex}`)
      .set('Authorization', `Bearer ${tokens.alex}`)
      .send({
        scope: 'CLINICAL_RECORD_ACCESS',
        granteeRole: 'doctor',
        granted: false,
        reason: 'Testing consent revocation enforcement'
      });
    expect(revoke.status).toBe(200);

    // Now Dr. Maya must be blocked
    const blocked = await request(app)
      .get(`/api/v1/patients/${SEED_IDS.patients.alex}`)
      .set('Authorization', `Bearer ${tokens.maya}`);
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('CONSENT_REVOKED');

    // Restore consent for subsequent tests
    await request(app)
      .put(`/api/v1/consent/patient/${SEED_IDS.patients.alex}`)
      .set('Authorization', `Bearer ${tokens.alex}`)
      .send({
        scope: 'CLINICAL_RECORD_ACCESS',
        granteeRole: 'doctor',
        granted: true,
        reason: 'Restoring test consent'
      });
  });

  it('enforces least privilege for receptionist, lab tech, and billing officer', async () => {
    const recBilling = await request(app)
      .get('/api/v1/billing/invoices')
      .set('Authorization', `Bearer ${tokens.reception}`);
    expect(recBilling.status).toBe(403);

    const billingEncounter = await request(app)
      .get(`/api/v1/encounters/${SEED_IDS.encounters.alexEncounter}`)
      .set('Authorization', `Bearer ${tokens.billing}`);
    expect(billingEncounter.status).toBe(403);

    const labPrescribe = await request(app)
      .post(`/api/v1/encounters/${SEED_IDS.encounters.lucasEncounter}/prescriptions`)
      .set('Authorization', `Bearer ${tokens.lab}`)
      .send({
        medicationName: 'Test Med',
        dosageValue: 10,
        dosageUnit: 'mg',
        frequency: 'Daily',
        durationDays: 5,
        route: 'oral'
      });
    expect(labPrescribe.status).toBe(403);
  });

  it('prevents concurrent overlapping doctor appointments and promotes waitlist on cancellation', async () => {
    const start = '2027-06-15T14:00:00.000Z';
    const end = '2027-06-15T14:30:00.000Z';

    const [b1, b2] = await Promise.all([
      request(app)
        .post('/api/v1/appointments')
        .set('Authorization', `Bearer ${tokens.reception}`)
        .send({
          patientId: SEED_IDS.patients.alex,
          providerId: SEED_IDS.providers.doctorMaya,
          startsAt: start,
          endsAt: end,
          reason: 'Concurrent booking test A'
        }),
      request(app)
        .post('/api/v1/appointments')
        .set('Authorization', `Bearer ${tokens.reception}`)
        .send({
          patientId: SEED_IDS.patients.lucas,
          providerId: SEED_IDS.providers.doctorMaya,
          startsAt: start,
          endsAt: end,
          reason: 'Concurrent booking test B'
        })
    ]);

    const statuses = [b1.status, b2.status].sort();
    expect(statuses).toEqual([201, 409]);

    const winner = b1.status === 201 ? b1.body.data : b2.body.data;
    const loserPatientId = b1.status === 201 ? SEED_IDS.patients.lucas : SEED_IDS.patients.alex;

    // Loser joins waitlist on conflict
    const waitRes = await request(app)
      .post('/api/v1/appointments')
      .set('Authorization', `Bearer ${tokens.reception}`)
      .send({
        patientId: loserPatientId,
        providerId: SEED_IDS.providers.doctorMaya,
        startsAt: start,
        endsAt: end,
        reason: 'Waitlist test',
        joinWaitlistOnConflict: true
      });
    expect(waitRes.status).toBe(202);
    expect(waitRes.body.data.waitlisted).toBe(true);

    // Cancelling winner promotes waitlist automatically
    const cancelRes = await request(app)
      .patch(`/api/v1/appointments/${winner.id}/status`)
      .set('Authorization', `Bearer ${tokens.reception}`)
      .send({ status: 'CANCELLED', cancelledReason: 'Testing waitlist promotion' });
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.data.promotedWaitlist).not.toBeNull();
    expect(cancelRes.body.data.promotedWaitlist.patientId).toBe(loserPatientId);
  });

  it('supports idempotency keys on appointment creation without duplicates', async () => {
    const payload = {
      patientId: SEED_IDS.patients.priya,
      providerId: SEED_IDS.providers.doctorArjun,
      startsAt: '2027-07-10T10:00:00.000Z',
      endsAt: '2027-07-10T10:30:00.000Z',
      reason: 'Idempotent retry check'
    };
    const key = 'idemp-appt-test-001';

    const first = await request(app)
      .post('/api/v1/appointments')
      .set('Authorization', `Bearer ${tokens.reception}`)
      .set('Idempotency-Key', key)
      .send(payload);
    expect(first.status).toBe(201);

    const retry = await request(app)
      .post('/api/v1/appointments')
      .set('Authorization', `Bearer ${tokens.reception}`)
      .set('Idempotency-Key', key)
      .send(payload);
    expect(retry.status).toBe(201);
    expect(retry.body.data.id).toBe(first.body.data.id);
  });

  it('blocks allergy-contraindicated prescriptions and wrong lab patient association', async () => {
    // Alex has Penicillin allergy -> Amoxicillin must be rejected
    const openEnc = await request(app)
      .post('/api/v1/encounters')
      .set('Authorization', `Bearer ${tokens.maya}`)
      .send({
        patientId: SEED_IDS.patients.alex,
        chiefComplaint: 'Synthetic sore throat test'
      });
    expect(openEnc.status).toBe(201);

    const badRx = await request(app)
      .post(`/api/v1/encounters/${openEnc.body.data.id}/prescriptions`)
      .set('Authorization', `Bearer ${tokens.maya}`)
      .send({
        medicationName: 'Amoxicillin Trihydrate',
        dosageValue: 500,
        dosageUnit: 'mg',
        frequency: 'Twice daily',
        durationDays: 7,
        route: 'oral'
      });
    expect(badRx.status).toBe(422);
    expect(badRx.body.error.code).toBe('ALLERGY_CONTRAINDICATION');

    // Lab unit validation + wrong patient mismatch
    const badUnit = await request(app)
      .post(`/api/v1/labs/orders/${SEED_IDS.labOrders.lucasCbc}/result`)
      .set('Authorization', `Bearer ${tokens.lab}`)
      .send({
        patientId: SEED_IDS.patients.lucas,
        measuredValue: 13.8,
        unit: 'mg/dL', // Invalid for Hemoglobin 718-7 (expects g/dL)
        referenceLow: 12.0,
        referenceHigh: 17.5
      });
    expect(badUnit.status).toBe(400);
    expect(badUnit.body.error.code).toBe('INVALID_MEASUREMENT_UNIT');

    const mismatch = await request(app)
      .post(`/api/v1/labs/orders/${SEED_IDS.labOrders.lucasCbc}/result`)
      .set('Authorization', `Bearer ${tokens.lab}`)
      .send({
        patientId: SEED_IDS.patients.alex, // Wrong patient!
        measuredValue: 13.8,
        unit: 'g/dL',
        referenceLow: 12.0,
        referenceHigh: 17.5
      });
    expect(mismatch.status).toBe(400);
    expect(mismatch.body.error.code).toBe('LAB_PATIENT_MISMATCH');
  });

  it('enforces FHIR consent and handles DB outage safely without stack trace leakage', async () => {
    // Priya opted out of FHIR_EXTERNAL_EXPORT
    const blockedFhir = await request(app)
      .post('/api/v1/fhir/sync')
      .set('Authorization', `Bearer ${tokens.admin}`)
      .send({ resourceType: 'Patient', localId: SEED_IDS.patients.priya });
    expect(blockedFhir.status).toBe(403);
    expect(blockedFhir.body.error.code).toBe('CONSENT_REVOKED');

    // Alex allows FHIR export
    const allowedFhir = await request(app)
      .post('/api/v1/fhir/sync')
      .set('Authorization', `Bearer ${tokens.admin}`)
      .send({ resourceType: 'Patient', localId: SEED_IDS.patients.alex });
    expect(allowedFhir.status).toBe(201);
    expect(allowedFhir.body.data.status).toBe('SYNCED');

    // Simulate DB outage -> /ready returns 503 and API rejects safely without stack traces
    await request(app)
      .post('/api/v1/admin/incidents/db-outage')
      .set('Authorization', `Bearer ${tokens.admin}`)
      .send({ enabled: true });

    const readyDown = await request(app).get('/ready');
    expect(readyDown.status).toBe(503);
    expect(JSON.stringify(readyDown.body)).not.toContain('node_modules');

    await request(app)
      .post('/api/v1/admin/incidents/db-outage')
      .set('Authorization', `Bearer ${tokens.admin}`)
      .send({ enabled: false });

    const readyBack = await request(app).get('/ready');
    expect(readyBack.status).toBe(200);
  });
});
