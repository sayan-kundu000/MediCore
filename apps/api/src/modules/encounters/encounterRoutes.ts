import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { DbClient } from '../../db/client.js';
import { requireRoles } from '../../middleware/auth.js';
import { AppError, parsePagination, sendSuccess } from '../../utils/http.js';
import { recordAuditLog } from '../audit/auditService.js';
import { assertPatientAccess } from '../consent/consentService.js';

const createEncounterSchema = z.object({
  appointmentId: z.string().uuid().optional().nullable(),
  patientId: z.string().uuid(),
  providerId: z.string().uuid().optional(),
  departmentId: z.string().uuid().optional(),
  chiefComplaint: z.string().min(3).max(400),
  vitals: z
    .object({
      bpSystolic: z.number().min(50).max(260).optional(),
      bpDiastolic: z.number().min(30).max(160).optional(),
      heartRate: z.number().min(25).max(240).optional(),
      tempC: z.number().min(33).max(43).optional(),
      spo2: z.number().min(50).max(100).optional()
    })
    .default({}),
  clinicalNotes: z.string().max(4000).default('')
});

const updateEncounterSchema = z.object({
  status: z.enum(['OPEN', 'IN_PROGRESS', 'COMPLETED', 'SIGNED']).optional(),
  vitals: createEncounterSchema.shape.vitals.optional(),
  clinicalNotes: z.string().max(4000).optional()
});

const diagnosisSchema = z.object({
  icd10Code: z.string().regex(/^[A-Z]\d{2}(\.[A-Z0-9]{1,4})?$/, 'Valid ICD-10 code required (e.g. Z00.00)'),
  description: z.string().min(3).max(300),
  severity: z.enum(['mild', 'moderate', 'severe']),
  isPrimary: z.boolean().default(false)
});

const prescriptionSchema = z.object({
  medicationName: z.string().min(2).max(160),
  dosageValue: z.number().positive().max(10000),
  dosageUnit: z.enum(['mg', 'mcg', 'g', 'mL', 'IU', 'units']),
  frequency: z.string().min(3).max(120),
  durationDays: z.number().int().min(1).max(365),
  route: z.enum(['oral', 'iv', 'im', 'topical', 'inhaled', 'subcutaneous']),
  instructions: z.string().max(500).default(''),
  issueImmediately: z.boolean().default(false)
});

const rxStatusSchema = z.object({
  status: z.enum(['ISSUED', 'DISPENSED', 'CANCELLED'])
});

const RX_TRANSITIONS: Record<string, string[]> = {
  DRAFT: ['ISSUED', 'CANCELLED'],
  ISSUED: ['DISPENSED', 'CANCELLED'],
  DISPENSED: [],
  CANCELLED: []
};

export function createEncounterRoutes(db: DbClient): Router {
  const router = Router();

  router.get('/', requireRoles(db, 'patient', 'doctor', 'nurse', 'admin'), async (req, res, next) => {
    try {
      const actor = req.actor!;
      const { page, limit, offset } = parsePagination(req.query as Record<string, unknown>);
      const conditions: string[] = [];
      const params: unknown[] = [];

      if (actor.role === 'patient') {
        params.push(actor.patientId);
        conditions.push(`e.patient_id = $${params.length}`);
      } else if (actor.role === 'doctor') {
        params.push(actor.providerId);
        conditions.push(`e.provider_id = $${params.length}`);
      } else if (actor.role === 'nurse') {
        params.push(actor.departmentId);
        conditions.push(`e.department_id = $${params.length}`);
      }

      const whereSql = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
      const countRes = await db.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM encounters e ${whereSql}`,
        params
      );
      const total = Number(countRes.rows[0]?.count || 0);

      params.push(limit, offset);
      const rows = await db.query(
        `SELECT e.*, p.full_name AS patient_name, p.mrn AS patient_mrn,
                u.full_name AS provider_name, d.name AS department_name
         FROM encounters e
         JOIN patients p ON p.id = e.patient_id
         JOIN providers prov ON prov.id = e.provider_id
         JOIN users u ON u.id = prov.user_id
         JOIN departments d ON d.id = e.department_id
         ${whereSql}
         ORDER BY e.started_at DESC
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

  router.get('/:id', requireRoles(db, 'patient', 'doctor', 'nurse', 'admin'), async (req, res, next) => {
    try {
      const encRes = await db.query<{ id: string; patient_id: string }>('SELECT * FROM encounters WHERE id = $1', [
        req.params.id
      ]);
      const encounter = encRes.rows[0];
      if (!encounter) {
        throw new AppError(404, 'ENCOUNTER_NOT_FOUND', 'Clinical encounter was not found');
      }

      await assertPatientAccess(db, req, encounter.patient_id, 'CLINICAL', 'ENCOUNTER_READ');

      const [diagnoses, prescriptions, labs] = await Promise.all([
        db.query('SELECT * FROM diagnoses WHERE encounter_id = $1 ORDER BY created_at DESC', [encounter.id]),
        db.query('SELECT * FROM medication_orders WHERE encounter_id = $1 ORDER BY created_at DESC', [encounter.id]),
        db.query(
          `SELECT lo.*, lr.measured_value, lr.unit, lr.reference_low, lr.reference_high, lr.abnormal_flag
           FROM lab_orders lo
           LEFT JOIN lab_results lr ON lr.lab_order_id = lo.id
           WHERE lo.encounter_id = $1
           ORDER BY lo.ordered_at DESC`,
          [encounter.id]
        )
      ]);

      await recordAuditLog(db, {
        requestId: req.requestId,
        actorUserId: req.actor!.userId,
        actorRole: req.actor!.role,
        action: 'ENCOUNTER_READ',
        resourceType: 'encounter',
        resourceId: encounter.id,
        patientId: encounter.patient_id,
        outcome: 'ALLOWED',
        statusCode: 200,
        ipAddress: req.ip || null
      });

      sendSuccess(req, res, {
        encounter,
        diagnoses: diagnoses.rows,
        prescriptions: prescriptions.rows,
        labOrders: labs.rows
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/', requireRoles(db, 'doctor', 'nurse', 'admin'), async (req, res, next) => {
    try {
      const actor = req.actor!;
      const body = createEncounterSchema.parse(req.body);
      await assertPatientAccess(db, req, body.patientId, 'CLINICAL', 'ENCOUNTER_CREATE');

      const providerId = body.providerId || actor.providerId;
      if (!providerId) {
        throw new AppError(400, 'PROVIDER_REQUIRED', 'A providerId is required to open an encounter');
      }
      const provRes = await db.query<{ department_id: string }>('SELECT department_id FROM providers WHERE id = $1', [
        providerId
      ]);
      if (!provRes.rows[0]) {
        throw new AppError(404, 'PROVIDER_NOT_FOUND', 'Provider was not found');
      }

      const deptId = body.departmentId || provRes.rows[0].department_id;
      const encounterId = randomUUID();

      const created = await db.withTransaction(async (tx) => {
        if (body.appointmentId) {
          await tx.query(
            `UPDATE appointments SET status = 'IN_PROGRESS', updated_at = NOW()
             WHERE id = $1 AND status IN ('SCHEDULED', 'CHECKED_IN')`,
            [body.appointmentId]
          );
        }
        const ins = await tx.query(
          `INSERT INTO encounters (
            id, appointment_id, patient_id, provider_id, department_id, status,
            chief_complaint, vitals, clinical_notes
          ) VALUES ($1,$2,$3,$4,$5,'IN_PROGRESS',$6,$7::jsonb,$8)
          RETURNING *`,
          [
            encounterId,
            body.appointmentId ?? null,
            body.patientId,
            providerId,
            deptId,
            body.chiefComplaint,
            JSON.stringify(body.vitals),
            body.clinicalNotes
          ]
        );
        return ins.rows[0];
      });

      await recordAuditLog(db, {
        requestId: req.requestId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        action: 'ENCOUNTER_CREATED',
        resourceType: 'encounter',
        resourceId: encounterId,
        patientId: body.patientId,
        outcome: 'ALLOWED',
        statusCode: 201,
        ipAddress: req.ip || null
      });

      sendSuccess(req, res, created, 201);
    } catch (err) {
      next(err);
    }
  });

  router.patch('/:id', requireRoles(db, 'doctor', 'nurse', 'admin'), async (req, res, next) => {
    try {
      const actor = req.actor!;
      const encRes = await db.query<{
        id: string;
        patient_id: string;
        appointment_id: string | null;
        status: string;
      }>('SELECT * FROM encounters WHERE id = $1', [req.params.id]);
      const encounter = encRes.rows[0];
      if (!encounter) {
        throw new AppError(404, 'ENCOUNTER_NOT_FOUND', 'Encounter not found');
      }
      if (encounter.status === 'SIGNED') {
        throw new AppError(409, 'ENCOUNTER_IMMUTABLE', 'Signed encounters are locked and cannot be modified');
      }

      await assertPatientAccess(db, req, encounter.patient_id, 'CLINICAL', 'ENCOUNTER_UPDATE');
      const body = updateEncounterSchema.parse(req.body);

      if (body.status === 'SIGNED' && actor.role !== 'doctor') {
        throw new AppError(403, 'FORBIDDEN', 'Only doctors may sign and lock clinical encounters');
      }

      const fields: string[] = [];
      const params: unknown[] = [];
      if (body.vitals !== undefined) {
        params.push(JSON.stringify(body.vitals));
        fields.push(`vitals = $${params.length}::jsonb`);
      }
      if (body.clinicalNotes !== undefined) {
        if (actor.role === 'nurse') {
          throw new AppError(403, 'FORBIDDEN', 'Nurses update vitals; only doctors edit final clinical assessment notes');
        }
        params.push(body.clinicalNotes);
        fields.push(`clinical_notes = $${params.length}`);
      }
      if (body.status !== undefined) {
        params.push(body.status);
        fields.push(`status = $${params.length}`);
        if (body.status === 'COMPLETED') {
          fields.push('completed_at = NOW()');
        }
        if (body.status === 'SIGNED') {
          params.push(actor.userId);
          fields.push(`completed_at = COALESCE(completed_at, NOW()), signed_at = NOW(), signed_by_user_id = $${params.length}`);
        }
      }

      if (fields.length === 0) {
        throw new AppError(400, 'NO_UPDATES', 'No valid encounter updates supplied');
      }

      params.push(encounter.id);
      const updated = await db.query(
        `UPDATE encounters SET ${fields.join(', ')}, updated_at = NOW() WHERE id = $${params.length} RETURNING *`,
        params
      );

      if ((body.status === 'COMPLETED' || body.status === 'SIGNED') && encounter.appointment_id) {
        await db.query(
          `UPDATE appointments SET status = 'COMPLETED', updated_at = NOW()
           WHERE id = $1 AND status = 'IN_PROGRESS'`,
          [encounter.appointment_id]
        );
      }

      await recordAuditLog(db, {
        requestId: req.requestId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        action: 'ENCOUNTER_UPDATED',
        resourceType: 'encounter',
        resourceId: encounter.id,
        patientId: encounter.patient_id,
        outcome: 'ALLOWED',
        statusCode: 200,
        ipAddress: req.ip || null
      });

      sendSuccess(req, res, updated.rows[0]);
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/diagnoses', requireRoles(db, 'doctor'), async (req, res, next) => {
    try {
      const actor = req.actor!;
      const encRes = await db.query<{ id: string; patient_id: string; status: string }>(
        'SELECT id, patient_id, status FROM encounters WHERE id = $1',
        [req.params.id]
      );
      const enc = encRes.rows[0];
      if (!enc) throw new AppError(404, 'ENCOUNTER_NOT_FOUND', 'Encounter not found');
      if (enc.status === 'SIGNED') throw new AppError(409, 'ENCOUNTER_IMMUTABLE', 'Cannot add diagnosis to a signed encounter');

      await assertPatientAccess(db, req, enc.patient_id, 'CLINICAL', 'DIAGNOSIS_CREATE');
      const body = diagnosisSchema.parse(req.body);

      const created = await db.query(
        `INSERT INTO diagnoses (id, encounter_id, patient_id, recorded_by_provider_id, icd10_code, description, severity, is_primary)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         RETURNING *`,
        [randomUUID(), enc.id, enc.patient_id, actor.providerId, body.icd10Code, body.description, body.severity, body.isPrimary]
      );

      await recordAuditLog(db, {
        requestId: req.requestId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        action: 'DIAGNOSIS_RECORDED',
        resourceType: 'diagnosis',
        resourceId: String(created.rows[0]?.id),
        patientId: enc.patient_id,
        outcome: 'ALLOWED',
        statusCode: 201,
        ipAddress: req.ip || null
      });

      sendSuccess(req, res, created.rows[0], 201);
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/prescriptions', requireRoles(db, 'doctor'), async (req, res, next) => {
    try {
      const actor = req.actor!;
      const encRes = await db.query<{ id: string; patient_id: string; status: string }>(
        'SELECT id, patient_id, status FROM encounters WHERE id = $1',
        [req.params.id]
      );
      const enc = encRes.rows[0];
      if (!enc) throw new AppError(404, 'ENCOUNTER_NOT_FOUND', 'Encounter not found');
      if (enc.status === 'SIGNED') throw new AppError(409, 'ENCOUNTER_IMMUTABLE', 'Cannot prescribe on a signed encounter');

      await assertPatientAccess(db, req, enc.patient_id, 'CLINICAL', 'PRESCRIPTION_CREATE');
      const body = prescriptionSchema.parse(req.body);

      // Synthetic allergy safety guard
      const patRes = await db.query<{ allergies: string[] }>('SELECT allergies FROM patients WHERE id = $1', [
        enc.patient_id
      ]);
      const allergies = (patRes.rows[0]?.allergies || []).map((a) => a.toLowerCase());
      const medLower = body.medicationName.toLowerCase();
      if (allergies.some((a) => a && (medLower.includes(a) || (a.includes('penicillin') && medLower.includes('amoxicillin'))))) {
        throw new AppError(
          422,
          'ALLERGY_CONTRAINDICATION',
          `Medication ${body.medicationName} triggers a recorded synthetic patient allergy alert`
        );
      }

      const status = body.issueImmediately ? 'ISSUED' : 'DRAFT';
      const created = await db.query(
        `INSERT INTO medication_orders (
          id, encounter_id, patient_id, prescriber_provider_id, medication_name,
          dosage_value, dosage_unit, frequency, duration_days, route, instructions, status, issued_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
        RETURNING *`,
        [
          randomUUID(),
          enc.id,
          enc.patient_id,
          actor.providerId,
          body.medicationName,
          body.dosageValue,
          body.dosageUnit,
          body.frequency,
          body.durationDays,
          body.route,
          body.instructions,
          status,
          status === 'ISSUED' ? new Date().toISOString() : null
        ]
      );

      await recordAuditLog(db, {
        requestId: req.requestId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        action: 'PRESCRIPTION_CREATED',
        resourceType: 'medication_order',
        resourceId: String(created.rows[0]?.id),
        patientId: enc.patient_id,
        outcome: 'ALLOWED',
        statusCode: 201,
        ipAddress: req.ip || null
      });

      sendSuccess(req, res, created.rows[0], 201);
    } catch (err) {
      next(err);
    }
  });

  router.patch('/prescriptions/:rxId/status', requireRoles(db, 'doctor', 'admin'), async (req, res, next) => {
    try {
      const rxRes = await db.query<{ id: string; patient_id: string; status: string }>(
        'SELECT id, patient_id, status FROM medication_orders WHERE id = $1',
        [req.params.rxId]
      );
      const rx = rxRes.rows[0];
      if (!rx) throw new AppError(404, 'PRESCRIPTION_NOT_FOUND', 'Prescription order not found');

      if (req.actor!.role === 'doctor') {
        await assertPatientAccess(db, req, rx.patient_id, 'CLINICAL', 'PRESCRIPTION_TRANSITION');
      }

      const body = rxStatusSchema.parse(req.body);
      const allowed = RX_TRANSITIONS[rx.status] || [];
      if (!allowed.includes(body.status)) {
        throw new AppError(409, 'INVALID_STATE_TRANSITION', `Cannot move prescription from ${rx.status} to ${body.status}`);
      }

      const updated = await db.query(
        `UPDATE medication_orders
         SET status = $1,
             issued_at = CASE WHEN $1 = 'ISSUED' AND issued_at IS NULL THEN NOW() ELSE issued_at END,
             dispensed_at = CASE WHEN $1 = 'DISPENSED' THEN NOW() ELSE dispensed_at END,
             updated_at = NOW()
         WHERE id = $2
         RETURNING *`,
        [body.status, rx.id]
      );

      await recordAuditLog(db, {
        requestId: req.requestId,
        actorUserId: req.actor!.userId,
        actorRole: req.actor!.role,
        action: `PRESCRIPTION_${body.status}`,
        resourceType: 'medication_order',
        resourceId: rx.id,
        patientId: rx.patient_id,
        outcome: 'ALLOWED',
        statusCode: 200,
        ipAddress: req.ip || null
      });

      sendSuccess(req, res, updated.rows[0]);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
