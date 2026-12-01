import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { AppError, sendError } from '../utils/http.js';
import { logger } from '../utils/logger.js';

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof AppError) {
    sendError(req, res, err.statusCode, err.code, err.message, err.details);
    return;
  }

  if (err instanceof ZodError) {
    sendError(
      req,
      res,
      400,
      'VALIDATION_ERROR',
      'Request validation failed',
      err.issues.map((i) => ({ path: i.path.join('.'), message: i.message }))
    );
    return;
  }

  const pgErr = err as { code?: string; message?: string };
  if (pgErr?.code === '23P01') {
    logger.incrementMetric('appointment_conflicts_total');
    sendError(req, res, 409, 'APPOINTMENT_TIME_CONFLICT', 'Requested provider time slot overlaps an existing appointment');
    return;
  }
  if (pgErr?.code === '23505') {
    sendError(req, res, 409, 'DUPLICATE_RESOURCE', 'A conflicting record with the same unique key already exists');
    return;
  }
  if (pgErr?.code === '23514' || pgErr?.code === '23503') {
    sendError(req, res, 400, 'DATA_INTEGRITY_ERROR', 'Request violates clinical relational integrity constraints');
    return;
  }

  logger.error('Unhandled API error', {
    requestId: req.requestId,
    errorName: err instanceof Error ? err.name : 'UnknownError',
    errorMessage: err instanceof Error ? err.message : String(err)
  });

  // Never leak stack traces or internal DB details to API callers
  sendError(req, res, 500, 'INTERNAL_SERVER_ERROR', 'An unexpected server error occurred');
}
