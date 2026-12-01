import request from 'supertest';
import { createApp } from '../app.js';
import { loadConfig } from '../config/env.js';
import { DbClient } from '../db/client.js';
import { runMigrations } from '../db/migrate.js';
import { DEMO_PASSWORD, SEED_IDS, seedSyntheticData } from '../db/seed.js';

async function runIncidentSimulation(): Promise<void> {
  process.env.LOG_SILENT = 'true';
  const config = { ...loadConfig(), nodeEnv: 'test', dbMode: 'pglite' as const, pgliteDataDir: 'memory://' };
  const db = new DbClient(config, true);
  await runMigrations(db);
  await seedSyntheticData(db);
  const { app, jobQueue } = createApp(config, db);

  const login = async (email: string) => {
    const r = await request(app).post('/api/v1/auth/login').send({ email, password: DEMO_PASSWORD });
    return r.body.data.accessToken as string;
  };

  const adminToken = await login('admin@medicore.local');
  const alexToken = await login('patient.alex@medicore.local');
  const receptionToken = await login('reception.nina@medicore.local');
  const labToken = await login('lab.sam@medicore.local');

  const findings: Array<Record<string, unknown>> = [];

  // 1. Unauthorized Record Access (IDOR)
  const idor = await request(app)
    .get(`/api/v1/patients/${SEED_IDS.patients.priya}`)
    .set('Authorization', `Bearer ${alexToken}`);
  findings.push({
    incident: '1. Unauthorized Record Access (Cross-Patient IDOR)',
    status: idor.status,
    code: idor.body.error?.code,
    requestId: idor.body.meta?.requestId
  });

  // 2. Concurrent Appointment Conflict
  const [c1, c2] = await Promise.all([
    request(app)
      .post('/api/v1/appointments')
      .set('Authorization', `Bearer ${receptionToken}`)
      .send({
        patientId: SEED_IDS.patients.alex,
        providerId: SEED_IDS.providers.doctorMaya,
        startsAt: '2027-09-01T15:00:00.000Z',
        endsAt: '2027-09-01T15:30:00.000Z',
        reason: 'Incident simulation slot A'
      }),
    request(app)
      .post('/api/v1/appointments')
      .set('Authorization', `Bearer ${receptionToken}`)
      .send({
        patientId: SEED_IDS.patients.lucas,
        providerId: SEED_IDS.providers.doctorMaya,
        startsAt: '2027-09-01T15:00:00.000Z',
        endsAt: '2027-09-01T15:30:00.000Z',
        reason: 'Incident simulation slot B'
      })
  ]);
  findings.push({
    incident: '2. Concurrent Double-Booking Conflict',
    outcomes: [c1.status, c2.status].sort(),
    conflictCode: c1.status === 409 ? c1.body.error?.code : c2.body.error?.code
  });

  // 3. Delayed / Failed Notification & Recovery
  jobQueue.setSimulateFailureOnce(true);
  const jobId = await jobQueue.enqueue('SEND_NOTIFICATION', 'incident-sim-notif-1', {
    idempotencyKey: 'incident-sim-notif-1',
    patientId: SEED_IDS.patients.alex,
    recipientAddress: 'patient.alex@medicore.local',
    channel: 'email',
    subject: 'Incident Sim Notification',
    body: 'Delayed retry recovery test'
  });
  await jobQueue.processPendingOnce();
  const afterFail = await db.query<{ status: string; attempts: number; last_error: string }>(
    'SELECT status, attempts, last_error FROM background_jobs WHERE id = $1',
    [jobId]
  );
  await jobQueue.retryDeadLetterJob(jobId);
  await jobQueue.processPendingOnce();
  const afterRetry = await db.query<{ status: string; attempts: number }>(
    'SELECT status, attempts FROM background_jobs WHERE id = $1',
    [jobId]
  );
  findings.push({
    incident: '3. Delayed/Failed Notification Delivery & Retry Recovery',
    failedState: afterFail.rows[0],
    recoveredState: afterRetry.rows[0]
  });

  // 4. Database Outage & Graceful Readiness 503
  db.setSimulatedOutage(true);
  const readyOutage = await request(app).get('/ready');
  db.setSimulatedOutage(false);
  const readyRecovered = await request(app).get('/ready');
  findings.push({
    incident: '4. Database Outage & Readiness Probe Recovery',
    outageStatus: readyOutage.status,
    outageCode: readyOutage.body.error?.code,
    recoveredStatus: readyRecovered.status
  });

  // 5. Incorrect Lab Result Patient Association
  const badLab = await request(app)
    .post(`/api/v1/labs/orders/${SEED_IDS.labOrders.lucasCbc}/result`)
    .set('Authorization', `Bearer ${labToken}`)
    .send({
      patientId: SEED_IDS.patients.alex,
      measuredValue: 14.1,
      unit: 'g/dL',
      referenceLow: 12.0,
      referenceHigh: 17.5
    });
  const audits = await request(app)
    .get('/api/v1/audit-logs?outcome=DENIED')
    .set('Authorization', `Bearer ${adminToken}`);

  findings.push({
    incident: '5. Incorrect Lab Result Patient Association',
    status: badLab.status,
    code: badLab.body.error?.code,
    deniedAuditCount: audits.body.data?.length ?? 0
  });

  console.log(JSON.stringify({ simulatedAt: new Date().toISOString(), findings }, null, 2));
  jobQueue.stopWorker();
  await db.close();
}

runIncidentSimulation().catch((err) => {
  console.error(err);
  process.exit(1);
});
