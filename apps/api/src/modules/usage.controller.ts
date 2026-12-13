import { Controller, Get, Req, UnauthorizedException, UseGuards } from '@nestjs/common';
import { OidcAuthGuard } from '../auth/oidc-auth.guard';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { DatabaseService } from '../database/database.service';

@Controller('usage')
@UseGuards(OidcAuthGuard)
export class UsageController {
  constructor(private readonly database: DatabaseService) {}

  @Get()
  async current(@Req() request: AuthenticatedRequest) {
    const principal = request.auth;
    if (!principal?.tenantId || !principal.subject) {
      throw new UnauthorizedException('AUTHENTICATED_TENANT_REQUIRED');
    }
    return this.database.withTenant(principal, async (client) => {
      const result = await client.query(
        `SELECT pc.plan_code, pc.display_name, pc.max_runs_per_month,
                pc.max_queued_jobs, pc.max_concurrent_jobs, pc.queue_weight,
                tpa.status AS plan_status, tup.period_start,
                COALESCE(tup.accepted_diagnostic_runs, 0)::int AS accepted_runs,
                CASE WHEN pc.max_runs_per_month IS NULL THEN NULL
                     ELSE GREATEST(pc.max_runs_per_month - COALESCE(tup.accepted_diagnostic_runs, 0), 0) END::int AS remaining_runs,
                (SELECT count(*)::int FROM work_items wi
                 WHERE wi.tenant_id = $1 AND wi.status = 'queued') AS queued_jobs,
                (SELECT count(*)::int FROM work_items wi
                 WHERE wi.tenant_id = $1 AND wi.status = 'leased' AND wi.lease_expires_at > now()) AS active_jobs
         FROM tenant_plan_assignments tpa
         JOIN plan_catalog pc ON pc.plan_code = tpa.plan_code
         LEFT JOIN tenant_usage_periods tup
           ON tup.tenant_id = tpa.tenant_id
          AND tup.period_start = date_trunc('month', now() AT TIME ZONE 'UTC')::date
         WHERE tpa.tenant_id = $1`,
        [principal.tenantId],
      );
      if (!result.rows[0]) return { status: 'plan_unassigned' };
      return { status: result.rows[0].plan_status, usage: result.rows[0] };
    });
  }
}
