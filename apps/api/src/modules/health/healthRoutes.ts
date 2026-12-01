import { Router } from 'express';
import type { AppConfig } from '../../config/env.js';
import type { DbClient } from '../../db/client.js';
import { requireRoles } from '../../middleware/auth.js';
import { sendError, sendSuccess } from '../../utils/http.js';
import { logger } from '../../utils/logger.js';
import type { JobQueueManager } from '../jobs/jobQueue.js';

export function createHealthRoutes(db: DbClient, config: AppConfig): Router {
  const router = Router();

  router.get('/health', (req, res) => {
    sendSuccess(req, res, {
      status: 'ok',
      service: 'medicore-api',
      uptimeSeconds: Math.floor(process.uptime()),
      dbMode: db.getMode()
    });
  });

  router.get('/ready', async (req, res) => {
    const dbReady = await db.ping();
    let analyticsReady = false;
    try {
      const resp = await fetch(`${config.analyticsBaseUrl}/health`, {
        signal: AbortSignal.timeout(1500)
      });
      analyticsReady = resp.ok;
    } catch {
      analyticsReady = false;
    }

    if (!dbReady) {
      sendError(req, res, 503, 'NOT_READY', 'Database dependency check failed', {
        database: false,
        analyticsService: analyticsReady
      });
      return;
    }

    sendSuccess(req, res, {
      ready: true,
      database: true,
      analyticsService: analyticsReady,
      fhirMode: config.fhirMode
    });
  });

  router.get('/metrics', (_req, res) => {
    const metrics = logger.getMetrics();
    const lines = Object.entries(metrics).map(([k, v]) => `medicore_${k} ${v}`);
    res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
    res.send(`${lines.join('\n')}\n`);
  });

  return router;
}

export function createIncidentAdminRoutes(db: DbClient, config: AppConfig, jobQueue: JobQueueManager): Router {
  const router = Router();

  router.post('/db-outage', requireRoles(db, 'admin'), (req, res) => {
    if (config.nodeEnv === 'production') {
      sendError(req, res, 403, 'DISABLED_IN_PRODUCTION', 'Incident toggles are disabled in production');
      return;
    }
    const enabled = Boolean(req.body?.enabled);
    db.setSimulatedOutage(enabled);
    sendSuccess(req, res, { simulatedDbOutage: enabled });
  });

  router.post('/fail-next-job', requireRoles(db, 'admin'), (req, res) => {
    if (config.nodeEnv === 'production') {
      sendError(req, res, 403, 'DISABLED_IN_PRODUCTION', 'Incident toggles are disabled in production');
      return;
    }
    jobQueue.setSimulateFailureOnce(true);
    sendSuccess(req, res, { failNextJobArmed: true });
  });

  return router;
}
