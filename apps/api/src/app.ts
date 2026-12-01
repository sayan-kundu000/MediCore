import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import yaml from 'js-yaml';
import swaggerUi from 'swagger-ui-express';
import type { AppConfig } from './config/env.js';
import type { DbClient } from './db/client.js';
import { createAuthMiddleware } from './middleware/auth.js';
import { errorHandler } from './middleware/errorHandler.js';
import { requestContextMiddleware } from './middleware/requestContext.js';
import { createAnalyticsProxyRoutes } from './modules/analytics/analyticsProxyRoutes.js';
import { createAppointmentRoutes } from './modules/appointments/appointmentRoutes.js';
import { createAuditRoutes } from './modules/audit/auditRoutes.js';
import { createAuthRoutes } from './modules/auth/authRoutes.js';
import { createBillingRoutes } from './modules/billing/billingRoutes.js';
import { createConsentRoutes } from './modules/consent/consentRoutes.js';
import { createEncounterRoutes } from './modules/encounters/encounterRoutes.js';
import { createFhirRoutes } from './modules/fhir/fhirRoutes.js';
import { createHealthRoutes, createIncidentAdminRoutes } from './modules/health/healthRoutes.js';
import { JobQueueManager } from './modules/jobs/jobQueue.js';
import { createLabRoutes } from './modules/labs/labRoutes.js';
import { createNotificationRoutes, registerNotificationJobHandler } from './modules/notifications/notificationRoutes.js';
import { createPatientRoutes } from './modules/patients/patientRoutes.js';
import { createStaffRoutes } from './modules/staff/staffRoutes.js';
import { sendError } from './utils/http.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export interface AppRuntime {
  app: Express;
  jobQueue: JobQueueManager;
}

export function createApp(config: AppConfig, db: DbClient): AppRuntime {
  const app = express();
  const jobQueue = new JobQueueManager(db, config);
  registerNotificationJobHandler(db, jobQueue, config);

  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(
    cors({
      origin: config.corsOrigin.split(',').map((s) => s.trim()),
      credentials: true
    })
  );
  app.use(express.json({ limit: '1mb' }));
  app.use(requestContextMiddleware);

  // OpenAPI / Swagger UI
  const openApiPath = path.resolve(__dirname, '../../../docs/api/openapi.yaml');
  if (fs.existsSync(openApiPath)) {
    const spec = yaml.load(fs.readFileSync(openApiPath, 'utf8')) as Record<string, unknown>;
    app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(spec));
  }

  const authenticate = createAuthMiddleware(config, db);

  // Public health, auth, and FHIR R4 CapabilityStatement metadata
  app.use(createHealthRoutes(db, config));
  app.use('/api/v1/auth', createAuthRoutes(config, db));
  app.get('/fhir/R4/metadata', (_req, res) => {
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

  // Protected Clinical & Hospital Operations APIs (v1)
  app.use('/api/v1/patients', authenticate, createPatientRoutes(db));
  app.use('/api/v1/staff', authenticate, createStaffRoutes(db));
  app.use('/api/v1/appointments', authenticate, createAppointmentRoutes(db, jobQueue));
  app.use('/api/v1/encounters', authenticate, createEncounterRoutes(db));
  app.use('/api/v1/labs', authenticate, createLabRoutes(db));
  app.use('/api/v1/billing', authenticate, createBillingRoutes(db));
  app.use('/api/v1/consent', authenticate, createConsentRoutes(db));
  app.use('/api/v1/audit-logs', authenticate, createAuditRoutes(db));
  app.use('/api/v1/fhir', authenticate, createFhirRoutes(db, config));
  app.use('/api/v1/notifications', authenticate, createNotificationRoutes(db, jobQueue));
  app.use('/api/v1/analytics', authenticate, createAnalyticsProxyRoutes(db, config));
  app.use('/api/v1/admin/incidents', authenticate, createIncidentAdminRoutes(db, config, jobQueue));

  app.use((req, res) => {
    sendError(req, res, 404, 'ROUTE_NOT_FOUND', `No endpoint matches ${req.method} ${req.originalUrl}`);
  });

  app.use(errorHandler);

  return { app, jobQueue };
}
