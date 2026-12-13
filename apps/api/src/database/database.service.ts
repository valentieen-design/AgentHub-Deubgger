import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Pool } from 'pg';

@Injectable()
export class DatabaseService implements OnModuleDestroy {
  private readonly pool: Pool | null;

  constructor() {
    const connectionString = process.env.DATABASE_URL;
    this.pool = connectionString
      ? new Pool({
          connectionString,
          max: Number(process.env.DATABASE_POOL_MAX ?? 10),
          connectionTimeoutMillis: 3_000,
          idleTimeoutMillis: 30_000,
          query_timeout: 3_000,
          application_name: 'agenthub-api',
        })
      : null;
  }

  isConfigured(): boolean {
    return this.pool !== null;
  }

  async check(): Promise<{ status: 'up' | 'down' | 'not_configured'; latencyMs?: number }> {
    if (!this.pool) return { status: 'not_configured' };
    const startedAt = Date.now();
    try {
      await this.pool.query('SELECT 1');
      return { status: 'up', latencyMs: Date.now() - startedAt };
    } catch {
      return { status: 'down', latencyMs: Date.now() - startedAt };
    }
  }

  async query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    values: unknown[] = [],
  ): Promise<T[]> {
    if (!this.pool) throw new Error('DATABASE_NOT_CONFIGURED');
    const result = await this.pool.query<T>(sql, values);
    return result.rows;
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool?.end();
  }
}
