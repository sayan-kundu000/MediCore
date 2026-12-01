import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { AppConfig } from '../../config/env.js';
import type { DbClient } from '../../db/client.js';
import { requireRoles } from '../../middleware/auth.js';
import { AppError, sendSuccess } from '../../utils/http.js';
import { logger } from '../../utils/logger.js';
import { recordAuditLog } from '../audit/auditService.js';
import { isConsentGranted } from '../consent/consentService.js';

const syncSchema = z.object({
  resourceType: z.enum(['Patient', 'Appointment', 'Encounter', 'Observation']),
  localId: z.string().uuid()
});

async function fetchWithRetry(url: string, init: RequestInit, timeoutMs: number, retries = 2): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const response = await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(timeoutMs)
      });
      if (response.status >= 500 && attempt < retries) {
        await new Promise((r) => setTimeout(r, 150 * Math.pow(2, attempt)));
        continue;
      }
      return response;
    } catch (err) {
      lastError = err;
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 150 * Math.pow(2, attempt)));
      }
    }
  }
  throw lastError;
}

export function createFhirRoutes(db: DbClient, config: AppConfig): Router {
  const router = Router();

  router.get('/R4/metadata', (_req, res) => {
    res.json({
      resourceType: 'CapabilityStatement',
      status: 'active',
      date: new Date().toISOString(),
      kind: 'instance',
      fhirVersion: '4.0.1',
      format: ['json'],
      rest: [
        {
          mode: 'server',
          resource: [
            { type: 'Patient', interaction: [{ code: 'read' }] },
            { type: 'Appointment', interaction: [{ code: 'read' }] },
            { type: 'Encounter', interaction: [{ code: 'read' }] },
            { type: 'Observation', interaction: [{ code: 'read' }] }
          ]
        }
      ]
    });
  });

  router.get('/records', requireRoles(db, 'doctor', 'admin', 'patient'), async (req, res, next) => {
    try {
      const actor = req.actor!;
      const params: unknown[] = [];
      let where = '';
      if (actor.role === 'patient') {
        params.push(actor.patientId);
        where = 'WHERE f.patient_id = $1';
      }

      const rows = await db.query(
        `SELECT f.*, p.full_name AS patient_name, p.mrn AS patient_mrn
         FROM fhir_sync_records f
         JOIN patients p ON p.id = f.patient_id
         ${where}
         ORDER BY f.created_at DESC
         LIMIT 50`,
        params
      );
      sendSuccess(req, res, rows.rows);
    } catch (err) {
      next(err);
    }
  });

  router.post('/sync', requireRoles(db, 'doctor', 'admin'), async (req, res, next) => {
    try {
      const actor = req.actor!;
      const body = syncSchema.parse(req.body);
      let patientId = '';
      let fhirPayload: Record<string, unknown> = {};

      if (body.resourceType === 'Patient') {
        const pRes = await db.query<{
          id: string;
          mrn: string;
          full_name: string;
          date_of_birth: string;
          sex: string;
        }>('SELECT id, mrn, full_name, date_of_birth, sex FROM patients WHERE id = $1', [body.localId]);
        const p = pRes.rows[0];
        if (!p) throw new AppError(404, 'PATIENT_NOT_FOUND', 'Synthetic patient not found');
        patientId = p.id;
        fhirPayload = {
          resourceType: 'Patient',
          id: p.id,
          identifier: [{ system: 'urn:medicore:synthetic-mrn', value: p.mrn }],
          name: [{ text: p.full_name }],
          gender: p.sex,
          birthDate: String(p.date_of_birth).slice(0, 10)
        };
      } else if (body.resourceType === 'Appointment') {
        const aRes = await db.query<{
          id: string;
          patient_id: string;
          provider_id: string;
          starts_at: string;
          ends_at: string;
          status: string;
          reason: string;
        }>('SELECT * FROM appointments WHERE id = $1', [body.localId]);
        const a = aRes.rows[0];
        if (!a) throw new AppError(404, 'APPOINTMENT_NOT_FOUND', 'Appointment not found');
        patientId = a.patient_id;
        fhirPayload = {
          resourceType: 'Appointment',
          id: a.id,
          status: a.status.toLowerCase(),
          description: a.reason,
          start: a.starts_at,
          end: a.ends_at,
          participant: [
            { actor: { reference: `Patient/${a.patient_id}` }, status: 'accepted' },
            { actor: { reference: `Practitioner/${a.provider_id}` }, status: 'accepted' }
          ]
        };
      } else if (body.resourceType === 'Encounter') {
        const eRes = await db.query<{
          id: string;
          patient_id: string;
          provider_id: string;
          status: string;
          chief_complaint: string;
          started_at: string;
        }>('SELECT * FROM encounters WHERE id = $1', [body.localId]);
        const e = eRes.rows[0];
        if (!e) throw new AppError(404, 'ENCOUNTER_NOT_FOUND', 'Encounter not found');
        patientId = e.patient_id;
        fhirPayload = {
          resourceType: 'Encounter',
          id: e.id,
          status: e.status === 'SIGNED' || e.status === 'COMPLETED' ? 'finished' : 'in-progress',
          subject: { reference: `Patient/${e.patient_id}` },
          reasonCode: [{ text: e.chief_complaint }],
          period: { start: e.started_at }
        };
      } else {
        const lRes = await db.query<{
          id: string;
          patient_id: string;
          test_code: string;
          test_name: string;
          measured_value: string;
          unit: string;
          recorded_at: string;
        }>(
          `SELECT lr.id, lr.patient_id, lo.test_code, lo.test_name, lr.measured_value, lr.unit, lr.recorded_at
           FROM lab_results lr
           JOIN lab_orders lo ON lo.id = lr.lab_order_id
           WHERE lr.id = $1 OR lo.id = $1
           LIMIT 1`,
          [body.localId]
        );
        const obs = lRes.rows[0];
        if (!obs) throw new AppError(404, 'OBSERVATION_NOT_FOUND', 'Lab result observation not found');
        patientId = obs.patient_id;
        fhirPayload = {
          resourceType: 'Observation',
          id: obs.id,
          status: 'final',
          code: { coding: [{ system: 'http://loinc.org', code: obs.test_code, display: obs.test_name }] },
          subject: { reference: `Patient/${obs.patient_id}` },
          effectiveDateTime: obs.recorded_at,
          valueQuantity: { value: Number(obs.measured_value), unit: obs.unit }
        };
      }

      const consentAllowed = await isConsentGranted(db, patientId, 'FHIR_EXTERNAL_EXPORT', 'fhir_exchange');
      if (!consentAllowed) {
        await db.query(
          `INSERT INTO fhir_sync_records (
            id, resource_type, local_resource_id, patient_id, fhir_resource_id, target_server, direction, status, payload
          ) VALUES ($1,$2,$3,$4,$5,$6,'OUTBOUND','BLOCKED_CONSENT',$7::jsonb)`,
          [
            randomUUID(),
            body.resourceType,
            body.localId,
            patientId,
            `blocked-${body.localId}`,
            config.fhirMode === 'external' ? config.fhirExternalBaseUrl : 'medicore-local-fhir-r4-sandbox',
            JSON.stringify(fhirPayload)
          ]
        );

        await recordAuditLog(db, {
          requestId: req.requestId,
          actorUserId: actor.userId,
          actorRole: actor.role,
          action: 'FHIR_SYNC_BLOCKED_CONSENT',
          resourceType: body.resourceType,
          resourceId: body.localId,
          patientId,
          outcome: 'DENIED',
          statusCode: 403,
          reason: 'Patient has revoked FHIR_EXTERNAL_EXPORT consent',
          ipAddress: req.ip || null
        });

        throw new AppError(403, 'CONSENT_REVOKED', 'Patient opted out of FHIR external export');
      }

      let targetServer = 'medicore-local-fhir-r4-sandbox';
      let fhirResourceId = `syn-${body.resourceType.toLowerCase()}-${body.localId.slice(0, 8)}`;
      let status: 'SYNCED' | 'FAILED' = 'SYNCED';

      if (config.fhirMode === 'external') {
        targetServer = config.fhirExternalBaseUrl;
        try {
          const resp = await fetchWithRetry(
            `${config.fhirExternalBaseUrl}/${body.resourceType}`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/fhir+json', Accept: 'application/fhir+json' },
              body: JSON.stringify(fhirPayload)
            },
            config.fhirTimeoutMs
          );
          if (!resp.ok) {
            status = 'FAILED';
          } else {
            const json = (await resp.json()) as { id?: string };
            if (json.id) fhirResourceId = json.id;
          }
        } catch {
          status = 'FAILED';
        }
      }

      logger.incrementMetric('fhir_sync_total');
      const syncRecord = await db.query(
        `INSERT INTO fhir_sync_records (
          id, resource_type, local_resource_id, patient_id, fhir_resource_id, target_server, direction, status, payload
        ) VALUES ($1,$2,$3,$4,$5,$6,'OUTBOUND',$7,$8::jsonb)
        RETURNING *`,
        [
          randomUUID(),
          body.resourceType,
          body.localId,
          patientId,
          fhirResourceId,
          targetServer,
          status,
          JSON.stringify(fhirPayload)
        ]
      );

      await recordAuditLog(db, {
        requestId: req.requestId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        action: 'FHIR_RESOURCE_SYNCED',
        resourceType: body.resourceType,
        resourceId: body.localId,
        patientId,
        outcome: status === 'SYNCED' ? 'ALLOWED' : 'ERROR',
        statusCode: status === 'SYNCED' ? 200 : 502,
        ipAddress: req.ip || null
      });

      sendSuccess(req, res, syncRecord.rows[0], status === 'SYNCED' ? 201 : 502);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
