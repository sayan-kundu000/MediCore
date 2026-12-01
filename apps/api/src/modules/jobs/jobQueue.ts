import { randomUUID } from 'node:crypto';
import type { AppConfig } from '../../config/env.js';
import type { DbClient } from '../../db/client.js';
import { logger } from '../../utils/logger.js';

export type JobType = 'SEND_NOTIFICATION' | 'FHIR_SYNC_RESOURCE' | 'WAITLIST_PROMOTE';

export interface BackgroundJobRecord {
  id: string;
  job_type: JobType;
  idempotency_key: string;
  payload: Record<string, unknown>;
  status: 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED' | 'DEAD_LETTER';
  attempts: number;
  max_attempts: number;
  last_error: string | null;
  run_after: string;
}

export type JobHandler = (payload: Record<string, unknown>) => Promise<void>;

export class JobQueueManager {
  private handlers = new Map<JobType, JobHandler>();
  private timer: NodeJS.Timeout | null = null;
  private isProcessing = false;
  private simulateFailureOnce = false;

  constructor(private readonly db: DbClient, private readonly config: AppConfig) {}

  registerHandler(jobType: JobType, handler: JobHandler): void {
    this.handlers.set(jobType, handler);
  }

  setSimulateFailureOnce(flag: boolean): void {
    this.simulateFailureOnce = flag;
  }

  async enqueue(jobType: JobType, idempotencyKey: string, payload: Record<string, unknown>, maxAttempts = 3): Promise<string> {
    const existing = await this.db.query<{ id: string }>(
      'SELECT id FROM background_jobs WHERE idempotency_key = $1',
      [idempotencyKey]
    );
    if (existing.rows[0]) {
      return existing.rows[0].id;
    }

    const id = randomUUID();
    await this.db.query(
      `INSERT INTO background_jobs (id, job_type, idempotency_key, payload, status, attempts, max_attempts)
       VALUES ($1, $2, $3, $4::jsonb, 'PENDING', 0, $5)
       ON CONFLICT (idempotency_key) DO NOTHING`,
      [id, jobType, idempotencyKey, JSON.stringify(payload), maxAttempts]
    );

    logger.info('Enqueued idempotent background job', { jobId: id, jobType, idempotencyKey });
    return id;
  }

  async processPendingOnce(): Promise<number> {
    if (this.isProcessing || this.db.isOutageSimulated()) return 0;
    this.isProcessing = true;
    let processed = 0;

    try {
      const pending = await this.db.query<BackgroundJobRecord>(
        `SELECT id, job_type, idempotency_key, payload, status, attempts, max_attempts, last_error, run_after
         FROM background_jobs
         WHERE status IN ('PENDING', 'FAILED')
           AND run_after <= NOW()
         ORDER BY created_at ASC
         LIMIT 20`
      );

      for (const job of pending.rows) {
        const handler = this.handlers.get(job.job_type);
        if (!handler) continue;

        await this.db.query(
          `UPDATE background_jobs SET status = 'PROCESSING', attempts = attempts + 1, updated_at = NOW() WHERE id = $1`,
          [job.id]
        );

        try {
          if (this.simulateFailureOnce) {
            this.simulateFailureOnce = false;
            throw new Error('SIMULATED_SANDBOX_DELIVERY_TIMEOUT');
          }
          await handler(job.payload);
          await this.db.query(`UPDATE background_jobs SET status = 'COMPLETED', updated_at = NOW() WHERE id = $1`, [
            job.id
          ]);
          processed++;
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          const nextAttempts = job.attempts + 1;
          const isDead = nextAttempts >= job.max_attempts;
          const backoffSeconds = Math.pow(2, nextAttempts) * 2;
          logger.incrementMetric('jobs_retried_total');
          await this.db.query(
            `UPDATE background_jobs
             SET status = $1,
                 last_error = $2,
                 run_after = NOW() + ($3 * INTERVAL '1 second'),
                 updated_at = NOW()
             WHERE id = $4`,
            [isDead ? 'DEAD_LETTER' : 'FAILED', message, backoffSeconds, job.id]
          );
          logger.warn('Background job execution failed', {
            jobId: job.id,
            jobType: job.job_type,
            attempt: nextAttempts,
            deadLetter: isDead,
            error: message
          });
        }
      }
    } finally {
      this.isProcessing = false;
    }

    return processed;
  }

  async retryDeadLetterJob(jobId: string): Promise<void> {
    await this.db.query(
      `UPDATE background_jobs
       SET status = 'PENDING', attempts = 0, run_after = NOW(), last_error = NULL, updated_at = NOW()
       WHERE id = $1`,
      [jobId]
    );
  }

  startWorker(intervalMs = 1500): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.processPendingOnce();
    }, intervalMs);
    this.timer.unref();
  }

  stopWorker(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
