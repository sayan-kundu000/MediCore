import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { DbClient } from '../../db/client.js';
import { requireRoles } from '../../middleware/auth.js';
import { sha256Hex } from '../../utils/crypto.js';
import { AppError, parsePagination, sendSuccess } from '../../utils/http.js';
import { recordAuditLog } from '../audit/auditService.js';
import { assertPatientAccess } from '../consent/consentService.js';

const createInvoiceSchema = z.object({
  patientId: z.string().uuid(),
  encounterId: z.string().uuid().optional().nullable(),
  lineItems: z
    .array(
      z.object({
        code: z.string().min(2).max(40),
        description: z.string().min(2).max(200),
        amount: z.number().nonnegative().max(100000)
      })
    )
    .min(1),
  taxAmount: z.number().nonnegative().max(10000).default(0),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
});

const paymentSchema = z.object({
  amount: z.number().positive().max(100000)
});

export function createBillingRoutes(db: DbClient): Router {
  const router = Router();

  router.get('/invoices', requireRoles(db, 'patient', 'billing_officer', 'admin'), async (req, res, next) => {
    try {
      const actor = req.actor!;
      const { page, limit, offset } = parsePagination(req.query as Record<string, unknown>);
      const params: unknown[] = [];
      let where = '';

      if (actor.role === 'patient') {
        params.push(actor.patientId);
        where = 'WHERE i.patient_id = $1';
      }

      const countRes = await db.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM invoices i ${where}`,
        params
      );
      const total = Number(countRes.rows[0]?.count || 0);

      params.push(limit, offset);
      const rows = await db.query(
        `SELECT i.*, p.full_name AS patient_name, p.mrn AS patient_mrn
         FROM invoices i
         JOIN patients p ON p.id = i.patient_id
         ${where}
         ORDER BY i.created_at DESC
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

  router.post('/invoices', requireRoles(db, 'billing_officer', 'admin'), async (req, res, next) => {
    try {
      const actor = req.actor!;
      const body = createInvoiceSchema.parse(req.body);
      await assertPatientAccess(db, req, body.patientId, 'BILLING', 'INVOICE_CREATE');

      const idempKey = req.header('idempotency-key');
      const requestHash = sha256Hex(JSON.stringify(body));
      if (idempKey) {
        const cached = await db.query<{ request_hash: string; response_status: number; response_body: unknown }>(
          'SELECT request_hash, response_status, response_body FROM idempotency_keys WHERE key = $1',
          [idempKey]
        );
        if (cached.rows[0]) {
          if (cached.rows[0].request_hash !== requestHash) {
            throw new AppError(409, 'IDEMPOTENCY_KEY_MISMATCH', 'Idempotency-Key payload mismatch');
          }
          res.status(cached.rows[0].response_status).json(cached.rows[0].response_body);
          return;
        }
      }

      const subtotal = Number(body.lineItems.reduce((sum, li) => sum + li.amount, 0).toFixed(2));
      const totalAmount = Number((subtotal + body.taxAmount).toFixed(2));
      const invoiceId = randomUUID();
      const invoiceNumber = `INV-SYN-2026-${Math.floor(1000 + Math.random() * 9000)}`;

      const created = await db.query(
        `INSERT INTO invoices (
          id, invoice_number, patient_id, encounter_id, line_items,
          subtotal, tax_amount, total_amount, paid_amount, status, issued_by_user_id, due_date
        ) VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,0,'ISSUED',$9,$10)
        RETURNING *`,
        [
          invoiceId,
          invoiceNumber,
          body.patientId,
          body.encounterId ?? null,
          JSON.stringify(body.lineItems),
          subtotal,
          body.taxAmount,
          totalAmount,
          actor.userId,
          body.dueDate
        ]
      );

      await recordAuditLog(db, {
        requestId: req.requestId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        action: 'INVOICE_CREATED',
        resourceType: 'invoice',
        resourceId: invoiceId,
        patientId: body.patientId,
        outcome: 'ALLOWED',
        statusCode: 201,
        ipAddress: req.ip || null
      });

      const envelope = {
        success: true,
        data: created.rows[0],
        error: null,
        meta: { requestId: req.requestId, timestamp: new Date().toISOString() }
      };
      if (idempKey) {
        await db.query(
          `INSERT INTO idempotency_keys (key, actor_user_id, method, path, request_hash, response_status, response_body)
           VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb) ON CONFLICT (key) DO NOTHING`,
          [idempKey, actor.userId, req.method, req.originalUrl, requestHash, 201, JSON.stringify(envelope)]
        );
      }

      res.status(201).json(envelope);
    } catch (err) {
      next(err);
    }
  });

  router.post('/invoices/:id/payments', requireRoles(db, 'billing_officer', 'patient', 'admin'), async (req, res, next) => {
    try {
      const actor = req.actor!;
      const body = paymentSchema.parse(req.body);

      const updated = await db.withTransaction(async (tx) => {
        const invRes = await tx.query<{
          id: string;
          patient_id: string;
          total_amount: string;
          paid_amount: string;
          status: string;
        }>('SELECT id, patient_id, total_amount, paid_amount, status FROM invoices WHERE id = $1 FOR UPDATE', [
          req.params.id
        ]);
        const inv = invRes.rows[0];
        if (!inv) throw new AppError(404, 'INVOICE_NOT_FOUND', 'Invoice not found');
        if (actor.role === 'patient' && actor.patientId !== inv.patient_id) {
          throw new AppError(403, 'FORBIDDEN_IDOR', 'Cannot pay another patient invoice');
        }
        if (inv.status === 'VOID' || inv.status === 'PAID') {
          throw new AppError(409, 'INVOICE_CLOSED', `Invoice is already ${inv.status}`);
        }

        const total = Number(inv.total_amount);
        const currentPaid = Number(inv.paid_amount);
        const nextPaid = Number((currentPaid + body.amount).toFixed(2));
        if (nextPaid > total) {
          throw new AppError(400, 'OVERPAYMENT_REJECTED', 'Sandbox payment exceeds remaining invoice balance');
        }

        const nextStatus = nextPaid === total ? 'PAID' : 'PARTIALLY_PAID';
        const resUpd = await tx.query(
          `UPDATE invoices SET paid_amount = $1, status = $2, updated_at = NOW() WHERE id = $3 RETURNING *`,
          [nextPaid, nextStatus, inv.id]
        );
        return resUpd.rows[0] as { id: string; patient_id: string };
      });

      await recordAuditLog(db, {
        requestId: req.requestId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        action: 'SANDBOX_PAYMENT_RECORDED',
        resourceType: 'invoice',
        resourceId: updated.id,
        patientId: updated.patient_id,
        outcome: 'ALLOWED',
        statusCode: 200,
        ipAddress: req.ip || null
      });

      sendSuccess(req, res, updated);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
