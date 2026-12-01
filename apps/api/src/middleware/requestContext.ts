import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { logger } from '../utils/logger.js';

export interface AuthenticatedActor {
  userId: string;
  email: string;
  fullName: string;
  role: 'patient' | 'receptionist' | 'doctor' | 'nurse' | 'lab_tech' | 'billing_officer' | 'admin';
  patientId: string | null;
  providerId: string | null;
  departmentId: string | null;
}

declare global {
  namespace Express {
    interface Request {
      requestId: string;
      actor?: AuthenticatedActor;
    }
  }
}

export function requestContextMiddleware(req: Request, res: Response, next: NextFunction): void {
  const incomingId = req.header('x-request-id');
  const requestId = incomingId && /^[a-zA-Z0-9_-]{4,64}$/.test(incomingId) ? incomingId : randomUUID();
  req.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);

  const startedAt = Date.now();
  logger.incrementMetric('http_requests_total');

  res.on('finish', () => {
    const durationMs = Date.now() - startedAt;
    if (res.statusCode >= 500) {
      logger.incrementMetric('http_errors_total');
    }
    logger.info('HTTP request completed', {
      requestId,
      method: req.method,
      path: req.originalUrl,
      statusCode: res.statusCode,
      durationMs,
      actorRole: req.actor?.role || 'anonymous'
    });
  });

  next();
}
