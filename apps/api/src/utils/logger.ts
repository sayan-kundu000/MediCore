import { randomUUID } from 'node:crypto';

const REDACTED_KEYS = new Set([
  'password',
  'password_hash',
  'passwordHash',
  'token',
  'refreshToken',
  'accessToken',
  'authorization',
  'clinical_notes',
  'clinicalNotes',
  'diagnoses',
  'allergies',
  'secret'
]);

export function redactSensitive(value: unknown, depth = 0): unknown {
  if (depth > 5 || value === null || value === undefined) return value;
  if (Array.isArray(value)) {
    return value.map((item) => redactSensitive(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (REDACTED_KEYS.has(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactSensitive(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

export type LogLevel = 'info' | 'warn' | 'error' | 'debug';

class StructuredLogger {
  private metricsCounters: Record<string, number> = {
    http_requests_total: 0,
    http_errors_total: 0,
    auth_denied_total: 0,
    appointment_conflicts_total: 0,
    fhir_sync_total: 0,
    notifications_sent_total: 0,
    jobs_retried_total: 0
  };

  incrementMetric(name: string, by = 1): void {
    this.metricsCounters[name] = (this.metricsCounters[name] || 0) + by;
  }

  getMetrics(): Record<string, number> {
    return { ...this.metricsCounters };
  }

  log(level: LogLevel, message: string, context: Record<string, unknown> = {}): void {
    if (process.env.NODE_ENV === 'test' && level === 'debug') return;
    const entry = {
      timestamp: new Date().toISOString(),
      level,
      service: 'medicore-api',
      traceId: (context.requestId as string) || randomUUID(),
      message,
      ...(redactSensitive(context) as Record<string, unknown>)
    };
    if (process.env.LOG_SILENT === 'true') return;
    const line = JSON.stringify(entry);
    if (level === 'error') {
      console.error(line);
    } else if (level === 'warn') {
      console.warn(line);
    } else {
      console.log(line);
    }
  }

  info(message: string, context?: Record<string, unknown>): void {
    this.log('info', message, context);
  }

  warn(message: string, context?: Record<string, unknown>): void {
    this.log('warn', message, context);
  }

  error(message: string, context?: Record<string, unknown>): void {
    this.log('error', message, context);
  }
}

export const logger = new StructuredLogger();
