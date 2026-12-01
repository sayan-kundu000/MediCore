import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { DbClient } from '../../db/client.js';
import { requireRoles } from '../../middleware/auth.js';
import { sha256Hex } from '../../utils/crypto.js';
import { AppError, parsePagination, sendSuccess } from '../../utils/http.js';
import { logger } from '../../utils/logger.js';
import { recordAuditLog } from '../audit/auditService.js';
import { isConsentGranted } from '../consent/consentService.js';
import type { JobQueueManager } from '../jobs/jobQueue.js';

const bookAppointmentSchema = z.object({
  patientId: z.string().uuid(),
  providerId: z.string().uuid(),
  departmentId: z.string().uuid().optional(),
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime(),
  patientTimezone: z.string().min(2).max(64).default('America/New_York'),
  reason: z.string().min(3).max(300),
  joinWaitlistOnConflict: z.boolean().default(false)
});

const statusTransitionSchema = z.object({
  status: z.enum(['CHECKED_IN', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'NO_SHOW']),
  cancelledReason: z.string().max(300).optional()
});

const ALLOWED_TRANSITIONS: Record<string, string[]> = {
  SCHEDULED: ['CHECKED_IN', 'CANCELLED', 'NO_SHOW'],
  CHECKED_IN: ['IN_PROGRESS', 'CANCELLED', 'NO_SHOW'],
  IN_PROGRESS: ['COMPLETED'],
  COMPLETED: [],
  CANCELLED: [],
  NO_SHOW: []
};

export function createAppointmentRoutes(db: DbClient, jobQueue: JobQueueManager): Router {
  const router = Router();

  router.get('/', async (req, res, next) => {
    try {
      const actor = req.actor!;
      const { page, limit, offset } = parsePagination(req.query as Record<string, unknown>);
      const status = typeof req.query.status === 'string' ? req.query.status : null;
      const providerId = typeof req.query.providerId === 'string' ? req.query.providerId : null;

      const conditions: string[] = [];
      const params: unknown[] = [];

      if (actor.role === 'patient') {
        params.push(actor.patientId);
        conditions.push(`a.patient_id = $${params.length}`);
      } else if (actor.role === 'doctor') {
        params.push(actor.providerId);
        conditions.push(`a.provider_id = $${params.length}`);
      } else if (actor.role === 'nurse') {
        params.push(actor.departmentId);
        conditions.push(`a.department_id = $${params.length}`);
      } else if (actor.role === 'lab_tech' || actor.role === 'billing_officer') {
        throw new AppError(403, 'FORBIDDEN', 'Role does not have appointment schedule access');
      }

      if (status) {
        params.push(status);
        conditions.push(`a.status = $${params.length}`);
      }
      if (providerId && actor.role !== 'doctor') {
        params.push(providerId);
        conditions.push(`a.provider_id = $${params.length}`);
      }

      const whereSql = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
      const countRes = await db.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM appointments a ${whereSql}`,
        params
      );
      const total = Number(countRes.rows[0]?.count || 0);

      params.push(limit, offset);
      const rowsRes = await db.query(
        `SELECT a.*, p.full_name AS patient_name, p.mrn AS patient_mrn,
                u.full_name AS provider_name, prov.specialty AS provider_specialty,
                prov.timezone AS provider_timezone, d.name AS department_name
         FROM appointments a
         JOIN patients p ON p.id = a.patient_id
         JOIN providers prov ON prov.id = a.provider_id
         JOIN users u ON u.id = prov.user_id
         JOIN departments d ON d.id = a.department_id
         ${whereSql}
         ORDER BY a.starts_at ASC
         LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params
      );

      sendSuccess(req, res, rowsRes.rows, 200, {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit))
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/', requireRoles(db, 'patient', 'receptionist', 'doctor', 'admin'), async (req, res, next) => {
    try {
      const actor = req.actor!;
      const body = bookAppointmentSchema.parse(req.body);

      if (actor.role === 'patient' && actor.patientId !== body.patientId) {
        throw new AppError(403, 'FORBIDDEN_IDOR', 'Patients may only book appointments for themselves');
      }

      const startMs = new Date(body.startsAt).getTime();
      const endMs = new Date(body.endsAt).getTime();
      if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
        throw new AppError(400, 'INVALID_TIME_RANGE', 'Appointment endsAt must be strictly after startsAt');
      }
      if (endMs - startMs > 4 * 3600 * 1000) {
        throw new AppError(400, 'DURATION_TOO_LONG', 'Appointment duration cannot exceed 4 hours');
      }

      const idempKey = req.header('idempotency-key');
      const requestHash = sha256Hex(JSON.stringify(body));
      if (idempKey) {
        const cached = await db.query<{ request_hash: string; response_status: number; response_body: unknown }>(
          'SELECT request_hash, response_status, response_body FROM idempotency_keys WHERE key = $1',
          [idempKey]
        );
        if (cached.rows[0]) {
          if (cached.rows[0].request_hash !== requestHash) {
            throw new AppError(409, 'IDEMPOTENCY_KEY_MISMATCH', 'Idempotency-Key reused with different request payload');
          }
          res.status(cached.rows[0].response_status).json(cached.rows[0].response_body);
          return;
        }
      }

      const outcome = await db.withTransaction(async (tx) => {
        const provRes = await tx.query<{ id: string; department_id: string; staff_type: string }>(
          'SELECT id, department_id, staff_type FROM providers WHERE id = $1 FOR UPDATE',
          [body.providerId]
        );
        const provider = provRes.rows[0];
        if (!provider || provider.staff_type !== 'doctor') {
          throw new AppError(404, 'PROVIDER_NOT_FOUND', 'Target doctor provider was not found');
        }

        const patRes = await tx.query<{ id: string; email: string; user_id: string | null }>(
          'SELECT id, email, user_id FROM patients WHERE id = $1',
          [body.patientId]
        );
        const patient = patRes.rows[0];
        if (!patient) {
          throw new AppError(404, 'PATIENT_NOT_FOUND', 'Patient record was not found');
        }

        const deptId = body.departmentId || provider.department_id;
        const overlap = await tx.query<{ id: string }>(
          `SELECT id FROM appointments
           WHERE provider_id = $1
             AND status IN ('SCHEDULED', 'CHECKED_IN', 'IN_PROGRESS')
             AND starts_at < $3 AND ends_at > $2
           LIMIT 1`,
          [body.providerId, body.startsAt, body.endsAt]
        );

        if (overlap.rows[0]) {
          logger.incrementMetric('appointment_conflicts_total');
          if (body.joinWaitlistOnConflict) {
            const waitId = randomUUID();
            const waitRes = await tx.query(
              `INSERT INTO waitlist_entries (
                id, patient_id, provider_id, department_id, preferred_date, preferred_start, preferred_end, priority, status, notes
              ) VALUES ($1,$2,$3,$4,$5,$6,$7,2,'WAITING',$8)
              RETURNING *`,
              [
                waitId,
                body.patientId,
                body.providerId,
                deptId,
                body.startsAt.slice(0, 10),
                body.startsAt,
                body.endsAt,
                `Waitlisted due to slot collision: ${body.reason}`
              ]
            );
            return { type: 'waitlisted' as const, record: waitRes.rows[0], patient };
          }
          throw new AppError(
            409,
            'APPOINTMENT_TIME_CONFLICT',
            'Requested doctor already has an overlapping active appointment in this time window'
          );
        }

        const apptId = randomUUID();
        const inserted = await tx.query(
          `INSERT INTO appointments (
            id, patient_id, provider_id, department_id, starts_at, ends_at,
            patient_timezone, status, reason, created_by_user_id
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,'SCHEDULED',$8,$9)
          RETURNING *`,
          [
            apptId,
            body.patientId,
            body.providerId,
            deptId,
            body.startsAt,
            body.endsAt,
            body.patientTimezone,
            body.reason,
            actor.userId
          ]
        );
        return { type: 'booked' as const, record: inserted.rows[0], patient };
      });

      if (outcome.type === 'waitlisted') {
        await recordAuditLog(db, {
          requestId: req.requestId,
          actorUserId: actor.userId,
          actorRole: actor.role,
          action: 'APPOINTMENT_WAITLISTED',
          resourceType: 'waitlist',
          resourceId: String((outcome.record as { id: string }).id),
          patientId: body.patientId,
          outcome: 'ALLOWED',
          statusCode: 202,
          ipAddress: req.ip || null
        });
        sendSuccess(req, res, { waitlisted: true, waitlistEntry: outcome.record }, 202);
        return;
      }

      const apptRecord = outcome.record as { id: string; starts_at: string };
      const notifConsent = await isConsentGranted(db, body.patientId, 'SMS_EMAIL_NOTIFICATIONS', 'notification_service');
      if (notifConsent) {
        await jobQueue.enqueue('SEND_NOTIFICATION', `appt-booked-${apptRecord.id}`, {
          patientId: body.patientId,
          recipientUserId: outcome.patient.user_id,
          recipientAddress: outcome.patient.email,
          channel: 'email',
          templateName: 'APPOINTMENT_CONFIRMED',
          subject: 'MediCore Synthetic Appointment Confirmed',
          body: `Your synthetic appointment (${apptRecord.id}) is scheduled for ${apptRecord.starts_at} (${body.patientTimezone}).`
        });
        await jobQueue.processPendingOnce();
      }

      await recordAuditLog(db, {
        requestId: req.requestId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        action: 'APPOINTMENT_BOOKED',
        resourceType: 'appointment',
        resourceId: apptRecord.id,
        patientId: body.patientId,
        outcome: 'ALLOWED',
        statusCode: 201,
        ipAddress: req.ip || null
      });

      const responseEnvelope = {
        success: true,
        data: outcome.record,
        error: null,
        meta: { requestId: req.requestId, timestamp: new Date().toISOString() }
      };

      if (idempKey) {
        await db.query(
          `INSERT INTO idempotency_keys (key, actor_user_id, method, path, request_hash, response_status, response_body)
           VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb) ON CONFLICT (key) DO NOTHING`,
          [idempKey, actor.userId, req.method, req.originalUrl, requestHash, 201, JSON.stringify(responseEnvelope)]
        );
      }

      res.status(201).json(responseEnvelope);
    } catch (err) {
      next(err);
    }
  });

  router.patch('/:id/status', async (req, res, next) => {
    try {
      const actor = req.actor!;
      const apptId = req.params.id;
      const body = statusTransitionSchema.parse(req.body);

      const apptRes = await db.query<{
        id: string;
        patient_id: string;
        provider_id: string;
        department_id: string;
        starts_at: string;
        ends_at: string;
        status: string;
      }>('SELECT * FROM appointments WHERE id = $1', [apptId]);
      const appt = apptRes.rows[0];
      if (!appt) {
        throw new AppError(404, 'APPOINTMENT_NOT_FOUND', 'Appointment not found');
      }

      if (actor.role === 'patient') {
        if (actor.patientId !== appt.patient_id) {
          throw new AppError(403, 'FORBIDDEN_IDOR', 'Cannot modify another patient appointment');
        }
        if (body.status !== 'CANCELLED') {
          throw new AppError(403, 'FORBIDDEN', 'Patients may only cancel their own appointments');
        }
      } else if (actor.role === 'lab_tech' || actor.role === 'billing_officer') {
        throw new AppError(403, 'FORBIDDEN', 'Role cannot transition appointment status');
      }

      const allowed = ALLOWED_TRANSITIONS[appt.status] || [];
      if (!allowed.includes(body.status)) {
        throw new AppError(
          409,
          'INVALID_STATE_TRANSITION',
          `Cannot transition appointment from ${appt.status} to ${body.status}`
        );
      }

      const promotedWaitlist = await db.withTransaction(async (tx) => {
        await tx.query(
          `UPDATE appointments
           SET status = $1,
               checked_in_at = CASE WHEN $1 = 'CHECKED_IN' AND checked_in_at IS NULL THEN NOW() ELSE checked_in_at END,
               cancelled_reason = COALESCE($2, cancelled_reason),
               updated_at = NOW()
           WHERE id = $3`,
          [body.status, body.cancelledReason ?? null, apptId]
        );

        // If cancelled, attempt automatic waitlist promotion for the freed time slot
        if (body.status === 'CANCELLED') {
          const waitRes = await tx.query<{
            id: string;
            patient_id: string;
            department_id: string;
            notes: string;
          }>(
            `SELECT id, patient_id, department_id, notes
             FROM waitlist_entries
             WHERE provider_id = $1 AND status = 'WAITING'
               AND preferred_date = ($2::timestamptz AT TIME ZONE 'UTC')::date
             ORDER BY priority ASC, created_at ASC
             LIMIT 1`,
            [appt.provider_id, appt.starts_at]
          );

          const candidate = waitRes.rows[0];
          if (candidate) {
            const promotedApptId = randomUUID();
            await tx.query(
              `INSERT INTO appointments (
                id, patient_id, provider_id, department_id, starts_at, ends_at,
                patient_timezone, status, reason, created_by_user_id
              ) VALUES ($1,$2,$3,$4,$5,$6,'UTC','SCHEDULED',$7,$8)`,
              [
                promotedApptId,
                candidate.patient_id,
                appt.provider_id,
                candidate.department_id,
                appt.starts_at,
                appt.ends_at,
                'Auto-promoted from waitlist',
                actor.userId
              ]
            );
            await tx.query(
              `UPDATE waitlist_entries
               SET status = 'PROMOTED', promoted_appointment_id = $1, updated_at = NOW()
               WHERE id = $2`,
              [promotedApptId, candidate.id]
            );
            return { waitlistId: candidate.id, promotedAppointmentId: promotedApptId, patientId: candidate.patient_id };
          }
        }
        return null;
      });

      if (promotedWaitlist) {
        const pat = await db.query<{ email: string; user_id: string | null }>(
          'SELECT email, user_id FROM patients WHERE id = $1',
          [promotedWaitlist.patientId]
        );
        if (pat.rows[0]) {
          await jobQueue.enqueue('SEND_NOTIFICATION', `waitlist-promoted-${promotedWaitlist.promotedAppointmentId}`, {
            patientId: promotedWaitlist.patientId,
            recipientUserId: pat.rows[0].user_id,
            recipientAddress: pat.rows[0].email,
            channel: 'email',
            templateName: 'WAITLIST_PROMOTED',
            subject: 'MediCore Waitlist Spot Opened!',
            body: `A slot opened with your provider at ${appt.starts_at}. Appointment ${promotedWaitlist.promotedAppointmentId} has been booked.`
          });
          await jobQueue.processPendingOnce();
        }
      }

      const updated = await db.query('SELECT * FROM appointments WHERE id = $1', [apptId]);
      await recordAuditLog(db, {
        requestId: req.requestId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        action: `APPOINTMENT_${body.status}`,
        resourceType: 'appointment',
        resourceId: apptId,
        patientId: appt.patient_id,
        outcome: 'ALLOWED',
        statusCode: 200,
        metadata: promotedWaitlist ? { promotedWaitlist } : {},
        ipAddress: req.ip || null
      });

      sendSuccess(req, res, {
        appointment: updated.rows[0],
        promotedWaitlist
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/waitlist', requireRoles(db, 'patient', 'receptionist', 'doctor', 'admin'), async (req, res, next) => {
    try {
      const actor = req.actor!;
      const params: unknown[] = [];
      let where = '';
      if (actor.role === 'patient') {
        params.push(actor.patientId);
        where = 'WHERE w.patient_id = $1';
      } else if (actor.role === 'doctor') {
        params.push(actor.providerId);
        where = 'WHERE w.provider_id = $1';
      }

      const resRows = await db.query(
        `SELECT w.*, p.full_name AS patient_name, u.full_name AS provider_name
         FROM waitlist_entries w
         JOIN patients p ON p.id = w.patient_id
         JOIN providers prov ON prov.id = w.provider_id
         JOIN users u ON u.id = prov.user_id
         ${where}
         ORDER BY w.status ASC, w.priority ASC, w.created_at ASC`,
        params
      );
      sendSuccess(req, res, resRows.rows);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
