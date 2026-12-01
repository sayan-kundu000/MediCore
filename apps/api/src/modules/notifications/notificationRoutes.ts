import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { AppConfig } from '../../config/env.js';
import type { DbClient } from '../../db/client.js';
import { requireRoles } from '../../middleware/auth.js';
import { AppError, sendSuccess } from '../../utils/http.js';
import { logger } from '../../utils/logger.js';
import { isConsentGranted } from '../consent/consentService.js';
import type { JobQueueManager } from '../jobs/jobQueue.js';

const sendSandboxSchema = z.object({
  patientId: z.string().uuid(),
  channel: z.enum(['email', 'sms']),
  subject: z.string().min(2).max(160),
  body: z.string().min(2).max(1000)
});

export function registerNotificationJobHandler(db: DbClient, jobQueue: JobQueueManager, config: AppConfig): void {
  jobQueue.registerHandler('SEND_NOTIFICATION', async (payload) => {
    if (config.notificationSimulateDelayMs > 0) {
      await new Promise((r) => setTimeout(r, config.notificationSimulateDelayMs));
    }
    const idempKey = String(payload.idempotencyKey || randomUUID());
    const existing = await db.query('SELECT id FROM notifications WHERE idempotency_key = $1', [idempKey]);
    if (existing.rows[0]) return;

    await db.query(
      `INSERT INTO notifications (
        id, recipient_user_id, patient_id, channel, recipient_address, template_name,
        subject, body, status, attempts, idempotency_key, sent_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'SENT',1,$9,NOW())`,
      [
        randomUUID(),
        payload.recipientUserId ?? null,
        payload.patientId ?? null,
        payload.channel || 'email',
        payload.recipientAddress || 'sandbox@medicore.local',
        payload.templateName || 'GENERAL_ALERT',
        payload.subject || 'MediCore Notification',
        payload.body || '',
        idempKey
      ]
    );
    logger.incrementMetric('notifications_sent_total');
  });
}

export function createNotificationRoutes(db: DbClient, jobQueue: JobQueueManager): Router {
  const router = Router();

  router.get('/', async (req, res, next) => {
    try {
      const actor = req.actor!;
      const params: unknown[] = [];
      let where = '';
      if (actor.role === 'patient') {
        params.push(actor.patientId);
        where = 'WHERE n.patient_id = $1';
      }
      const rows = await db.query(
        `SELECT n.*, p.full_name AS patient_name
         FROM notifications n
         LEFT JOIN patients p ON p.id = n.patient_id
         ${where}
         ORDER BY n.created_at DESC
         LIMIT 50`,
        params
      );
      sendSuccess(req, res, rows.rows);
    } catch (err) {
      next(err);
    }
  });

  router.post('/sandbox-send', requireRoles(db, 'admin', 'receptionist', 'doctor'), async (req, res, next) => {
    try {
      const body = sendSandboxSchema.parse(req.body);
      const patRes = await db.query<{ id: string; user_id: string | null; email: string; phone: string }>(
        'SELECT id, user_id, email, phone FROM patients WHERE id = $1',
        [body.patientId]
      );
      const pat = patRes.rows[0];
      if (!pat) throw new AppError(404, 'PATIENT_NOT_FOUND', 'Patient not found');

      const allowed = await isConsentGranted(db, pat.id, 'SMS_EMAIL_NOTIFICATIONS', 'notification_service');
      if (!allowed) {
        throw new AppError(403, 'CONSENT_REVOKED', 'Patient opted out of SMS/Email notifications');
      }

      const idempotencyKey = `manual-${randomUUID()}`;
      const jobId = await jobQueue.enqueue('SEND_NOTIFICATION', idempotencyKey, {
        idempotencyKey,
        patientId: pat.id,
        recipientUserId: pat.user_id,
        recipientAddress: body.channel === 'email' ? pat.email : pat.phone,
        channel: body.channel,
        templateName: 'SANDBOX_DIRECT',
        subject: body.subject,
        body: body.body
      });
      await jobQueue.processPendingOnce();

      sendSuccess(req, res, { queued: true, jobId, channel: body.channel }, 202);
    } catch (err) {
      next(err);
    }
  });

  router.get('/jobs', requireRoles(db, 'admin'), async (req, res, next) => {
    try {
      const rows = await db.query('SELECT * FROM background_jobs ORDER BY created_at DESC LIMIT 50');
      sendSuccess(req, res, rows.rows);
    } catch (err) {
      next(err);
    }
  });

  router.post('/jobs/:id/retry', requireRoles(db, 'admin'), async (req, res, next) => {
    try {
      await jobQueue.retryDeadLetterJob(String(req.params.id));
      const processed = await jobQueue.processPendingOnce();
      sendSuccess(req, res, { retried: true, processed });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
