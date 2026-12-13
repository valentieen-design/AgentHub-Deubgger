import {
  BadRequestException, Controller, ForbiddenException, Get, Query, Req, UseGuards
} from '@nestjs/common';
import { OidcAuthGuard } from '../auth/oidc-auth.guard';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { DatabaseService } from '../database/database.service';

@Controller()
@UseGuards(OidcAuthGuard)
export class GovernanceController {
  constructor(private readonly database: DatabaseService) {}

  @Get('governance/audit')
  async audit(@Req() request: AuthenticatedRequest, @Query('limit') rawLimit?: string) {
    const principal = this.principal(request);
    const limit = rawLimit === undefined ? 50 : Number(rawLimit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      throw new BadRequestException('AUDIT_LIMIT_MUST_BE_1_TO_100');
    }
    return this.database.withTenant(principal, async (client, membership) => {
      if (!['owner', 'admin', 'auditor'].includes(membership.role)) {
        throw new ForbiddenException('AUDIT_READ_FORBIDDEN');
      }
      const result = await client.query(
        `SELECT id, actor_id, action, resource_type, resource_id, decision, details, created_at
         FROM audit_events WHERE tenant_id = $1
         ORDER BY created_at DESC, id DESC LIMIT $2`,
        [principal.tenantId, limit],
      );
      return { events: result.rows };
    });
  }

  @Get('operations/summary')
  async summary(@Req() request: AuthenticatedRequest) {
    const principal = this.principal(request);
    return this.database.withTenant(principal, async (client) => {
      const [projects, runs, queue] = await Promise.all([
        client.query('SELECT COUNT(*)::int AS total FROM projects WHERE tenant_id = $1', [principal.tenantId]),
        client.query(`SELECT status, COUNT(*)::int AS count FROM diagnostic_runs
          WHERE tenant_id = $1 GROUP BY status ORDER BY status`, [principal.tenantId]),
        client.query(`SELECT status, COUNT(*)::int AS count, MIN(created_at) AS oldest_created_at
          FROM work_items WHERE tenant_id = $1 GROUP BY status ORDER BY status`, [principal.tenantId]),
      ]);
      return { projects: projects.rows[0]?.total ?? 0, runs: runs.rows, queue: queue.rows };
    });
  }


  @Get('operations/reconciliation')
  async reconciliation(@Req() request: AuthenticatedRequest) {
    const principal = this.principal(request);
    return this.database.withTenant(principal, async (client, membership) => {
      if (!['owner', 'admin', 'auditor', 'engineer', 'viewer'].includes(membership.role)) {
        throw new ForbiddenException('RECONCILIATION_READ_FORBIDDEN');
      }
      const result = await client.query(
        `SELECT d.execution_id, d.run_id, d.work_item_id, d.state,
                d.dispatch_attempts, d.reconciliation_attempts,
                d.last_remote_state, d.last_error_code, d.reconciliation_error_code,
                d.last_transition_at, d.last_reconciled_at, d.updated_at,
                w.status AS work_status, w.last_error_code AS work_error_code
         FROM sandbox_execution_dispatches d
         LEFT JOIN work_items w ON w.id = d.work_item_id AND w.tenant_id = d.tenant_id
         WHERE d.tenant_id = $1 AND d.state IN ('dispatching','unknown')
         ORDER BY d.last_transition_at ASC LIMIT 100`,
        [principal.tenantId],
      );
      const counts = await client.query(
        `SELECT state, COUNT(*)::int AS count
         FROM sandbox_execution_dispatches
         WHERE tenant_id = $1 GROUP BY state ORDER BY state`,
        [principal.tenantId],
      );
      return { unresolved: result.rows, counts: counts.rows };
    });
  }

  @Get('evidence')
  async evidence(@Req() request: AuthenticatedRequest, @Query('limit') rawLimit?: string) {
    const principal = this.principal(request);
    const limit = rawLimit === undefined ? 50 : Number(rawLimit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      throw new BadRequestException('EVIDENCE_LIMIT_MUST_BE_1_TO_100');
    }
    return this.database.withTenant(principal, async (client) => {
      const result = await client.query(
        `SELECT e.id, e.run_id, e.kind, e.sha256, e.metadata, e.created_at,
                p.id AS project_id, p.name AS project_name,
                dr.source_revision, dr.status AS run_status
         FROM evidence_objects e
         JOIN diagnostic_runs dr
           ON dr.tenant_id = e.tenant_id AND dr.id = e.run_id
         JOIN projects p
           ON p.tenant_id = dr.tenant_id AND p.id = dr.project_id
         WHERE e.tenant_id = $1
         ORDER BY e.created_at DESC, e.id DESC LIMIT $2`,
        [principal.tenantId, limit],
      );
      return { evidence: result.rows };
    });
  }

  @Get('operations/runs')
  async runs(@Req() request: AuthenticatedRequest, @Query('limit') rawLimit?: string) {
    const principal = this.principal(request);
    const limit = rawLimit === undefined ? 50 : Number(rawLimit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      throw new (await import('@nestjs/common')).BadRequestException('RUN_LIMIT_MUST_BE_1_TO_100');
    }
    return this.database.withTenant(principal, async (client) => {
      const result = await client.query(
        `SELECT dr.id, dr.project_id, p.name AS project_name, dr.source_revision,
                dr.status, dr.attempt, dr.created_at, dr.updated_at
         FROM diagnostic_runs dr JOIN projects p
           ON p.tenant_id = dr.tenant_id AND p.id = dr.project_id
         WHERE dr.tenant_id = $1 ORDER BY dr.created_at DESC, dr.id DESC LIMIT $2`,
        [principal.tenantId, limit],
      );
      return { runs: result.rows };
    });
  }

  private principal(request: AuthenticatedRequest) {
    if (!request.auth) throw new ForbiddenException('AUTHENTICATED_PRINCIPAL_REQUIRED');
    return request.auth;
  }
}
