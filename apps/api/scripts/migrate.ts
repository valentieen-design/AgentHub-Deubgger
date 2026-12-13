import { readdir, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { Pool } from 'pg';

async function main(): Promise<void> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL is required to run migrations');

  const candidates = [
    resolve(process.cwd(), 'database/migrations'),
    resolve(process.cwd(), '../../database/migrations'),
  ];
  const migrationsDir = candidates.find((candidate) => existsSync(candidate));
  if (!migrationsDir) throw new Error('Could not locate database/migrations');

  if (process.env.NODE_ENV === 'production' && process.env.DATABASE_SSL !== 'true') {
    throw new Error('PRODUCTION_DATABASE_TLS_REQUIRED');
  }
  const pool = new Pool({
    connectionString,
    max: 1,
    application_name: 'agenthub-migrator',
    ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: true } : undefined,
  });
  const client = await pool.connect();
  let lockAcquired = false;
  try {
    await client.query('SELECT pg_advisory_lock($1)', [741_920_611]);
    lockAcquired = true;
    await client.query([
      'CREATE TABLE IF NOT EXISTS schema_migrations (',
      '  version text PRIMARY KEY,',
      '  checksum text NOT NULL,',
      '  applied_at timestamptz NOT NULL DEFAULT now()',
      ')',
    ].join('\n'));

    const files = (await readdir(migrationsDir))
      .filter((file) => /^\d+_[a-z0-9_]+\.sql$/.test(file))
      .sort();

    for (const file of files) {
      const sql = await readFile(resolve(migrationsDir, file), 'utf8');
      const checksum = createHash('sha256').update(sql).digest('hex');
      const existing = await client.query<{ checksum: string }>(
        'SELECT checksum FROM schema_migrations WHERE version = $1',
        [file],
      );
      if (existing.rowCount) {
        if (existing.rows[0].checksum !== checksum) {
          throw new Error('Applied migration ' + file + ' has changed. Add a new migration instead.');
        }
        process.stdout.write('skip ' + file + ' (already applied)\n');
        continue;
      }

      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query(
          'INSERT INTO schema_migrations(version, checksum) VALUES ($1, $2)',
          [file, checksum],
        );
        await client.query('COMMIT');
        process.stdout.write('applied ' + file + '\n');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    }
  } finally {
    if (lockAcquired) {
      try {
        await client.query('SELECT pg_advisory_unlock($1)', [741_920_611]);
      } catch {
        // Preserve the original migration error if the connection is already broken.
      }
    }
    client.release();
    await pool.end();
  }
}

void main().catch((error: unknown) => {
  process.stderr.write('Migration failed: ' + (error instanceof Error ? error.message : String(error)) + '\n');
  process.exitCode = 1;
});
