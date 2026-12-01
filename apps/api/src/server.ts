import { loadConfig } from './config/env.js';
import { DbClient } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import { seedSyntheticData } from './db/seed.js';
import { createApp } from './app.js';
import { logger } from './utils/logger.js';

async function main(): Promise<void> {
  const config = loadConfig();
  const db = new DbClient(config);

  await runMigrations(db);
  await seedSyntheticData(db);

  const { app, jobQueue } = createApp(config, db);
  jobQueue.startWorker(2000);

  const server = app.listen(config.port, () => {
    logger.info('MediCore Express API listening', {
      port: config.port,
      dbMode: db.getMode(),
      fhirMode: config.fhirMode
    });
  });

  const shutdown = async (signal: string) => {
    logger.info('Graceful shutdown initiated', { signal });
    jobQueue.stopWorker();
    server.close(async () => {
      await db.close();
      logger.info('Graceful shutdown complete');
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 8000).unref();
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err) => {
  console.error('Fatal API startup error:', err);
  process.exit(1);
});
