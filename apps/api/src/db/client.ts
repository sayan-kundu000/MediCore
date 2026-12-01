import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { Pool, type PoolClient } from 'pg';
import type { AppConfig } from '../config/env.js';
import { AppError } from '../utils/http.js';

export interface QueryResult<T = Record<string, unknown>> {
  rows: T[];
  rowCount: number;
}

export interface Queryable {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<QueryResult<T>>;
}

export class DbClient implements Queryable {
  private pgPool: Pool | null = null;
  private pglite: PGlite | null = null;
  private pgliteMutex: Promise<void> = Promise.resolve();
  private simulatedOutage = false;
  private readonly mode: 'pglite' | 'postgres';

  constructor(private readonly config: AppConfig, inMemoryForTest = false) {
    this.mode = config.dbMode;
    if (this.mode === 'postgres') {
      this.pgPool = new Pool({
        connectionString: config.databaseUrl,
        max: 20,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 5000
      });
    } else {
      if (inMemoryForTest || config.pgliteDataDir === 'memory://') {
        this.pglite = new PGlite();
      } else {
        fs.mkdirSync(path.resolve(config.pgliteDataDir), { recursive: true });
        this.pglite = new PGlite(path.resolve(config.pgliteDataDir));
      }
    }
  }

  getMode(): 'pglite' | 'postgres' {
    return this.mode;
  }

  setSimulatedOutage(outage: boolean): void {
    this.simulatedOutage = outage;
  }

  isOutageSimulated(): boolean {
    return this.simulatedOutage;
  }

  private assertAvailable(): void {
    if (this.simulatedOutage) {
      throw new AppError(503, 'DATABASE_UNAVAILABLE', 'Clinical database is temporarily unavailable');
    }
  }

  async waitReady(): Promise<void> {
    if (this.pglite) {
      await this.pglite.waitReady;
    } else if (this.pgPool) {
      await this.pgPool.query('SELECT 1');
    }
  }

  async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<QueryResult<T>> {
    this.assertAvailable();
    if (this.pgPool) {
      const res = await this.pgPool.query(sql, params);
      return { rows: res.rows as T[], rowCount: res.rowCount ?? res.rows.length };
    }
    if (!this.pglite) {
      throw new AppError(503, 'DATABASE_NOT_INITIALIZED', 'Database client is not initialized');
    }
    const res = await this.pglite.query<T>(sql, params);
    return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
  }

  async exec(sql: string): Promise<void> {
    this.assertAvailable();
    if (this.pgPool) {
      await this.pgPool.query(sql);
      return;
    }
    if (!this.pglite) {
      throw new AppError(503, 'DATABASE_NOT_INITIALIZED', 'Database client is not initialized');
    }
    await this.pglite.exec(sql);
  }

  async withTransaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T> {
    this.assertAvailable();
    if (this.pgPool) {
      const client: PoolClient = await this.pgPool.connect();
      try {
        await client.query('BEGIN');
        const tx: Queryable = {
          query: async <R = Record<string, unknown>>(sql: string, params: unknown[] = []) => {
            this.assertAvailable();
            const res = await client.query(sql, params);
            return { rows: res.rows as R[], rowCount: res.rowCount ?? res.rows.length };
          }
        };
        const result = await fn(tx);
        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    }

    // Serialize PGlite transactions safely so concurrent booking tests isolate deterministically
    const prev = this.pgliteMutex;
    let release!: () => void;
    this.pgliteMutex = new Promise<void>((resolve) => {
      release = resolve;
    });
    await prev;

    try {
      this.assertAvailable();
      if (!this.pglite) {
        throw new AppError(503, 'DATABASE_NOT_INITIALIZED', 'Database client is not initialized');
      }
      return await this.pglite.transaction(async (pgTx) => {
        const tx: Queryable = {
          query: async <R = Record<string, unknown>>(sql: string, params: unknown[] = []) => {
            this.assertAvailable();
            const res = await pgTx.query<R>(sql, params);
            return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
          }
        };
        return await fn(tx);
      });
    } finally {
      release();
    }
  }

  async ping(): Promise<boolean> {
    if (this.simulatedOutage) return false;
    try {
      await this.query('SELECT 1 AS ok');
      return true;
    } catch {
      return false;
    }
  }

  async close(): Promise<void> {
    if (this.pgPool) {
      await this.pgPool.end();
      this.pgPool = null;
    }
    if (this.pglite) {
      await this.pglite.close();
      this.pglite = null;
    }
  }
}
