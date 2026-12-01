import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import type { AppConfig } from '../../config/env.js';
import type { DbClient } from '../../db/client.js';
import { createAuthMiddleware, type JwtClaims } from '../../middleware/auth.js';
import { generateOpaqueToken, hashPassword, sha256Hex, verifyPassword } from '../../utils/crypto.js';
import { AppError, sendSuccess } from '../../utils/http.js';
import { recordAuditLog } from '../audit/auditService.js';

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6)
});

const registerSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8).max(128),
  fullName: z.string().min(2).max(120),
  dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  sex: z.enum(['female', 'male', 'other', 'unknown']),
  phone: z.string().min(6).max(30),
  address: z.string().min(5).max(300),
  emergencyContact: z.string().min(3).max(200),
  timezone: z.string().min(2).max(64).default('America/New_York')
});

const refreshSchema = z.object({
  refreshToken: z.string().min(16)
});

interface ActorLookupRow {
  id: string;
  email: string;
  password_hash: string;
  full_name: string;
  role: JwtClaims['role'];
  is_active: boolean;
  patient_id: string | null;
  provider_id: string | null;
  department_id: string | null;
}

async function fetchActorByEmailOrId(db: DbClient, field: 'email' | 'id', value: string): Promise<ActorLookupRow | null> {
  const res = await db.query<ActorLookupRow>(
    `SELECT u.id, u.email, u.password_hash, u.full_name, u.role, u.is_active,
            pat.id AS patient_id,
            prov.id AS provider_id,
            prov.department_id AS department_id
     FROM users u
     LEFT JOIN patients pat ON pat.user_id = u.id
     LEFT JOIN providers prov ON prov.user_id = u.id
     WHERE u.${field} = $1
     LIMIT 1`,
    [value]
  );
  return res.rows[0] || null;
}

function signAccessToken(actor: ActorLookupRow, config: AppConfig): string {
  const claims: JwtClaims = {
    sub: actor.id,
    email: actor.email,
    fullName: actor.full_name,
    role: actor.role,
    patientId: actor.patient_id ?? null,
    providerId: actor.provider_id ?? null,
    departmentId: actor.department_id ?? null,
    tokenType: 'access'
  };
  return jwt.sign(claims, config.jwtAccessSecret, { expiresIn: config.jwtAccessTtlSeconds });
}

export function createAuthRoutes(config: AppConfig, db: DbClient): Router {
  const router = Router();
  const authenticate = createAuthMiddleware(config, db);

  router.post('/login', async (req, res, next) => {
    try {
      const { email, password } = loginSchema.parse(req.body);
      const actor = await fetchActorByEmailOrId(db, 'email', email.toLowerCase().trim());

      if (!actor || !actor.is_active || !verifyPassword(password, actor.password_hash)) {
        await recordAuditLog(db, {
          requestId: req.requestId,
          actorUserId: actor?.id ?? null,
          actorRole: actor?.role ?? 'anonymous',
          action: 'AUTH_LOGIN_FAILED',
          resourceType: 'session',
          resourceId: null,
          patientId: actor?.patient_id ?? null,
          outcome: 'DENIED',
          statusCode: 401,
          reason: 'Invalid synthetic credentials',
          ipAddress: req.ip || null
        });
        throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
      }

      const accessToken = signAccessToken(actor, config);
      const rawRefresh = generateOpaqueToken();
      const refreshId = randomUUID();
      const familyId = randomUUID();
      const expiresAt = new Date(Date.now() + config.jwtRefreshTtlSeconds * 1000).toISOString();

      await db.query(
        `INSERT INTO refresh_tokens (id, user_id, token_hash, family_id, expires_at)
         VALUES ($1, $2, $3, $4, $5)`,
        [refreshId, actor.id, sha256Hex(rawRefresh), familyId, expiresAt]
      );

      await recordAuditLog(db, {
        requestId: req.requestId,
        actorUserId: actor.id,
        actorRole: actor.role,
        action: 'AUTH_LOGIN_SUCCESS',
        resourceType: 'session',
        resourceId: refreshId,
        patientId: actor.patient_id ?? null,
        outcome: 'ALLOWED',
        statusCode: 200,
        ipAddress: req.ip || null
      });

      sendSuccess(req, res, {
        accessToken,
        refreshToken: rawRefresh,
        expiresInSeconds: config.jwtAccessTtlSeconds,
        user: {
          id: actor.id,
          email: actor.email,
          fullName: actor.full_name,
          role: actor.role,
          patientId: actor.patient_id,
          providerId: actor.provider_id,
          departmentId: actor.department_id
        }
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/register-patient', async (req, res, next) => {
    try {
      const body = registerSchema.parse(req.body);
      const email = body.email.toLowerCase().trim();
      const existing = await db.query('SELECT id FROM users WHERE email = $1', [email]);
      if (existing.rows[0]) {
        throw new AppError(409, 'EMAIL_EXISTS', 'An account with this email already exists');
      }

      const userId = randomUUID();
      const patientId = randomUUID();
      const mrn = `MRN-2026-${Math.floor(1000 + Math.random() * 9000)}`;
      const pwHash = hashPassword(body.password);

      await db.withTransaction(async (tx) => {
        await tx.query(
          `INSERT INTO users (id, email, password_hash, full_name, role, phone)
           VALUES ($1, $2, $3, $4, 'patient', $5)`,
          [userId, email, pwHash, body.fullName, body.phone]
        );
        await tx.query(
          `INSERT INTO patients (
            id, user_id, mrn, full_name, date_of_birth, sex, phone, email,
            address, emergency_contact, timezone, is_synthetic
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,TRUE)`,
          [
            patientId,
            userId,
            mrn,
            body.fullName,
            body.dateOfBirth,
            body.sex,
            body.phone,
            email,
            body.address,
            body.emergencyContact,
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
             VALUES ($1,$2,$3,$4,TRUE,$5,'Self-registration default consent')`,
            [randomUUID(), patientId, scope, grantee, userId]
          );
        }
      });

      await recordAuditLog(db, {
        requestId: req.requestId,
        actorUserId: userId,
        actorRole: 'patient',
        action: 'PATIENT_SELF_REGISTERED',
        resourceType: 'patient',
        resourceId: patientId,
        patientId,
        outcome: 'ALLOWED',
        statusCode: 201,
        ipAddress: req.ip || null
      });

      sendSuccess(
        req,
        res,
        {
          userId,
          patientId,
          mrn,
          email,
          fullName: body.fullName,
          role: 'patient'
        },
        201
      );
    } catch (err) {
      next(err);
    }
  });

  router.post('/refresh', async (req, res, next) => {
    try {
      const { refreshToken } = refreshSchema.parse(req.body);
      const tokenHash = sha256Hex(refreshToken);

      const tokenRes = await db.query<{
        id: string;
        user_id: string;
        family_id: string;
        expires_at: string;
        revoked_at: string | null;
      }>('SELECT id, user_id, family_id, expires_at, revoked_at FROM refresh_tokens WHERE token_hash = $1', [tokenHash]);

      const stored = tokenRes.rows[0];
      if (!stored) {
        throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'Refresh token is invalid');
      }

      // Reuse detection: revoke whole family if an already-revoked token is replayed
      if (stored.revoked_at) {
        await db.query('UPDATE refresh_tokens SET revoked_at = NOW() WHERE family_id = $1 AND revoked_at IS NULL', [
          stored.family_id
        ]);
        await recordAuditLog(db, {
          requestId: req.requestId,
          actorUserId: stored.user_id,
          actorRole: 'unknown',
          action: 'REFRESH_TOKEN_REUSE_DETECTED',
          resourceType: 'session',
          resourceId: stored.family_id,
          patientId: null,
          outcome: 'DENIED',
          statusCode: 401,
          reason: 'Revoked refresh token replay detected; revoked token family',
          ipAddress: req.ip || null
        });
        throw new AppError(401, 'REFRESH_TOKEN_REUSED', 'Session revoked due to token replay detection');
      }

      if (new Date(stored.expires_at).getTime() <= Date.now()) {
        throw new AppError(401, 'REFRESH_TOKEN_EXPIRED', 'Refresh token has expired');
      }

      const actor = await fetchActorByEmailOrId(db, 'id', stored.user_id);
      if (!actor || !actor.is_active) {
        throw new AppError(401, 'ACCOUNT_DISABLED', 'User account is inactive');
      }

      const newRawRefresh = generateOpaqueToken();
      const newRefreshId = randomUUID();
      const newExpiresAt = new Date(Date.now() + config.jwtRefreshTtlSeconds * 1000).toISOString();

      await db.withTransaction(async (tx) => {
        await tx.query('UPDATE refresh_tokens SET revoked_at = NOW(), replaced_by_id = $1 WHERE id = $2', [
          newRefreshId,
          stored.id
        ]);
        await tx.query(
          `INSERT INTO refresh_tokens (id, user_id, token_hash, family_id, expires_at)
           VALUES ($1, $2, $3, $4, $5)`,
          [newRefreshId, actor.id, sha256Hex(newRawRefresh), stored.family_id, newExpiresAt]
        );
      });

      const accessToken = signAccessToken(actor, config);
      sendSuccess(req, res, {
        accessToken,
        refreshToken: newRawRefresh,
        expiresInSeconds: config.jwtAccessTtlSeconds
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/logout', authenticate, async (req, res, next) => {
    try {
      const refreshToken = typeof req.body?.refreshToken === 'string' ? req.body.refreshToken : null;
      if (refreshToken) {
        await db.query('UPDATE refresh_tokens SET revoked_at = NOW() WHERE token_hash = $1 AND user_id = $2', [
          sha256Hex(refreshToken),
          req.actor!.userId
        ]);
      } else {
        await db.query('UPDATE refresh_tokens SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL', [
          req.actor!.userId
        ]);
      }

      await recordAuditLog(db, {
        requestId: req.requestId,
        actorUserId: req.actor!.userId,
        actorRole: req.actor!.role,
        action: 'AUTH_LOGOUT',
        resourceType: 'session',
        resourceId: null,
        patientId: req.actor!.patientId,
        outcome: 'ALLOWED',
        statusCode: 200,
        ipAddress: req.ip || null
      });

      sendSuccess(req, res, { revoked: true });
    } catch (err) {
      next(err);
    }
  });

  router.get('/me', authenticate, async (req, res) => {
    sendSuccess(req, res, req.actor);
  });

  router.get('/demo-accounts', async (req, res) => {
    if (config.nodeEnv === 'production') {
      sendSuccess(req, res, []);
      return;
    }
    const users = await db.query(
      `SELECT u.email, u.full_name, u.role, pat.mrn, prov.specialty
       FROM users u
       LEFT JOIN patients pat ON pat.user_id = u.id
       LEFT JOIN providers prov ON prov.user_id = u.id
       ORDER BY u.role, u.email`
    );
    sendSuccess(req, res, users.rows);
  });

  return router;
}
