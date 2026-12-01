import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { DbClient } from '../../db/client.js';
import { AppError, sendSuccess } from '../../utils/http.js';
import { recordAuditLog } from '../audit/auditService.js';
import { assertPatientAccess } from './consentService.js';

const updateConsentSchema = z.object({
  scope: z.enum([
    'CLINICAL_RECORD_ACCESS',
    'LAB_RESULT_SHARE',
    'BILLING_SUMMARY_SHARE',
    'FHIR_EXTERNAL_EXPORT',
    'SMS_EMAIL_NOTIFICATIONS'
  ]),
  granteeRole: z.enum([
    'doctor',
    'nurse',
    'lab_tech',
    'billing_officer',
    'receptionist',
    'fhir_exchange',
    'notification_service'
  ]),
  granted: z.boolean(),
  reason: z.string().min(3).max(300)
});

export function createConsentRoutes(db: DbClient): Router {
  const router = Router();

  router.get('/patient/:patientId', async (req, res, next) => {
    try {
      const { patientId } = req.params;
      await assertPatientAccess(db, req, patientId, 'CONSENT', 'CONSENT_READ');

      const result = await db.query(
        `SELECT id, patient_id, scope, grantee_role, granted, granted_by_user_id, reason, updated_at
         FROM consents
         WHERE patient_id = $1
         ORDER BY scope, grantee_role`,
        [patientId]
      );

      await recordAuditLog(db, {
        requestId: req.requestId,
        actorUserId: req.actor!.userId,
        actorRole: req.actor!.role,
        action: 'CONSENT_READ',
        resourceType: 'consent',
        resourceId: patientId,
        patientId,
        outcome: 'ALLOWED',
        statusCode: 200,
        ipAddress: req.ip || null
      });

      sendSuccess(req, res, result.rows);
    } catch (err) {
      next(err);
    }
  });

  router.put('/patient/:patientId', async (req, res, next) => {
    try {
      const { patientId } = req.params;
      const actor = req.actor!;
      if (actor.role !== 'admin' && !(actor.role === 'patient' && actor.patientId === patientId)) {
        await recordAuditLog(db, {
          requestId: req.requestId,
          actorUserId: actor.userId,
          actorRole: actor.role,
          action: 'CONSENT_UPDATE_DENIED',
          resourceType: 'consent',
          resourceId: patientId,
          patientId,
          outcome: 'DENIED',
          statusCode: 403,
          reason: 'Only the patient or hospital administrator may modify patient consents',
          ipAddress: req.ip || null
        });
        throw new AppError(403, 'FORBIDDEN', 'Only the patient or an administrator can update consent settings');
      }

      const body = updateConsentSchema.parse(req.body);
      const patientCheck = await db.query('SELECT id FROM patients WHERE id = $1', [patientId]);
      if (!patientCheck.rows[0]) {
        throw new AppError(404, 'PATIENT_NOT_FOUND', 'Patient was not found');
      }

      const upserted = await db.query(
        `INSERT INTO consents (id, patient_id, scope, grantee_role, granted, granted_by_user_id, reason, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
         ON CONFLICT (patient_id, scope, grantee_role)
         DO UPDATE SET
           granted = EXCLUDED.granted,
           granted_by_user_id = EXCLUDED.granted_by_user_id,
           reason = EXCLUDED.reason,
           updated_at = NOW()
         RETURNING id, patient_id, scope, grantee_role, granted, reason, updated_at`,
        [randomUUID(), patientId, body.scope, body.granteeRole, body.granted, actor.userId, body.reason]
      );

      await recordAuditLog(db, {
        requestId: req.requestId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        action: body.granted ? 'CONSENT_GRANTED' : 'CONSENT_REVOKED',
        resourceType: 'consent',
        resourceId: String(upserted.rows[0]?.id ?? patientId),
        patientId,
        outcome: 'ALLOWED',
        statusCode: 200,
        reason: body.reason,
        metadata: { scope: body.scope, granteeRole: body.granteeRole, granted: body.granted },
        ipAddress: req.ip || null
      });

      sendSuccess(req, res, upserted.rows[0]);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
