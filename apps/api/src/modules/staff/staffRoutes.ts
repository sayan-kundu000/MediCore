import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { DbClient } from '../../db/client.js';
import { requireRoles } from '../../middleware/auth.js';
import { AppError, sendSuccess } from '../../utils/http.js';
import { recordAuditLog } from '../audit/auditService.js';

const scheduleSchema = z.object({
  dayOfWeek: z.number().int().min(0).max(6),
  startTime: z.string().regex(/^\d{2}:\d{2}$/),
  endTime: z.string().regex(/^\d{2}:\d{2}$/),
  slotMinutes: z.union([z.literal(15), z.literal(20), z.literal(30), z.literal(45), z.literal(60)]).default(30),
  isActive: z.boolean().default(true)
});

export function createStaffRoutes(db: DbClient): Router {
  const router = Router();

  router.get('/departments', async (req, res, next) => {
    try {
      const result = await db.query('SELECT id, code, name, floor, timezone FROM departments ORDER BY name');
      sendSuccess(req, res, result.rows);
    } catch (err) {
      next(err);
    }
  });

  router.get('/providers', async (req, res, next) => {
    try {
      const result = await db.query(
        `SELECT prov.id, prov.user_id, u.full_name, u.email, prov.department_id,
                d.name AS department_name, d.code AS department_code,
                prov.license_number, prov.specialty, prov.staff_type, prov.timezone, prov.consultation_fee
         FROM providers prov
         JOIN users u ON u.id = prov.user_id
         JOIN departments d ON d.id = prov.department_id
         WHERE u.is_active = TRUE
         ORDER BY prov.staff_type, u.full_name`
      );
      sendSuccess(req, res, result.rows);
    } catch (err) {
      next(err);
    }
  });

  router.get('/providers/:providerId/schedules', async (req, res, next) => {
    try {
      const result = await db.query(
        `SELECT id, provider_id, day_of_week, start_time, end_time, slot_minutes, is_active
         FROM provider_schedules
         WHERE provider_id = $1
         ORDER BY day_of_week, start_time`,
        [req.params.providerId]
      );
      sendSuccess(req, res, result.rows);
    } catch (err) {
      next(err);
    }
  });

  router.put('/providers/:providerId/schedules', requireRoles(db, 'admin', 'doctor'), async (req, res, next) => {
    try {
      const { providerId } = req.params;
      if (req.actor!.role === 'doctor' && req.actor!.providerId !== providerId) {
        throw new AppError(403, 'FORBIDDEN', 'Doctors may only update their own schedule');
      }
      const body = scheduleSchema.parse(req.body);
      if (body.endTime <= body.startTime) {
        throw new AppError(400, 'INVALID_TIME_WINDOW', 'endTime must be later than startTime');
      }

      const upserted = await db.query(
        `INSERT INTO provider_schedules (id, provider_id, day_of_week, start_time, end_time, slot_minutes, is_active)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (provider_id, day_of_week, start_time, end_time)
         DO UPDATE SET slot_minutes = EXCLUDED.slot_minutes, is_active = EXCLUDED.is_active
         RETURNING *`,
        [randomUUID(), providerId, body.dayOfWeek, body.startTime, body.endTime, body.slotMinutes, body.isActive]
      );

      await recordAuditLog(db, {
        requestId: req.requestId,
        actorUserId: req.actor!.userId,
        actorRole: req.actor!.role,
        action: 'PROVIDER_SCHEDULE_UPDATED',
        resourceType: 'provider_schedule',
        resourceId: String(upserted.rows[0]?.id),
        patientId: null,
        outcome: 'ALLOWED',
        statusCode: 200,
        ipAddress: req.ip || null
      });

      sendSuccess(req, res, upserted.rows[0]);
    } catch (err) {
      next(err);
    }
  });

  router.get('/providers/:providerId/availability', async (req, res, next) => {
    try {
      const { providerId } = req.params;
      const dateStr = typeof req.query.date === 'string' ? req.query.date : new Date().toISOString().slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
        throw new AppError(400, 'INVALID_DATE', 'date query parameter must use YYYY-MM-DD');
      }

      const provRes = await db.query<{ id: string; timezone: string }>(
        'SELECT id, timezone FROM providers WHERE id = $1',
        [providerId]
      );
      if (!provRes.rows[0]) {
        throw new AppError(404, 'PROVIDER_NOT_FOUND', 'Provider not found');
      }

      const targetDate = new Date(`${dateStr}T00:00:00Z`);
      const dayOfWeek = targetDate.getUTCDay();
      const schedules = await db.query<{
        start_time: string;
        end_time: string;
        slot_minutes: number;
      }>(
        `SELECT start_time, end_time, slot_minutes
         FROM provider_schedules
         WHERE provider_id = $1 AND day_of_week = $2 AND is_active = TRUE
         ORDER BY start_time`,
        [providerId, dayOfWeek]
      );

      const dayStart = new Date(`${dateStr}T00:00:00Z`);
      const dayEnd = new Date(dayStart.getTime() + 24 * 3600 * 1000);
      const booked = await db.query<{ starts_at: string; ends_at: string }>(
        `SELECT starts_at, ends_at FROM appointments
         WHERE provider_id = $1
           AND status IN ('SCHEDULED', 'CHECKED_IN', 'IN_PROGRESS')
           AND starts_at < $3 AND ends_at > $2`,
        [providerId, dayStart.toISOString(), dayEnd.toISOString()]
      );

      const slots: Array<{ startsAt: string; endsAt: string; available: boolean }> = [];
      for (const sched of schedules.rows) {
        const [sh, sm] = sched.start_time.split(':').map(Number);
        const [eh, em] = sched.end_time.split(':').map(Number);
        let cur = new Date(`${dateStr}T${String(sh).padStart(2, '0')}:${String(sm).padStart(2, '0')}:00Z`).getTime();
        const end = new Date(`${dateStr}T${String(eh).padStart(2, '0')}:${String(em).padStart(2, '0')}:00Z`).getTime();
        const step = sched.slot_minutes * 60 * 1000;

        while (cur + step <= end) {
          const slotStart = cur;
          const slotEnd = cur + step;
          const overlaps = booked.rows.some((b) => {
            const bs = new Date(b.starts_at).getTime();
            const be = new Date(b.ends_at).getTime();
            return bs < slotEnd && be > slotStart;
          });
          slots.push({
            startsAt: new Date(slotStart).toISOString(),
            endsAt: new Date(slotEnd).toISOString(),
            available: !overlaps
          });
          cur += step;
        }
      }

      sendSuccess(req, res, {
        providerId,
        providerTimezone: provRes.rows[0].timezone,
        date: dateStr,
        slots
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
