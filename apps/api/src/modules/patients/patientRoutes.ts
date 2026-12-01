import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { DbClient } from '../../db/client.js';
import { requireRoles } from '../../middleware/auth.js';
import { AppError, parsePagination, sendSuccess } from '../../utils/http.js';
import { recordAuditLog } from '../audit/auditService.js';
import { assertPatientAccess } from '../consent/consentService.js';

const createPatientSchema = z.object({
  fullName: z.string().min(2).max(120),
  dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  sex: z.enum(['female', 'male', 'other', 'unknown']),
  phone: z.string().min(6).max(30),
  email: z.string().email(),
  address: z.string().min(5).max(300),
  emergencyContact: z.string().min(3).max(200),
  allergies: z.array(z.string().max(80)).default([]),
  primaryProviderId: z.string().uuid().optional().nullable(),
  timezone: z.string().min(2).max(64).default('America/New_York')
});

const updatePatientSchema = createPatientSchema.partial();

export function createPatientRoutes(db: DbClient): Router {
  const router = Router();

  router.get('/', async (req, res, next) => {
    try {
      const actor = req.actor!;
      const { page, limit, offset } = parsePagination(req.query as Record<string, unknown>);
      const search = typeof req.query.q === 'string' ? req.query.q.trim() : '';

      const params: unknown[] = [];
      const conditions: string[] = [];

      if (actor.role === 'patient') {
        params.push(actor.patientId);
        conditions.push(`p.id = $${params.length}`);
      } else if (actor.role === 'doctor') {
        params.push(actor.providerId);
        conditions.push(`(
          p.primary_provider_id = $${params.length}
          OR EXISTS (SELECT 1 FROM appointments a WHERE a.patient_id = p.id AND a.provider_id = $${params.length})
          OR EXISTS (SELECT 1 FROM encounters e WHERE e.patient_id = p.id AND e.provider_id = $${params.length})
        )`);
      } else if (actor.role === 'nurse') {
        params.push(actor.departmentId);
        conditions.push(`(
          EXISTS (SELECT 1 FROM appointments a WHERE a.patient_id = p.id AND a.department_id = $${params.length})
          OR EXISTS (SELECT 1 FROM encounters e WHERE e.patient_id = p.id AND e.department_id = $${params.length})
        )`);
      } else if (actor.role === 'lab_tech') {
        conditions.push(`EXISTS (SELECT 1 FROM lab_orders lo WHERE lo.patient_id = p.id)`);
      }

      if (search) {
        params.push(`%${search}%`);
        conditions.push(`(p.full_name ILIKE $${params.length} OR p.mrn ILIKE $${params.length})`);
      }

      const whereSql = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
      const countRes = await db.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM patients p ${whereSql}`,
        params
      );
      const total = Number(countRes.rows[0]?.count || 0);

      // Least-privilege projection: reception & billing & lab techs do not see allergies list
      const includeClinicalFields = actor.role === 'doctor' || actor.role === 'nurse' || actor.role === 'patient' || actor.role === 'admin';
      const selectCols = includeClinicalFields
        ? `p.id, p.mrn, p.full_name, p.date_of_birth, p.sex, p.phone, p.email, p.address, p.emergency_contact, p.allergies, p.primary_provider_id, p.timezone, p.is_synthetic, p.created_at`
        : `p.id, p.mrn, p.full_name, p.date_of_birth, p.sex, p.phone, p.email, p.timezone, p.is_synthetic, p.created_at`;

      params.push(limit, offset);
      const rowsRes = await db.query(
        `SELECT ${selectCols}
         FROM patients p
         ${whereSql}
         ORDER BY p.created_at DESC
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

  router.post('/', requireRoles(db, 'admin', 'receptionist'), async (req, res, next) => {
    try {
      const body = createPatientSchema.parse(req.body);
      const patientId = randomUUID();
      const mrn = `MRN-2026-${Math.floor(1000 + Math.random() * 9000)}`;

      const created = await db.withTransaction(async (tx) => {
        const resPatient = await tx.query(
          `INSERT INTO patients (
            id, mrn, full_name, date_of_birth, sex, phone, email, address,
            emergency_contact, allergies, primary_provider_id, timezone, is_synthetic
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,TRUE)
          RETURNING *`,
          [
            patientId,
            mrn,
            body.fullName,
            body.dateOfBirth,
            body.sex,
            body.phone,
            body.email,
            body.address,
            body.emergencyContact,
            JSON.stringify(body.allergies),
            body.primaryProviderId ?? null,
            body.timezone
          ]
        );

        const defaultScopes = [
          ['CLINICAL_RECORD_ACCESS', 'doctor'],
          ['CLINICAL_RECORD_ACCESS', 'nurse'],
          ['LAB_RESULT_SHARE', 'doctor'],
          ['LAB_RESULT_SHARE', 'lab_tech'],
          ['BILLING_SUMMARY_SHARE', 'billing_officer'],
          ['FHIR_EXTERNAL_EXPORT', 'fhir_exchange'],
          ['SMS_EMAIL_NOTIFICATIONS', 'notification_service']
        ];
        for (const [scope, grantee] of defaultScopes) {
          await tx.query(
            `INSERT INTO consents (id, patient_id, scope, grantee_role, granted, granted_by_user_id, reason)
             VALUES ($1,$2,$3,$4,TRUE,$5,'Initial synthetic intake consent')`,
            [randomUUID(), patientId, scope, grantee, req.actor!.userId]
          );
        }
        return resPatient.rows[0];
      });

      await recordAuditLog(db, {
        requestId: req.requestId,
        actorUserId: req.actor!.userId,
        actorRole: req.actor!.role,
        action: 'PATIENT_CREATED',
        resourceType: 'patient',
        resourceId: patientId,
        patientId,
        outcome: 'ALLOWED',
        statusCode: 201,
        ipAddress: req.ip || null
      });

      sendSuccess(req, res, created, 201);
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id', async (req, res, next) => {
    try {
      const patientId = String(req.params.id);
      const actor = req.actor!;
      const context =
        actor.role === 'receptionist'
          ? 'DEMOGRAPHICS'
          : actor.role === 'billing_officer'
            ? 'BILLING'
            : actor.role === 'lab_tech'
              ? 'LAB'
              : 'CLINICAL';

      await assertPatientAccess(db, req, patientId, context, 'PATIENT_RECORD_READ');

      const resPatient = await db.query(
        `SELECT p.*, u.email AS primary_provider_email, prov.specialty AS primary_provider_specialty
         FROM patients p
         LEFT JOIN providers prov ON prov.id = p.primary_provider_id
         LEFT JOIN users u ON u.id = prov.user_id
         WHERE p.id = $1`,
        [patientId]
      );

      if (!resPatient.rows[0]) {
        throw new AppError(404, 'PATIENT_NOT_FOUND', 'Patient not found');
      }

      const row = { ...resPatient.rows[0] } as Record<string, unknown>;
      if (actor.role === 'receptionist' || actor.role === 'billing_officer' || actor.role === 'lab_tech') {
        delete row.allergies;
      }

      await recordAuditLog(db, {
        requestId: req.requestId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        action: 'PATIENT_RECORD_READ',
        resourceType: 'patient',
        resourceId: patientId,
        patientId,
        outcome: 'ALLOWED',
        statusCode: 200,
        ipAddress: req.ip || null
      });

      sendSuccess(req, res, row);
    } catch (err) {
      next(err);
    }
  });

  router.patch('/:id', requireRoles(db, 'admin', 'receptionist', 'patient'), async (req, res, next) => {
    try {
      const patientId = String(req.params.id);
      await assertPatientAccess(db, req, patientId, 'DEMOGRAPHICS', 'PATIENT_RECORD_UPDATE');
      const body = updatePatientSchema.parse(req.body);

      const fields: string[] = [];
      const params: unknown[] = [];
      const map: Record<string, unknown> = {
        full_name: body.fullName,
        phone: body.phone,
        email: body.email,
        address: body.address,
        emergency_contact: body.emergencyContact,
        timezone: body.timezone
      };
      for (const [col, val] of Object.entries(map)) {
        if (val !== undefined) {
          params.push(val);
          fields.push(`${col} = $${params.length}`);
        }
      }
      if (body.allergies !== undefined && req.actor!.role !== 'receptionist') {
        params.push(JSON.stringify(body.allergies));
        fields.push(`allergies = $${params.length}::jsonb`);
      }

      if (fields.length === 0) {
        throw new AppError(400, 'NO_UPDATES', 'No valid fields provided for update');
      }

      params.push(patientId);
      const updated = await db.query(
        `UPDATE patients SET ${fields.join(', ')}, updated_at = NOW() WHERE id = $${params.length} RETURNING *`,
        params
      );

      await recordAuditLog(db, {
        requestId: req.requestId,
        actorUserId: req.actor!.userId,
        actorRole: req.actor!.role,
        action: 'PATIENT_RECORD_UPDATED',
        resourceType: 'patient',
        resourceId: patientId,
        patientId,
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
