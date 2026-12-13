import {
  BadRequestException, Body, Controller, ForbiddenException, Get,
  NotFoundException, Param, Post, Req, UseGuards
} from '@nestjs/common';
import { OidcAuthGuard } from '../auth/oidc-auth.guard';
import { AuthenticatedRequest } from '../auth/auth.types';
import { DatabaseService } from '../database/database.service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const REPOSITORY = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const INSTALLATION_REF = /^github-app-installation:\/\/[0-9]{1,20}$/;

@Controller('/v1/projects/:projectId/repositories')
@UseGuards(OidcAuthGuard)
export class RepositoryConnectionsController {
  constructor(private readonly database: DatabaseService) {}

  @Get()
  async list(@Req() request: AuthenticatedRequest, @Param('projectId') projectId: string) {
    const principal = this.principal(request);
    this.assertUuid(projectId);
    return this.database.withTenant(principal, async (client) => {
      const project = await client.query(
        'SELECT id FROM projects WHERE tenant_id = $1 AND id = $2',
        [principal.tenantId, projectId]
      );
      if (!project.rowCount) throw new NotFoundException('PROJECT_NOT_FOUND');
      const result = await client.query(
        `SELECT id, provider, external_repo_id, display_name, default_branch, created_at
         FROM repository_connections
         WHERE tenant_id = $1 AND project_id = $2 ORDER BY created_at DESC`,
        [principal.tenantId, projectId]
      );
      return { repositories: result.rows };
    });
  }

  @Post()
  async connect(
    @Req() request: AuthenticatedRequest,
    @Param('projectId') projectId: string,
    @Body() body: unknown
  ) {
    const principal = this.principal(request);
    this.assertUuid(projectId);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new BadRequestException('INVALID_REPOSITORY_BODY');
    }
    const input = body as Record<string, unknown>;
    const externalRepoId = input.externalRepoId;
    const displayName = input.displayName;
    const installationReference = input.installationReference;
    const defaultBranch = input.defaultBranch;
    if (input.provider !== 'github') throw new BadRequestException('UNSUPPORTED_SCM_PROVIDER');
    if (typeof externalRepoId !== 'string' || !/^[0-9]{1,20}$/.test(externalRepoId)) {
      throw new BadRequestException('INVALID_GITHUB_REPOSITORY_ID');
    }
    if (typeof displayName !== 'string' || !REPOSITORY.test(displayName)) {
      throw new BadRequestException('INVALID_GITHUB_REPOSITORY_NAME');
    }
    if (typeof installationReference !== 'string' || !INSTALLATION_REF.test(installationReference)) {
      throw new BadRequestException('GITHUB_APP_INSTALLATION_REFERENCE_REQUIRED');
    }
    if (defaultBranch !== undefined && (typeof defaultBranch !== 'string' || defaultBranch.length > 255)) {
      throw new BadRequestException('INVALID_DEFAULT_BRANCH');
    }

    return this.database.withTenant(principal, async (client, membership) => {
      if (!['owner', 'admin', 'engineer'].includes(membership.role)) {
        throw new ForbiddenException('REPOSITORY_CONNECT_FORBIDDEN');
      }
      const project = await client.query(
        'SELECT id FROM projects WHERE tenant_id = $1 AND id = $2',
        [principal.tenantId, projectId]
      );
      if (!project.rowCount) throw new NotFoundException('PROJECT_NOT_FOUND');
      const created = await client.query(
        `INSERT INTO repository_connections
          (tenant_id, project_id, provider, external_repo_id, display_name, default_branch, credential_reference)
         VALUES ($1, $2, 'github', $3, $4, $5, $6)
         RETURNING id, provider, external_repo_id, display_name, default_branch, created_at`,
        [principal.tenantId, projectId, externalRepoId, displayName, defaultBranch ?? null, installationReference]
      );
      const repository = created.rows[0];
      await client.query(
        `INSERT INTO audit_events
          (tenant_id, actor_id, action, resource_type, resource_id, decision, details)
         VALUES ($1, $2, 'repository.connect', 'repository_connection', $3, 'allowed', $4::jsonb)`,
        [principal.tenantId, membership.userId, repository.id, JSON.stringify({ projectId, provider: 'github', displayName })]
      );
      return { repository };
    });
  }

  private principal(request: AuthenticatedRequest) {
    if (!request.auth) throw new ForbiddenException('AUTHENTICATED_PRINCIPAL_REQUIRED');
    return request.auth;
  }

  private assertUuid(value: string) {
    if (!UUID.test(value)) throw new BadRequestException('INVALID_PROJECT_ID');
  }
}
