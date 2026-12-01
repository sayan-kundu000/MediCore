import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { DbClient } from '../../db/client.js';
import { requireRoles } from '../../middleware/auth.js';
import { AppError, parsePagination, sendSuccess } from '../../utils/http.js';
import { recordAuditLog } from '../audit/auditService.js';
import { assertPatientAccess } from '../consent/consentService.js';

const LAB_TEST_CATALOG: Record<string, { name: string; allowedUnits: string[]; low: number; high: number }> = {
  '2093-3': { name: 'Total Cholesterol (Synthetic)', allowedUnits: ['mg/dL', 'mmol/L'], low: 125, high: 200 },
  '718-7': { name: 'Hemoglobin (Synthetic CBC)', allowedUnits: ['g/dL'], low: 12.0, high: 17.5 },
  '2345-7': { name: 'Glucose Fasting (Synthetic)', allowedUnits: ['mg/dL', 'mmol/L'], low: 70, high: 99 },
  '6690-2': { name: 'WBC Count (Synthetic)', allowedUnits: ['10^9/L'], low: 4.0, high: 11.0 }
};

const createLabOrderSchema = z.object({
  encounterId: z.string().uuid(),
  patientId: z.string().uuid(),
  testCode: z.string().min(2).max(32),
  testName: z.string().min(2).max(160),
  priority: z.enum(['routine', 'urgent', 'stat']).default('routine')
});

const statusSchema = z.object({
  status: z.enum(['SAMPLE_COLLECTED', 'ANALYZING', 'RESULTED', 'VERIFIED', 'CANCELLED'])
});

const resultSchema = z.object({
  patientId: z.string().uuid().optional(),
  measuredValue: z.number().finite().min(0).max(100000),
  unit: z.string().min(1).max(30),
  referenceLow: z.number().finite(),
  referenceHigh: z.number().finite(),
  notes: z.string().max(1000).default(''),
  verifyNow: z.boolean().default(true)
});

const LAB_TRANSITIONS: Record<string, string[]> = {
  ORDERED: ['SAMPLE_COLLECTED', 'CANCELLED'],
  SAMPLE_COLLECTED: ['ANALYZING', 'CANCELLED'],
  ANALYZING: ['RESULTED', 'CANCELLED'],
  RESULTED: ['VERIFIED'],
  VERIFIED: [],
  CANCELLED: []
};

export function createLabRoutes(db: DbClient): Router {
  const router = Router();

  router.get('/orders', requireRoles(db, 'patient', 'doctor', 'nurse', 'lab_tech', 'admin'), async (req, res, next) => {
    try {
      const actor = req.actor!;
      const { page, limit, offset } = parsePagination(req.query as Record<string, unknown>);
      const conditions: string[] = [];
      const params: unknown[] = [];

      if (actor.role === 'patient') {
        params.push(actor.patientId);
        conditions.push(`lo.patient_id = $${params.length}`);
      } else if (actor.role === 'doctor') {
        params.push(actor.providerId);
        conditions.push(`lo.ordering_provider_id = $${params.length}`);
      } else if (actor.role === 'nurse') {
        params.push(actor.departmentId);
        conditions.push(`e.department_id = $${params.length}`);
      }

      const whereSql = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
      const countRes = await db.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count
         FROM lab_orders lo
         JOIN encounters e ON e.id = lo.encounter_id
         ${whereSql}`,
        params
      );
      const total = Number(countRes.rows[0]?.count || 0);

      params.push(limit, offset);
      const rows = await db.query(
        `SELECT lo.*, p.full_name AS patient_name, p.mrn AS patient_mrn,
                lr.measured_value, lr.unit, lr.reference_low, lr.reference_high,
                lr.abnormal_flag, lr.notes AS result_notes, lr.verified_at AS result_verified_at
         FROM lab_orders lo
         JOIN encounters e ON e.id = lo.encounter_id
         JOIN patients p ON p.id = lo.patient_id
         LEFT JOIN lab_results lr ON lr.lab_order_id = lo.id
         ${whereSql}
         ORDER BY lo.ordered_at DESC
         LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params
      );

      sendSuccess(req, res, rows.rows, 200, {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit))
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/orders', requireRoles(db, 'doctor'), async (req, res, next) => {
    try {
      const actor = req.actor!;
      const body = createLabOrderSchema.parse(req.body);
      await assertPatientAccess(db, req, body.patientId, 'CLINICAL', 'LAB_ORDER_CREATE');

      const encRes = await db.query<{ patient_id: string }>('SELECT patient_id FROM encounters WHERE id = $1', [
        body.encounterId
      ]);
      if (!encRes.rows[0]) throw new AppError(404, 'ENCOUNTER_NOT_FOUND', 'Encounter not found');
      if (encRes.rows[0].patient_id !== body.patientId) {
        throw new AppError(400, 'PATIENT_ENCOUNTER_MISMATCH', 'Encounter does not belong to the specified patient');
      }

      const orderId = randomUUID();
      const specimenId = `SPEC-SYN-${Math.floor(100000 + Math.random() * 900000)}`;
      const created = await db.query(
        `INSERT INTO lab_orders (
          id, encounter_id, patient_id, ordering_provider_id, test_code, test_name, priority, specimen_id, status
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'ORDERED')
        RETURNING *`,
        [orderId, body.encounterId, body.patientId, actor.providerId, body.testCode, body.testName, body.priority, specimenId]
      );

      await recordAuditLog(db, {
        requestId: req.requestId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        action: 'LAB_ORDER_CREATED',
        resourceType: 'lab_order',
        resourceId: orderId,
        patientId: body.patientId,
        outcome: 'ALLOWED',
        statusCode: 201,
        ipAddress: req.ip || null
      });

      sendSuccess(req, res, created.rows[0], 201);
    } catch (err) {
      next(err);
    }
  });

  router.patch('/orders/:id/status', requireRoles(db, 'lab_tech', 'nurse', 'doctor', 'admin'), async (req, res, next) => {
    try {
      const actor = req.actor!;
      const orderRes = await db.query<{ id: string; patient_id: string; status: string }>(
        'SELECT id, patient_id, status FROM lab_orders WHERE id = $1',
        [req.params.id]
      );
      const order = orderRes.rows[0];
      if (!order) throw new AppError(404, 'LAB_ORDER_NOT_FOUND', 'Lab order not found');

      await assertPatientAccess(db, req, order.patient_id, 'LAB', 'LAB_ORDER_STATUS_UPDATE');
      const body = statusSchema.parse(req.body);
      const allowed = LAB_TRANSITIONS[order.status] || [];
      if (!allowed.includes(body.status)) {
        throw new AppError(409, 'INVALID_STATE_TRANSITION', `Cannot transition lab order from ${order.status} to ${body.status}`);
      }

      const updated = await db.query(
        `UPDATE lab_orders
         SET status = $1,
             collected_at = CASE WHEN $1 = 'SAMPLE_COLLECTED' AND collected_at IS NULL THEN NOW() ELSE collected_at END,
             verified_at = CASE WHEN $1 = 'VERIFIED' THEN NOW() ELSE verified_at END,
             updated_at = NOW()
         WHERE id = $2
         RETURNING *`,
        [body.status, order.id]
      );

      await recordAuditLog(db, {
        requestId: req.requestId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        action: `LAB_ORDER_${body.status}`,
        resourceType: 'lab_order',
        resourceId: order.id,
        patientId: order.patient_id,
        outcome: 'ALLOWED',
        statusCode: 200,
        ipAddress: req.ip || null
      });

      sendSuccess(req, res, updated.rows[0]);
    } catch (err) {
      next(err);
    }
  });

  router.post('/orders/:id/result', requireRoles(db, 'lab_tech', 'admin'), async (req, res, next) => {
    try {
      const actor = req.actor!;
      const orderRes = await db.query<{ id: string; patient_id: string; test_code: string; status: string }>(
        'SELECT id, patient_id, test_code, status FROM lab_orders WHERE id = $1',
        [req.params.id]
      );
      const order = orderRes.rows[0];
      if (!order) throw new AppError(404, 'LAB_ORDER_NOT_FOUND', 'Lab order not found');

      const body = resultSchema.parse(req.body);

      // Explicit guard against incorrect patient association (Assessment 15 + DB trigger backup)
      if (body.patientId && body.patientId !== order.patient_id) {
        await recordAuditLog(db, {
          requestId: req.requestId,
          actorUserId: actor.userId,
          actorRole: actor.role,
          action: 'LAB_PATIENT_MISMATCH_BLOCKED',
          resourceType: 'lab_result',
          resourceId: order.id,
          patientId: order.patient_id,
          outcome: 'DENIED',
          statusCode: 400,
          reason: `Submitted patientId ${body.patientId} does not match order patient ${order.patient_id}`,
          ipAddress: req.ip || null
        });
        throw new AppError(400, 'LAB_PATIENT_MISMATCH', 'Lab result patient does not match the lab order patient');
      }

      if (body.referenceHigh < body.referenceLow) {
        throw new AppError(400, 'INVALID_REFERENCE_RANGE', 'referenceHigh must be >= referenceLow');
      }

      const catalog = LAB_TEST_CATALOG[order.test_code];
      if (catalog && !catalog.allowedUnits.includes(body.unit)) {
        throw new AppError(
          400,
          'INVALID_MEASUREMENT_UNIT',
          `Unit '${body.unit}' is invalid for test ${order.test_code}. Allowed: ${catalog.allowedUnits.join(', ')}`
        );
      }

      await assertPatientAccess(db, req, order.patient_id, 'LAB', 'LAB_RESULT_RECORD');

      let abnormalFlag: 'NORMAL' | 'LOW' | 'HIGH' | 'CRITICAL' = 'NORMAL';
      if (body.measuredValue < body.referenceLow * 0.6 || body.measuredValue > body.referenceHigh * 1.5) {
        abnormalFlag = 'CRITICAL';
      } else if (body.measuredValue < body.referenceLow) {
        abnormalFlag = 'LOW';
      } else if (body.measuredValue > body.referenceHigh) {
        abnormalFlag = 'HIGH';
      }

      const resultId = randomUUID();
      const targetOrderStatus = body.verifyNow ? 'VERIFIED' : 'RESULTED';

      const saved = await db.withTransaction(async (tx) => {
        const resInsert = await tx.query(
          `INSERT INTO lab_results (
            id, lab_order_id, patient_id, technician_user_id, measured_value, unit,
            reference_low, reference_high, abnormal_flag, notes, verified_by_user_id, verified_at
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
          RETURNING *`,
          [
            resultId,
            order.id,
            order.patient_id,
            actor.userId,
            body.measuredValue,
            body.unit,
            body.referenceLow,
            body.referenceHigh,
            abnormalFlag,
            body.notes,
            body.verifyNow ? actor.userId : null,
            body.verifyNow ? new Date().toISOString() : null
          ]
        );
        await tx.query(
          `UPDATE lab_orders
           SET status = $1,
               collected_at = COALESCE(collected_at, NOW()),
               verified_at = CASE WHEN $1 = 'VERIFIED' THEN NOW() ELSE verified_at END,
               updated_at = NOW()
           WHERE id = $2`,
          [targetOrderStatus, order.id]
        );
        return resInsert.rows[0];
      });

      await recordAuditLog(db, {
        requestId: req.requestId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        action: 'LAB_RESULT_RECORDED',
        resourceType: 'lab_result',
        resourceId: resultId,
        patientId: order.patient_id,
        outcome: 'ALLOWED',
        statusCode: 201,
        metadata: { abnormalFlag, testCode: order.test_code },
        ipAddress: req.ip || null
      });

      sendSuccess(req, res, saved, 201);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
