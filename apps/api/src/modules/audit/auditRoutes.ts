import { Router } from 'express';
import type { DbClient } from '../../db/client.js';
import { requireRoles } from '../../middleware/auth.js';
import { parsePagination, sendSuccess } from '../../utils/http.js';

export function createAuditRoutes(db: DbClient): Router {
  const router = Router();

  router.get('/', requireRoles(db, 'admin', 'doctor'), async (req, res, next) => {
    try {
      const actor = req.actor!;
      const { page, limit, offset } = parsePagination(req.query as Record<string, unknown>);
      const outcome = typeof req.query.outcome === 'string' ? req.query.outcome : null;
      const action = typeof req.query.action === 'string' ? req.query.action : null;
      const patientId = typeof req.query.patientId === 'string' ? req.query.patientId : null;

      const conditions: string[] = [];
      const params: unknown[] = [];

      if (actor.role === 'doctor') {
        params.push(actor.userId);
        conditions.push(`a.actor_user_id = $${params.length}`);
      }
      if (outcome) {
        params.push(outcome);
        conditions.push(`a.outcome = $${params.length}`);
      }
      if (action) {
        params.push(`%${action}%`);
        conditions.push(`a.action ILIKE $${params.length}`);
      }
      if (patientId) {
        params.push(patientId);
        conditions.push(`a.patient_id = $${params.length}`);
      }

      const whereSql = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
      const countRes = await db.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM audit_logs a ${whereSql}`,
        params
      );
      const total = Number(countRes.rows[0]?.count || 0);

      params.push(limit, offset);
      const rowsRes = await db.query(
        `SELECT a.id, a.request_id, a.actor_user_id, a.actor_role, u.email AS actor_email,
                a.action, a.resource_type, a.resource_id, a.patient_id, a.outcome,
                a.status_code, a.reason, a.ip_address, a.metadata, a.created_at
         FROM audit_logs a
         LEFT JOIN users u ON u.id = a.actor_user_id
         ${whereSql}
         ORDER BY a.created_at DESC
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

  return router;
}
