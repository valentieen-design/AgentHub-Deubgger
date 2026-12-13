import { ForbiddenException, Injectable, OnModuleDestroy, UnauthorizedException } from '@nestjs/common';
import { Pool, PoolClient } from 'pg';
import { AuthenticatedPrincipal } from '../auth/auth.types';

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
          ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: true } : undefined,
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

  async withTenant<T>(
    principal: AuthenticatedPrincipal,
    work: (client: PoolClient, membership: { userId: string; role: string }) => Promise<T>,
  ): Promise<T> {
    if (!this.pool) throw new Error('DATABASE_NOT_CONFIGURED');
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [principal.tenantId]);
      const identity = await client.query<{ id: string }>(
        'SELECT id FROM users WHERE external_subject = $1 LIMIT 1',
        [principal.subject],
      );
      if (!identity.rows[0]) throw new UnauthorizedException('USER_NOT_PROVISIONED');
      const membership = await client.query<{ role: string }>(
        'SELECT role FROM memberships WHERE tenant_id = $1 AND user_id = $2 LIMIT 1',
        [principal.tenantId, identity.rows[0].id],
      );
      if (!membership.rows[0]) throw new ForbiddenException('TENANT_MEMBERSHIP_REQUIRED');
      const result = await work(client, { userId: identity.rows[0].id, role: membership.rows[0].role });
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool?.end();
  }
}
