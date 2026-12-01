import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../config/env.js';
import { DbClient } from './client.js';
import { logger } from '../utils/logger.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const localMigrations = path.resolve(__dirname, 'migrations');
const MIGRATIONS_DIR = fs.existsSync(localMigrations)
  ? localMigrations
  : path.resolve(__dirname, '../../src/db/migrations');

export async function runMigrations(db: DbClient): Promise<string[]> {
  await db.waitReady();
  await db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const appliedRes = await db.query<{ version: string }>('SELECT version FROM schema_migrations');
  const applied = new Set(appliedRes.rows.map((r) => r.version));
  const newlyApplied: string[] = [];

  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
    await db.exec(sql);
    await db.query('INSERT INTO schema_migrations (version) VALUES ($1) ON CONFLICT DO NOTHING', [file]);
    newlyApplied.push(file);
    logger.info('Applied database migration', { version: file });
  }

  return newlyApplied;
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/')}` || process.argv[1]?.endsWith('migrate.ts')) {
  const config = loadConfig();
  const db = new DbClient(config);
  runMigrations(db)
    .then(async (applied) => {
      console.log(`Migrations complete. Newly applied: ${applied.length ? applied.join(', ') : 'none'}`);
      await db.close();
      process.exit(0);
    })
    .catch(async (err) => {
      console.error('Migration failed:', err);
      await db.close();
      process.exit(1);
    });
}
