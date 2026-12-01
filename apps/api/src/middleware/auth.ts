import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import type { AppConfig } from '../config/env.js';
import type { DbClient } from '../db/client.js';
import type { AuthenticatedActor } from './requestContext.js';
import { AppError } from '../utils/http.js';
import { logger } from '../utils/logger.js';
import { recordAuditLog } from '../modules/audit/auditService.js';

export interface JwtClaims {
  sub: string;
  email: string;
  fullName: string;
  role: AuthenticatedActor['role'];
  patientId: string | null;
  providerId: string | null;
  departmentId: string | null;
  tokenType: 'access';
}

export function createAuthMiddleware(config: AppConfig, db: DbClient) {
  return async function authenticate(req: Request, _res: Response, next: NextFunction): Promise<void> {
    try {
      const authHeader = req.header('authorization');
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        throw new AppError(401, 'UNAUTHORIZED', 'Authentication token is required');
      }
      const token = authHeader.slice('Bearer '.length).trim();
      const decoded = jwt.verify(token, config.jwtAccessSecret) as JwtClaims;
      if (!decoded || decoded.tokenType !== 'access' || !decoded.sub) {
        throw new AppError(401, 'INVALID_TOKEN', 'Access token is invalid');
      }

      if (!(db.isOutageSimulated() && req.originalUrl === '/api/v1/admin/incidents/db-outage' && decoded.role === 'admin')) {
        const userCheck = await db.query<{ is_active: boolean }>(
          'SELECT is_active FROM users WHERE id = $1',
          [decoded.sub]
        );
        if (!userCheck.rows[0]?.is_active) {
          throw new AppError(401, 'ACCOUNT_DISABLED', 'User account is inactive or missing');
        }
      }

      req.actor = {
        userId: decoded.sub,
        email: decoded.email,
        fullName: decoded.fullName,
        role: decoded.role,
        patientId: decoded.patientId ?? null,
        providerId: decoded.providerId ?? null,
        departmentId: decoded.departmentId ?? null
      };
      next();
    } catch (err) {
      if (err instanceof AppError) {
        next(err);
        return;
      }
      next(new AppError(401, 'INVALID_OR_EXPIRED_TOKEN', 'Access token is invalid or expired'));
    }
  };
}

export function requireRoles(db: DbClient, ...allowedRoles: Array<AuthenticatedActor['role']>) {
  return async function roleGuard(req: Request, _res: Response, next: NextFunction): Promise<void> {
    const actor = req.actor;
    if (!actor) {
      next(new AppError(401, 'UNAUTHORIZED', 'Authentication is required'));
      return;
    }
    if (!allowedRoles.includes(actor.role)) {
      logger.incrementMetric('auth_denied_total');
      await recordAuditLog(db, {
        requestId: req.requestId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        action: 'RBAC_DENIED',
        resourceType: req.baseUrl || req.path,
        resourceId: typeof req.params.id === 'string' ? req.params.id : null,
        patientId: null,
        outcome: 'DENIED',
        statusCode: 403,
        reason: `Role ${actor.role} is not permitted for this operation`,
        ipAddress: req.ip || null
      });
      next(new AppError(403, 'FORBIDDEN', 'You do not have permission to perform this action'));
      return;
    }
    next();
  };
}
