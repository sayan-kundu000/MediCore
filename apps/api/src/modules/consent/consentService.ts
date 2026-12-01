import type { Request } from 'express';
import type { DbClient } from '../../db/client.js';
import type { AuthenticatedActor } from '../../middleware/requestContext.js';
import { AppError } from '../../utils/http.js';
import { logger } from '../../utils/logger.js';
import { recordAuditLog } from '../audit/auditService.js';

export type ConsentScope =
  | 'CLINICAL_RECORD_ACCESS'
  | 'LAB_RESULT_SHARE'
  | 'BILLING_SUMMARY_SHARE'
  | 'FHIR_EXTERNAL_EXPORT'
  | 'SMS_EMAIL_NOTIFICATIONS';

export type AccessContext =
  | 'DEMOGRAPHICS'
  | 'CLINICAL'
  | 'LAB'
  | 'BILLING'
  | 'FHIR'
  | 'CONSENT';

export async function isConsentGranted(
  db: DbClient,
  patientId: string,
  scope: ConsentScope,
  granteeRole: string
): Promise<boolean> {
  const res = await db.query<{ granted: boolean }>(
    `SELECT granted FROM consents
     WHERE patient_id = $1 AND scope = $2 AND grantee_role = $3`,
    [patientId, scope, granteeRole]
  );
  // Default deny if explicit consent row is missing or false
  return res.rows[0]?.granted === true;
}

export async function assertPatientAccess(
  db: DbClient,
  req: Request,
  patientId: string,
  context: AccessContext,
  action: string
): Promise<void> {
  const actor: AuthenticatedActor | undefined = req.actor;
  if (!actor) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication is required');
  }

  const patientRes = await db.query<{ id: string; primary_provider_id: string | null }>(
    'SELECT id, primary_provider_id FROM patients WHERE id = $1',
    [patientId]
  );
  if (!patientRes.rows[0]) {
    throw new AppError(404, 'PATIENT_NOT_FOUND', 'Synthetic patient record was not found');
  }

  const deny = async (code: string, message: string, reason: string): Promise<never> => {
    logger.incrementMetric('auth_denied_total');
    await recordAuditLog(db, {
      requestId: req.requestId,
      actorUserId: actor.userId,
      actorRole: actor.role,
      action,
      resourceType: 'patient',
      resourceId: patientId,
      patientId,
      outcome: 'DENIED',
      statusCode: 403,
      reason,
      ipAddress: req.ip || null
    });
    throw new AppError(403, code, message);
  };

  if (actor.role === 'patient') {
    if (actor.patientId !== patientId) {
      await deny('FORBIDDEN_IDOR', 'Patients may only access their own records', 'Cross-patient IDOR attempt blocked');
    }
    return;
  }

  if (actor.role === 'admin') {
    return;
  }

  if (actor.role === 'receptionist') {
    if (context === 'DEMOGRAPHICS' || context === 'CONSENT') return;
    await deny('FORBIDDEN_ROLE', 'Receptionists cannot view clinical, lab, or billing details', `Blocked context ${context}`);
  }

  if (actor.role === 'billing_officer') {
    if (context !== 'BILLING') {
      await deny('FORBIDDEN_ROLE', 'Billing officers may only access billing summaries', `Blocked context ${context}`);
    }
    const granted = await isConsentGranted(db, patientId, 'BILLING_SUMMARY_SHARE', 'billing_officer');
    if (!granted) {
      await deny('CONSENT_REVOKED', 'Patient has revoked billing summary sharing consent', 'BILLING_SUMMARY_SHARE revoked');
    }
    return;
  }

  if (actor.role === 'lab_tech') {
    if (context !== 'LAB') {
      await deny('FORBIDDEN_ROLE', 'Laboratory technicians may only access laboratory orders and results', `Blocked context ${context}`);
    }
    const granted = await isConsentGranted(db, patientId, 'LAB_RESULT_SHARE', 'lab_tech');
    if (!granted) {
      await deny('CONSENT_REVOKED', 'Patient has revoked laboratory sharing consent', 'LAB_RESULT_SHARE revoked');
    }
    return;
  }

  if (actor.role === 'doctor') {
    if (context === 'BILLING') {
      await deny('FORBIDDEN_ROLE', 'Clinicians cannot modify or view financial billing ledgers directly', 'Blocked billing access');
    }
    const isPrimary = actor.providerId && patientRes.rows[0].primary_provider_id === actor.providerId;
    let hasRelationship = Boolean(isPrimary);

    if (!hasRelationship && actor.providerId) {
      const rel = await db.query<{ found: number }>(
        `SELECT 1 AS found FROM appointments WHERE patient_id = $1 AND provider_id = $2
         UNION ALL
         SELECT 1 AS found FROM encounters WHERE patient_id = $1 AND provider_id = $2
         LIMIT 1`,
        [patientId, actor.providerId]
      );
      hasRelationship = rel.rows.length > 0;
    }

    if (!hasRelationship) {
      await deny(
        'CARE_RELATIONSHIP_REQUIRED',
        'Access denied: no active care relationship with this patient',
        'Doctor attempted access without primary or encounter relationship'
      );
    }

    if (context === 'CLINICAL') {
      const granted = await isConsentGranted(db, patientId, 'CLINICAL_RECORD_ACCESS', 'doctor');
      if (!granted) {
        await deny('CONSENT_REVOKED', 'Patient has revoked clinical record access consent for doctors', 'CLINICAL_RECORD_ACCESS revoked');
      }
    }
    if (context === 'LAB') {
      const granted = await isConsentGranted(db, patientId, 'LAB_RESULT_SHARE', 'doctor');
      if (!granted) {
        await deny('CONSENT_REVOKED', 'Patient has revoked lab result access consent for doctors', 'LAB_RESULT_SHARE revoked');
      }
    }
    if (context === 'FHIR') {
      const granted = await isConsentGranted(db, patientId, 'FHIR_EXTERNAL_EXPORT', 'fhir_exchange');
      if (!granted) {
        await deny('CONSENT_REVOKED', 'Patient has opted out of FHIR external export', 'FHIR_EXTERNAL_EXPORT revoked');
      }
    }
    return;
  }

  if (actor.role === 'nurse') {
    if (context !== 'CLINICAL' && context !== 'DEMOGRAPHICS' && context !== 'LAB') {
      await deny('FORBIDDEN_ROLE', 'Nurses cannot access billing or external export workflows', `Blocked context ${context}`);
    }
    if (actor.departmentId) {
      const deptRel = await db.query<{ found: number }>(
        `SELECT 1 AS found FROM appointments WHERE patient_id = $1 AND department_id = $2
         UNION ALL
         SELECT 1 AS found FROM encounters WHERE patient_id = $1 AND department_id = $2
         LIMIT 1`,
        [patientId, actor.departmentId]
      );
      if (deptRel.rows.length === 0) {
        await deny('CARE_RELATIONSHIP_REQUIRED', 'Nurse access requires an active department care relationship', 'No department encounter/appointment');
      }
    }
    if (context === 'CLINICAL') {
      const granted = await isConsentGranted(db, patientId, 'CLINICAL_RECORD_ACCESS', 'nurse');
      if (!granted) {
        await deny('CONSENT_REVOKED', 'Patient has revoked clinical access consent for nursing staff', 'CLINICAL_RECORD_ACCESS nurse revoked');
      }
    }
    return;
  }

  await deny('FORBIDDEN', 'Unauthorized role access attempt', 'Unhandled role');
}
