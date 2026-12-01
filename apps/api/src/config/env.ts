import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootEnvPath = path.resolve(__dirname, '../../../../.env');
dotenv.config({ path: rootEnvPath });
dotenv.config();

export interface AppConfig {
  nodeEnv: string;
  port: number;
  dbMode: 'pglite' | 'postgres';
  pgliteDataDir: string;
  databaseUrl: string;
  redisEnabled: boolean;
  redisUrl: string;
  jwtAccessSecret: string;
  jwtRefreshSecret: string;
  jwtAccessTtlSeconds: number;
  jwtRefreshTtlSeconds: number;
  serviceSharedSecret: string;
  analyticsBaseUrl: string;
  analyticsTimeoutMs: number;
  fhirMode: 'local' | 'external';
  fhirExternalBaseUrl: string;
  fhirTimeoutMs: number;
  notificationMode: 'sandbox';
  notificationSimulateDelayMs: number;
  corsOrigin: string;
  auditRetentionDays: number;
}

export function loadConfig(): AppConfig {
  const dbModeEnv = (process.env.DB_MODE || 'pglite').toLowerCase();
  const dbMode = dbModeEnv === 'postgres' ? 'postgres' : 'pglite';
  const fhirMode = (process.env.FHIR_MODE || 'local').toLowerCase() === 'external' ? 'external' : 'local';

  const repoRoot = path.resolve(__dirname, '../../../../');
  const rawDataDir = process.env.PGLITE_DATA_DIR || './data/pglite';
  const resolvedPgliteDir = rawDataDir === 'memory://' ? 'memory://' : path.resolve(repoRoot, rawDataDir);

  return {
    nodeEnv: process.env.NODE_ENV || 'development',
    port: Number(process.env.API_PORT || 4000),
    dbMode,
    pgliteDataDir: resolvedPgliteDir,
    databaseUrl:
      process.env.DATABASE_URL || 'postgresql://medicore_app:change_me_local_pg_password@localhost:5432/medicore',
    redisEnabled: process.env.REDIS_ENABLED === 'true',
    redisUrl: process.env.REDIS_URL || 'redis://localhost:6379',
    jwtAccessSecret: process.env.JWT_ACCESS_SECRET || 'dev_only_access_secret_replace_in_production_64_chars',
    jwtRefreshSecret: process.env.JWT_REFRESH_SECRET || 'dev_only_refresh_secret_replace_in_production_64_chars',
    jwtAccessTtlSeconds: Number(process.env.JWT_ACCESS_TTL_SECONDS || 900),
    jwtRefreshTtlSeconds: Number(process.env.JWT_REFRESH_TTL_SECONDS || 604800),
    serviceSharedSecret: process.env.SERVICE_SHARED_SECRET || 'dev_only_service_secret_replace_in_production',
    analyticsBaseUrl: process.env.ANALYTICS_BASE_URL || 'http://localhost:8000',
    analyticsTimeoutMs: Number(process.env.ANALYTICS_TIMEOUT_MS || 5000),
    fhirMode,
    fhirExternalBaseUrl: process.env.FHIR_EXTERNAL_BASE_URL || 'https://hapi.fhir.org/baseR4',
    fhirTimeoutMs: Number(process.env.FHIR_TIMEOUT_MS || 4000),
    notificationMode: 'sandbox',
    notificationSimulateDelayMs: Number(process.env.NOTIFICATION_SIMULATE_DELAY_MS || 0),
    corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:3000',
    auditRetentionDays: Number(process.env.AUDIT_RETENTION_DAYS || 2555)
  };
}
