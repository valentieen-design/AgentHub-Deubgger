import {
  Body,
  Controller,
  Get,
  Post,
  Req,
  UseGuards,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { OidcAuthGuard } from '../auth/oidc-auth.guard';
import { AuthenticatedRequest } from '../auth/auth.types';
import { DatabaseService } from '../database/database.service';

@Controller('/v1/projects')
@UseGuards(OidcAuthGuard)
export class ProjectsController {
  constructor(private readonly database: DatabaseService) {}

  @Get()
  async list(@Req() request: AuthenticatedRequest) {
    const principal = this.requirePrincipal(request);
    return this.database.withTenant(principal, async (client) => {
      const result = await client.query(
        'SELECT id, name, description, created_at FROM projects WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 100',
        [principal.tenantId],
      );
      return { projects: result.rows };
    });
  }

  @Post()
  async create(@Req() request: AuthenticatedRequest, @Body() body: unknown) {
    const principal = this.requirePrincipal(request);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new BadRequestException('INVALID_PROJECT_BODY');
    }
    const input = body as Record<string, unknown>;
    const projectName = input.name;
    if (typeof projectName !== 'string' || projectName.trim().length < 2 || projectName.trim().length > 120) {
      throw new BadRequestException('PROJECT_NAME_MUST_BE_2_TO_120_CHARACTERS');
    }
    if (input.description !== undefined && input.description !== null &&
      (typeof input.description !== 'string' || input.description.length > 2000)) {
      throw new BadRequestException('PROJECT_DESCRIPTION_TOO_LONG_OR_INVALID');
    }

    return this.database.withTenant(principal, async (client, membership) => {
      if (!['owner', 'admin', 'engineer'].includes(membership.role)) {
        throw new ForbiddenException('PROJECT_CREATE_FORBIDDEN');
      }
      const created = await client.query(
        'INSERT INTO projects (tenant_id, name, description) VALUES ($1, $2, $3) RETURNING id, name, description, created_at',
        [principal.tenantId, projectName.trim(), input.description ?? null],
      );
      const project = created.rows[0];
      await client.query(
        'INSERT INTO audit_events (tenant_id, actor_id, action, resource_type, resource_id, decision, details) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)',
        [principal.tenantId, membership.userId, 'project.create', 'project', project.id, 'allowed', JSON.stringify({ name: project.name })],
      );
      return { project };
    });
  }

  private requirePrincipal(request: AuthenticatedRequest) {
    if (!request.auth) throw new ForbiddenException('AUTHENTICATED_PRINCIPAL_REQUIRED');
    return request.auth;
  }
}
