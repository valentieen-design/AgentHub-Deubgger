import {
  BadRequestException,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Post,
  Req,
  Body,
  UseGuards,
} from '@nestjs/common';
import { OidcAuthGuard } from '../auth/oidc-auth.guard';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { DatabaseService } from '../database/database.service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ACTIONS = new Set(['repository_write', 'propose_patch', 'sandbox_execute']);

@Controller('governance/approvals')
@UseGuards(OidcAuthGuard)
export class GovernanceApprovalsController {
  constructor(private readonly database: DatabaseService) {}

  @Get()
  async list(@Req() request: AuthenticatedRequest) {
    const principal = this.principal(request);
    return this.database.withTenant(principal, async (client) => {
      const result = await client.query(
        `SELECT a.id, a.action, a.resource_id, a.reason,
                CASE WHEN a.status = 'pending' AND a.expires_at <= now() THEN 'expired' ELSE a.status END AS status,
                a.expires_at,
                a.created_at, a.decided_at,
                requester.email AS requester_email, decider.email AS decider_email
         FROM governance_approvals a
         JOIN users requester ON requester.id = a.requested_by
         LEFT JOIN users decider ON decider.id = a.decided_by
         WHERE a.tenant_id = $1
         ORDER BY a.created_at DESC, a.id DESC LIMIT 100`,
        [principal.tenantId],
      );
      return { approvals: result.rows };
    });
  }

  @Post()
  async requestApproval(@Req() request: AuthenticatedRequest, @Body() body: unknown) {
    const principal = this.principal(request);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new BadRequestException('INVALID_APPROVAL_BODY');
    const input = body as Record<string, unknown>;
    if (typeof input.action !== 'string' || !ACTIONS.has(input.action)) throw new BadRequestException('UNSUPPORTED_APPROVAL_ACTION');
    if (typeof input.resourceId !== 'string' || input.resourceId.trim().length < 1 || input.resourceId.trim().length > 256) {
      throw new BadRequestException('INVALID_APPROVAL_RESOURCE');
    }
    if (typeof input.reason !== 'string' || input.reason.trim().length < 10 || input.reason.trim().length > 1000) {
      throw new BadRequestException('APPROVAL_REASON_MUST_BE_10_TO_1000_CHARACTERS');
    }
    const action = input.action;
    const resourceId = input.resourceId.trim();
    const reason = input.reason.trim();

    return this.database.withTenant(principal, async (client, membership) => {
      if (!['owner', 'admin', 'engineer'].includes(membership.role)) throw new ForbiddenException('APPROVAL_REQUEST_FORBIDDEN');
      const result = await client.query(
        `INSERT INTO governance_approvals
          (tenant_id, requested_by, action, resource_id, reason, expires_at)
         VALUES ($1, $2, $3, $4, $5, now() + interval '24 hours')
         RETURNING id, action, resource_id, reason, status, expires_at, created_at`,
        [principal.tenantId, membership.userId, action, resourceId, reason],
      );
      const approval = result.rows[0];
      await client.query(
        `INSERT INTO audit_events (tenant_id, actor_id, action, resource_type, resource_id, decision, details)
         VALUES ($1, $2, 'governance.approval.requested', 'governance_approval', $3, 'pending', $4::jsonb)`,
        [principal.tenantId, membership.userId, approval.id, JSON.stringify({ action: approval.action, resourceId: approval.resource_id })],
      );
      return { approval };
    });
  }

  @Post(':approvalId/decision')
  async decide(
    @Req() request: AuthenticatedRequest,
    @Param('approvalId') approvalId: string,
    @Body() body: unknown,
  ) {
    const principal = this.principal(request);
    if (!UUID.test(approvalId)) throw new BadRequestException('INVALID_APPROVAL_ID');
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new BadRequestException('INVALID_APPROVAL_DECISION');
    const decision = (body as Record<string, unknown>).decision;
    if (decision !== 'approved' && decision !== 'rejected') throw new BadRequestException('DECISION_MUST_BE_APPROVED_OR_REJECTED');

    return this.database.withTenant(principal, async (client, membership) => {
      if (!['owner', 'admin'].includes(membership.role)) throw new ForbiddenException('APPROVAL_DECISION_FORBIDDEN');
      const result = await client.query(
        `UPDATE governance_approvals
         SET status = $4, decided_by = $3, decided_at = now(), updated_at = now()
         WHERE tenant_id = $1 AND id = $2 AND status = 'pending'
           AND requested_by <> $3 AND expires_at > now()
         RETURNING id, action, resource_id, reason, status, expires_at, decided_at`,
        [principal.tenantId, approvalId, membership.userId, decision],
      );
      if (!result.rowCount) throw new ConflictException('APPROVAL_NOT_PENDING_EXPIRED_OR_SELF_APPROVED');
      const approval = result.rows[0];
      await client.query(
        `INSERT INTO audit_events (tenant_id, actor_id, action, resource_type, resource_id, decision, details)
         VALUES ($1, $2, 'governance.approval.decided', 'governance_approval', $3, $4, $5::jsonb)`,
        [principal.tenantId, membership.userId, approval.id, decision, JSON.stringify({ action: approval.action, resourceId: approval.resource_id })],
      );
      return { approval };
    });
  }

  private principal(request: AuthenticatedRequest) {
    if (!request.auth) throw new ForbiddenException('AUTHENTICATED_PRINCIPAL_REQUIRED');
    return request.auth;
  }
}
