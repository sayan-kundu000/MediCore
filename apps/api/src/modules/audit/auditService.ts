import { randomUUID } from 'node:crypto';
import type { DbClient } from '../../db/client.js';
import { logger } from '../../utils/logger.js';

export interface AuditInput {
  requestId: string;
  actorUserId: string | null;
  actorRole: string;
  action: string;
  resourceType: string;
  resourceId: string | null;
  patientId: string | null;
  outcome: 'ALLOWED' | 'DENIED' | 'ERROR';
  statusCode: number;
  reason?: string | null;
  ipAddress?: string | null;
  metadata?: Record<string, unknown>;
}

export async function recordAuditLog(db: DbClient, entry: AuditInput): Promise<void> {
  if (db.isOutageSimulated()) return;
  try {
    await db.query(
      `INSERT INTO audit_logs (
        id, request_id, actor_user_id, actor_role, action, resource_type,
        resource_id, patient_id, outcome, status_code, reason, ip_address, metadata
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb)`,
      [
        randomUUID(),
        entry.requestId,
        entry.actorUserId,
        entry.actorRole,
        entry.action,
        entry.resourceType,
        entry.resourceId,
        entry.patientId,
        entry.outcome,
        entry.statusCode,
        entry.reason ?? null,
        entry.ipAddress ?? null,
        JSON.stringify(entry.metadata ?? {})
      ]
    );
  } catch (err) {
    logger.error('Failed to persist audit log', {
      requestId: entry.requestId,
      action: entry.action,
      errorMessage: err instanceof Error ? err.message : String(err)
    });
  }
}
