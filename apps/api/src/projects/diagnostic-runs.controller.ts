import {
  BadRequestException,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  NotFoundException,
  HttpException,
  HttpStatus,
  Param,
  Post,
  Req,
  Body,
  Sse,
  UseGuards,
} from '@nestjs/common';
import { OidcAuthGuard } from '../auth/oidc-auth.guard';
import { AuthenticatedRequest } from '../auth/auth.types';
import { DatabaseService } from '../database/database.service';
import { createHash, randomUUID } from 'node:crypto';
import { cancelQueuedWorkForRun, enqueueDiagnosticRun } from '../work-queue/postgres-queue';
import { createDiagnosticEventStream } from './diagnostic-event-stream';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function validatePatchFiles(value: unknown): Array<{ path: string; content: string }> {
  if (!Array.isArray(value) || value.length < 1 || value.length > 20) throw new BadRequestException('PATCH_FILE_COUNT_OUT_OF_RANGE');
  const files: Array<{ path: string; content: string }> = [];
  const seen = new Set<string>();
  let totalBytes = 0;
  for (const candidate of value) {
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) throw new BadRequestException('PATCH_FILE_INVALID');
    const file = candidate as Record<string, unknown>;
    if (typeof file.path !== 'string' || typeof file.content !== 'string') throw new BadRequestException('PATCH_FILE_INVALID');
    const path = file.path, content = file.content;
    const segments = path.split('/');
    const lowerPath = path.toLowerCase();
    const forbidden = new Set(['.git','.env','secrets','secret','credentials','credential','node_modules']);
    const allowedExtensions = ['.ts','.tsx','.js','.jsx','.json','.md','.yml','.yaml','.css','.scss','.html','.sql','.sh','.toml','.xml'];
    if (path.length < 1 || path.length > 240 || content.length > 128 * 1024
      || path.startsWith('/') || path.includes('\\') || path.includes(':')
      || segments.some(part => !part || part === '.' || part === '..' || forbidden.has(part.toLowerCase()) || part.toLowerCase().startsWith('.env.'))
      || !allowedExtensions.some(extension => lowerPath.endsWith(extension))
      || content.includes('\0')) throw new BadRequestException('PATCH_FILE_PATH_OR_CONTENT_REJECTED');
    if (seen.has(path)) throw new BadRequestException('PATCH_DUPLICATE_FILE_PATH');
    seen.add(path);
    totalBytes += Buffer.byteLength(content, 'utf8');
    files.push({ path, content });
  }
  if (totalBytes > 512 * 1024) throw new BadRequestException('PATCH_TOTAL_SIZE_EXCEEDED');
  return files.sort((a,b) => a.path.localeCompare(b.path));
}


@Controller('projects/:projectId/runs')
@UseGuards(OidcAuthGuard)
export class DiagnosticRunsController {
  constructor(private readonly database: DatabaseService) {}

  @Get()
  async list(@Req() request: AuthenticatedRequest, @Param('projectId') projectId: string) {
    const principal = this.principal(request);
    this.assertUuid(projectId, 'INVALID_PROJECT_ID');
    return this.database.withTenant(principal, async (client) => {
      const project = await client.query('SELECT id FROM projects WHERE tenant_id = $1 AND id = $2', [principal.tenantId, projectId]);
      if (!project.rowCount) throw new NotFoundException('PROJECT_NOT_FOUND');
      const result = await client.query(
        'SELECT id, project_id, source_revision, status, attempt, policy_version, created_at, updated_at FROM diagnostic_runs WHERE tenant_id = $1 AND project_id = $2 ORDER BY created_at DESC LIMIT 100',
        [principal.tenantId, projectId],
      );
      return { runs: result.rows };
    });
  }

  @Post()
  async create(
    @Req() request: AuthenticatedRequest,
    @Param('projectId') projectId: string,
    @Body() body: unknown,
  ) {
    const principal = this.principal(request);
    this.assertUuid(projectId, 'INVALID_PROJECT_ID');
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new BadRequestException('INVALID_DIAGNOSTIC_RUN_BODY');
    }
    const runInput = body as Record<string, unknown>;
    const revision = runInput.sourceRevision;
    const repositoryConnectionId = runInput.repositoryConnectionId;
    if (repositoryConnectionId !== undefined && (typeof repositoryConnectionId !== 'string' || !UUID.test(repositoryConnectionId))) {
      throw new BadRequestException('INVALID_REPOSITORY_CONNECTION_ID');
    }
    if (typeof revision !== 'string' || revision.trim().length < 7 || revision.trim().length > 128) {
      throw new BadRequestException('SOURCE_REVISION_REQUIRED');
    }

    if (typeof repositoryConnectionId === 'string' && !/^[0-9a-f]{40}$/i.test(revision as string)) {
      throw new BadRequestException('GITHUB_RUN_REQUIRES_FULL_COMMIT_SHA');
    }

    return this.database.withTenant(principal, async (client, membership) => {
      if (!['owner', 'admin', 'engineer'].includes(membership.role)) {
        throw new ForbiddenException('DIAGNOSTIC_RUN_CREATE_FORBIDDEN');
      }
      const project = await client.query('SELECT id FROM projects WHERE tenant_id = $1 AND id = $2', [principal.tenantId, projectId]);
      if (!project.rowCount) throw new NotFoundException('PROJECT_NOT_FOUND');

      if (repositoryConnectionId) {
        const repository = await client.query(
          'SELECT id FROM repository_connections WHERE tenant_id = $1 AND project_id = $2 AND id = $3',
          [principal.tenantId, projectId, repositoryConnectionId],
        );
        if (!repository.rowCount) throw new NotFoundException('REPOSITORY_CONNECTION_NOT_FOUND');
      }

      const created = await client.query(
        "INSERT INTO diagnostic_runs (tenant_id, project_id, source_revision, status, policy_version) VALUES ($1, $2, $3, 'queued', 'baseline-v1') RETURNING id, project_id, source_revision, status, attempt, policy_version, created_at, updated_at",
        [principal.tenantId, projectId, revision.trim()],
      );
      const run = created.rows[0];
      const reservation = await client.query<{
        allowed: boolean; reason: string; accepted_runs: number; run_limit: number | null;
        queued_jobs: number; queue_limit: number; period_start: string;
      }>(
        'SELECT * FROM public.reserve_diagnostic_run_usage($1::uuid, $2::uuid)',
        [principal.tenantId, run.id],
      );
      const entitlement = reservation.rows[0];
      if (!entitlement?.allowed) {
        throw new HttpException({
          code: entitlement?.reason ?? 'TENANT_USAGE_RESERVATION_FAILED',
          acceptedRuns: entitlement?.accepted_runs ?? 0,
          monthlyLimit: entitlement?.run_limit ?? null,
          queuedJobs: entitlement?.queued_jobs ?? null,
          queueLimit: entitlement?.queue_limit ?? null,
          periodStart: entitlement?.period_start ?? null,
        }, HttpStatus.TOO_MANY_REQUESTS);
      }
      await enqueueDiagnosticRun(client, { tenantId: principal.tenantId, runId: run.id, sourceRevision: run.source_revision, ...(typeof repositoryConnectionId === 'string' ? { repositoryConnectionId } : {}) });
      await client.query(
        'INSERT INTO audit_events (tenant_id, actor_id, action, resource_type, resource_id, decision, details) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)',
        [principal.tenantId, membership.userId, 'diagnostic_run.create', 'diagnostic_run', run.id, 'allowed', JSON.stringify({ projectId, sourceRevision: run.source_revision, repositoryConnectionId: repositoryConnectionId ?? null })],
      );
      return { run };
    });
  }


  @Post(':runId/sandbox-execution')
  async createSandboxExecution(
    @Req() request: AuthenticatedRequest,
    @Param('projectId') projectId: string,
    @Param('runId') runId: string,
    @Body() body: unknown,
  ) {
    const principal = this.principal(request);
    this.assertUuid(projectId, 'INVALID_PROJECT_ID');
    this.assertUuid(runId, 'INVALID_RUN_ID');
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new BadRequestException('INVALID_SANDBOX_EXECUTION_BODY');
    }
    const input = body as Record<string, unknown>;
    if (typeof input.approvalId !== 'string' || !UUID.test(input.approvalId)) {
      throw new BadRequestException('INVALID_SANDBOX_APPROVAL_ID');
    }
    if (typeof input.sourceBundleUrl !== 'string' || input.sourceBundleUrl.length > 2048) {
      throw new BadRequestException('INVALID_SOURCE_BUNDLE_URL');
    }
    let sourceUrl: URL;
    try { sourceUrl = new URL(input.sourceBundleUrl); } catch { throw new BadRequestException('INVALID_SOURCE_BUNDLE_URL'); }
    if (sourceUrl.protocol !== 'https:' || sourceUrl.username || sourceUrl.password) {
      throw new BadRequestException('SOURCE_BUNDLE_URL_MUST_USE_HTTPS');
    }
    if (typeof input.sourceBundleSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(input.sourceBundleSha256)) {
      throw new BadRequestException('INVALID_SOURCE_BUNDLE_DIGEST');
    }
    if (input.operation !== 'test' && input.operation !== 'build' && input.operation !== 'lint') {
      throw new BadRequestException('SANDBOX_OPERATION_NOT_ALLOWED');
    }

    return this.database.withTenant(principal, async (client, membership) => {
      if (!['owner', 'admin', 'engineer'].includes(membership.role)) {
        throw new ForbiddenException('SANDBOX_EXECUTION_FORBIDDEN');
      }
      const runResult = await client.query(
        `SELECT id, source_revision, status FROM diagnostic_runs
         WHERE tenant_id = $1 AND project_id = $2 AND id = $3 FOR UPDATE`,
        [principal.tenantId, projectId, runId],
      );
      const run = runResult.rows[0];
      if (!run) throw new NotFoundException('DIAGNOSTIC_RUN_NOT_FOUND');
      if (run.status !== 'succeeded') throw new ConflictException('SANDBOX_EXECUTION_REQUIRES_SUCCESSFUL_DIAGNOSTIC_RUN');
      if (typeof run.source_revision !== 'string' || !/^[a-f0-9]{40,64}$/i.test(run.source_revision)) {
        throw new ConflictException('SANDBOX_EXECUTION_REQUIRES_PINNED_COMMIT_SHA');
      }

      const resourceId = 'run:' + runId + ':bundle:' + input.sourceBundleSha256 + ':operation:' + input.operation;
      const approval = await client.query(
        `SELECT id FROM governance_approvals
         WHERE tenant_id = $1 AND id = $2 AND action = 'sandbox_execute'
           AND resource_id = $3 AND status = 'approved'
           AND expires_at > now() AND consumed_at IS NULL
         FOR UPDATE`,
        [principal.tenantId, input.approvalId, resourceId],
      );
      if (!approval.rowCount) throw new ConflictException('VALID_SANDBOX_APPROVAL_REQUIRED');

      const executionId = randomUUID();
      const payload = {
        approvalId: input.approvalId,
        executionId,
        resourceId,
        projectId,
        sourceRevision: run.source_revision,
        sourceBundleUrl: sourceUrl.toString(),
        sourceBundleSha256: input.sourceBundleSha256,
        operation: input.operation,
      };
      const inserted = await client.query(
        `INSERT INTO work_items (tenant_id, run_id, kind, status, payload)
         VALUES ($1, $2, 'sandbox_execute', 'queued', $3::jsonb)
         ON CONFLICT (tenant_id, run_id, kind) DO NOTHING
         RETURNING id`,
        [principal.tenantId, runId, JSON.stringify(payload)],
      );
      if (!inserted.rowCount) throw new ConflictException('SANDBOX_EXECUTION_ALREADY_QUEUED_FOR_RUN');
      await client.query(
        `INSERT INTO sandbox_execution_dispatches
          (execution_id, tenant_id, run_id, work_item_id, approval_id, resource_id, immutable_intent)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
        [executionId, principal.tenantId, runId, inserted.rows[0].id, input.approvalId,
          resourceId, JSON.stringify(payload)],
      );
      await client.query(
        `INSERT INTO sandbox_execution_dispatch_events
          (execution_id, tenant_id, from_state, to_state, metadata)
         VALUES ($1, $2, NULL, 'prepared', $3::jsonb)`,
        [executionId, principal.tenantId, JSON.stringify({ workItemId: inserted.rows[0].id })],
      );
      await client.query(
        `INSERT INTO audit_events (tenant_id, actor_id, action, resource_type, resource_id, decision, details)
         VALUES ($1, $2, 'sandbox.execution.requested', 'diagnostic_run', $3, 'queued', $4::jsonb)`,
        [principal.tenantId, membership.userId, runId, JSON.stringify({
          executionId, approvalId: input.approvalId, operation: input.operation,
          sourceBundleSha256: input.sourceBundleSha256,
        })],
      );
      return { execution: { id: executionId, workItemId: inserted.rows[0].id, status: 'queued' } };
    });
  }



  @Post(':runId/repository-patches/preview')
  async previewRepositoryPatch(
    @Req() request: AuthenticatedRequest,
    @Param('projectId') projectId: string,
    @Param('runId') runId: string,
    @Body() body: unknown,
  ) {
    const principal = this.principal(request);
    this.assertUuid(projectId,'INVALID_PROJECT_ID');
    this.assertUuid(runId,'INVALID_RUN_ID');
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new BadRequestException('INVALID_REPOSITORY_PATCH_BODY');
    const input = body as Record<string,unknown>;
    if (typeof input.repositoryConnectionId !== 'string' || !UUID.test(input.repositoryConnectionId)) {
      throw new BadRequestException('INVALID_REPOSITORY_PATCH_BINDING');
    }
    const files = validatePatchFiles(input.files);
    return this.database.withTenant(principal,async (client,membership) => {
      if (!['owner','admin','engineer'].includes(membership.role)) throw new ForbiddenException('REPOSITORY_PATCH_FORBIDDEN');
      const runResult=await client.query(
        'SELECT id,source_revision,status FROM diagnostic_runs WHERE tenant_id=$1 AND project_id=$2 AND id=$3',
        [principal.tenantId,projectId,runId]
      );
      const run=runResult.rows[0];
      if(!run) throw new NotFoundException('DIAGNOSTIC_RUN_NOT_FOUND');
      if(run.status!=='succeeded'||typeof run.source_revision!=='string'||!/^[a-f0-9]{40}$/i.test(run.source_revision)) {
        throw new ConflictException('PATCH_REQUIRES_SUCCESSFUL_PINNED_DIAGNOSTIC_RUN');
      }
      const connectionResult=await client.query(
        "SELECT id,provider,external_repo_id,credential_reference FROM repository_connections WHERE tenant_id=$1 AND project_id=$2 AND id=$3",
        [principal.tenantId,projectId,input.repositoryConnectionId]
      );
      const connection=connectionResult.rows[0];
      if(!connection) throw new NotFoundException('REPOSITORY_CONNECTION_NOT_FOUND');
      const installationId=/^github-app-installation:\/\/(\d{1,20})$/.exec(connection.credential_reference)?.[1];
      if(connection.provider!=='github'||!installationId||!/^\d{1,20}$/.test(connection.external_repo_id)||!Number.isSafeInteger(Number(connection.external_repo_id))) {
        throw new ConflictException('GITHUB_APP_INSTALLATION_REQUIRED');
      }
      const patchDigest=createHash('sha256').update(JSON.stringify({
        tenantId:principal.tenantId,repositoryConnectionId:input.repositoryConnectionId,
        baseCommitSha:run.source_revision,files
      })).digest('hex');
      const resourceId=`run:${runId}:repo:${connection.external_repo_id}:base:${run.source_revision}:patch:${patchDigest}`;
      return { preview:{resourceId,patchDigest,baseCommitSha:run.source_revision,repositoryId:connection.external_repo_id,fileCount:files.length,totalBytes:files.reduce((sum,file)=>sum+Buffer.byteLength(file.content,'utf8'),0)} };
    });
  }

  @Post(':runId/repository-patches')
  async createRepositoryPatch(
    @Req() request: AuthenticatedRequest,
    @Param('projectId') projectId: string,
    @Param('runId') runId: string,
    @Body() body: unknown,
  ) {
    const principal = this.principal(request);
    this.assertUuid(projectId, 'INVALID_PROJECT_ID');
    this.assertUuid(runId, 'INVALID_RUN_ID');
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new BadRequestException('INVALID_REPOSITORY_PATCH_BODY');
    const input = body as Record<string, unknown>;
    if (typeof input.approvalId !== 'string' || !UUID.test(input.approvalId)
      || typeof input.repositoryConnectionId !== 'string' || !UUID.test(input.repositoryConnectionId)) {
      throw new BadRequestException('INVALID_REPOSITORY_PATCH_BINDING');
    }
    const files = validatePatchFiles(input.files);
    return this.database.withTenant(principal, async (client, membership) => {
      if (!['owner','admin','engineer'].includes(membership.role)) throw new ForbiddenException('REPOSITORY_PATCH_FORBIDDEN');
      const runResult = await client.query(
        `SELECT id, source_revision, status FROM diagnostic_runs
         WHERE tenant_id=$1 AND project_id=$2 AND id=$3 FOR UPDATE`,
        [principal.tenantId, projectId, runId]
      );
      const run = runResult.rows[0];
      if (!run) throw new NotFoundException('DIAGNOSTIC_RUN_NOT_FOUND');
      if (run.status !== 'succeeded' || typeof run.source_revision !== 'string'
        || !/^[a-f0-9]{40}$/i.test(run.source_revision)) throw new ConflictException('PATCH_REQUIRES_SUCCESSFUL_PINNED_DIAGNOSTIC_RUN');
      const connectionResult = await client.query(
        `SELECT id, provider, external_repo_id, credential_reference FROM repository_connections
         WHERE tenant_id=$1 AND project_id=$2 AND id=$3`,
        [principal.tenantId, projectId, input.repositoryConnectionId]
      );
      const connection = connectionResult.rows[0];
      if (!connection) throw new NotFoundException('REPOSITORY_CONNECTION_NOT_FOUND');
      const installationId = /^github-app-installation:\/\/(\d{1,20})$/.exec(connection.credential_reference)?.[1];
      if (connection.provider !== 'github' || !installationId || !/^\d{1,20}$/.test(connection.external_repo_id) || !Number.isSafeInteger(Number(connection.external_repo_id))) throw new ConflictException('GITHUB_APP_INSTALLATION_REQUIRED');
      const canonical = JSON.stringify({
        tenantId: principal.tenantId, repositoryConnectionId: input.repositoryConnectionId,
        baseCommitSha: run.source_revision, files
      });
      const patchDigest = createHash('sha256').update(canonical).digest('hex');
      const resourceId = `run:${runId}:repo:${connection.external_repo_id}:base:${run.source_revision}:patch:${patchDigest}`;
      const approval = await client.query(
        `SELECT id FROM governance_approvals
         WHERE tenant_id=$1 AND id=$2 AND action='repository_write'
           AND resource_id=$3 AND status='approved' AND expires_at>now() AND consumed_at IS NULL
         FOR UPDATE`,
        [principal.tenantId, input.approvalId, resourceId]
      );
      if (!approval.rowCount) throw new ConflictException('VALID_REPOSITORY_WRITE_APPROVAL_REQUIRED');
      const executionId = randomUUID();
      const payload = {
        executionId, approvalId: input.approvalId, repositoryConnectionId: input.repositoryConnectionId,
        repositoryId: connection.external_repo_id, installationId, resourceId,
        baseCommitSha: run.source_revision, patchDigest, files
      };
      const queued = await client.query(
        `INSERT INTO work_items(tenant_id,run_id,kind,status,payload)
         VALUES($1,$2,'repository_patch','queued',$3::jsonb)
         ON CONFLICT(tenant_id,run_id,kind) DO NOTHING RETURNING id`,
        [principal.tenantId, runId, JSON.stringify(payload)]
      );
      if (!queued.rowCount) throw new ConflictException('REPOSITORY_PATCH_ALREADY_QUEUED_FOR_RUN');
      const branchName = `agenthub/${executionId}`;
      await client.query(
        `INSERT INTO repository_patch_executions
          (execution_id,tenant_id,run_id,work_item_id,repository_connection_id,approval_id,resource_id,
           repository_id,installation_id,base_commit_sha,branch_name,patch_digest,immutable_intent)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb)`,
        [executionId,principal.tenantId,runId,queued.rows[0].id,input.repositoryConnectionId,input.approvalId,
          resourceId,connection.external_repo_id,installationId,run.source_revision,branchName,patchDigest,JSON.stringify(payload)]
      );
      await client.query(
        `INSERT INTO repository_patch_execution_events(execution_id,tenant_id,from_state,to_state,metadata)
         VALUES($1,$2,NULL,'prepared',$3::jsonb)`,
        [executionId,principal.tenantId,JSON.stringify({ workItemId: queued.rows[0].id, patchDigest, fileCount: files.length })]
      );
      await client.query(
        `INSERT INTO audit_events(tenant_id,actor_id,action,resource_type,resource_id,decision,details)
         VALUES($1,$2,'repository.patch.requested','diagnostic_run',$3,'queued',$4::jsonb)`,
        [principal.tenantId,membership.userId,runId,JSON.stringify({ executionId,approvalId:input.approvalId,patchDigest,fileCount:files.length })]
      );
      return { patch: { executionId, workItemId: queued.rows[0].id, branchName, patchDigest, state: 'queued' } };
    });
  }

  @Get(':runId/repository-patches')
  async repositoryPatchStatus(
    @Req() request: AuthenticatedRequest,
    @Param('projectId') projectId: string,
    @Param('runId') runId: string,
  ) {
    const principal = this.principal(request);
    this.assertUuid(projectId, 'INVALID_PROJECT_ID');
    this.assertUuid(runId, 'INVALID_RUN_ID');
    return this.database.withTenant(principal, async (client) => {
      const run = await client.query(
        'SELECT id FROM diagnostic_runs WHERE tenant_id=$1 AND project_id=$2 AND id=$3',
        [principal.tenantId,projectId,runId]
      );
      if (!run.rowCount) throw new NotFoundException('DIAGNOSTIC_RUN_NOT_FOUND');
      const result = await client.query(
        `SELECT execution_id,state,branch_name,base_commit_sha,resulting_commit_sha,
                patch_digest,last_error_code,created_at,updated_at
         FROM repository_patch_executions
         WHERE tenant_id=$1 AND run_id=$2 LIMIT 1`,
        [principal.tenantId,runId]
      );
      if (!result.rows[0]) throw new NotFoundException('REPOSITORY_PATCH_NOT_FOUND');
      const events = await client.query(
        `SELECT from_state,to_state,metadata,occurred_at
         FROM repository_patch_execution_events
         WHERE tenant_id=$1 AND execution_id=$2
         ORDER BY occurred_at ASC,id ASC LIMIT 100`,
        [principal.tenantId,result.rows[0].execution_id]
      );
      return { patch: result.rows[0], transitions: events.rows };
    });
  }

  @Get('queue')
  async queueSummary(
    @Req() request: AuthenticatedRequest,
    @Param('projectId') projectId: string,
  ) {
    const principal = this.principal(request);
    this.assertUuid(projectId, 'INVALID_PROJECT_ID');
    return this.database.withTenant(principal, async (client) => {
      const project = await client.query(
        'SELECT id FROM projects WHERE tenant_id = $1 AND id = $2',
        [principal.tenantId, projectId],
      );
      if (!project.rowCount) throw new NotFoundException('PROJECT_NOT_FOUND');
      const summary = await client.query(
        `SELECT status, COUNT(*)::int AS count,
                MIN(created_at) AS oldest_created_at
         FROM work_items
         WHERE tenant_id = $1 AND run_id IN (
           SELECT id FROM diagnostic_runs WHERE tenant_id = $1 AND project_id = $2
         )
         GROUP BY status ORDER BY status`,
        [principal.tenantId, projectId],
      );
      return { queue: summary.rows };
    });
  }

  @Sse(':runId/stream')
  async stream(
    @Req() request: AuthenticatedRequest,
    @Param('projectId') projectId: string,
    @Param('runId') runId: string,
    @Headers('last-event-id') lastEventId?: string,
  ) {
    const principal = this.principal(request);
    this.assertUuid(projectId, 'INVALID_PROJECT_ID');
    this.assertUuid(runId, 'INVALID_RUN_ID');
    if (lastEventId !== undefined && !UUID.test(lastEventId)) {
      throw new BadRequestException('INVALID_LAST_EVENT_ID');
    }

    const initialCursor = await this.database.withTenant(principal, async (client) => {
      const run = await client.query(
        'SELECT id FROM diagnostic_runs WHERE tenant_id = $1 AND project_id = $2 AND id = $3',
        [principal.tenantId, projectId, runId],
      );
      if (!run.rowCount) throw new NotFoundException('DIAGNOSTIC_RUN_NOT_FOUND');
      if (!lastEventId) return {
        occurredAt: new Date(0).toISOString(),
        id: '00000000-0000-0000-0000-000000000000',
      };
      const cursor = await client.query<{ occurred_at: Date }>(
        'SELECT occurred_at FROM diagnostic_run_events WHERE tenant_id = $1 AND run_id = $2 AND id = $3',
        [principal.tenantId, runId, lastEventId],
      );
      if (!cursor.rows[0]) throw new NotFoundException('EVENT_CURSOR_NOT_FOUND');
      return { occurredAt: cursor.rows[0].occurred_at.toISOString(), id: lastEventId };
    });

    return createDiagnosticEventStream(
      (cursor) => this.database.withTenant(principal, async (client) => {
        const result = await client.query(
          `SELECT id, event_type, schema_version, payload, occurred_at
           FROM diagnostic_run_events
           WHERE tenant_id = $1 AND run_id = $2
             AND (occurred_at, id) > ($3::timestamptz, $4::uuid)
           ORDER BY occurred_at ASC, id ASC LIMIT 100`,
          [principal.tenantId, runId, cursor.occurredAt, cursor.id],
        );
        return result.rows;
      }),
      initialCursor,
    );
  }

  @Get(':runId/events')
  async events(
    @Req() request: AuthenticatedRequest,
    @Param('projectId') projectId: string,
    @Param('runId') runId: string,
  ) {
    const principal = this.principal(request);
    this.assertUuid(projectId, 'INVALID_PROJECT_ID');
    this.assertUuid(runId, 'INVALID_RUN_ID');
    return this.database.withTenant(principal, async (client) => {
      const run = await client.query(
        'SELECT id FROM diagnostic_runs WHERE tenant_id = $1 AND project_id = $2 AND id = $3',
        [principal.tenantId, projectId, runId],
      );
      if (!run.rowCount) throw new NotFoundException('DIAGNOSTIC_RUN_NOT_FOUND');
      const result = await client.query(
        `SELECT id, event_type, schema_version, payload, occurred_at
         FROM diagnostic_run_events
         WHERE tenant_id = $1 AND run_id = $2
         ORDER BY occurred_at ASC, id ASC LIMIT 500`,
        [principal.tenantId, runId],
      );
      return { events: result.rows };
    });
  }


  @Get(':runId/evidence')
  async evidence(
    @Req() request: AuthenticatedRequest,
    @Param('projectId') projectId: string,
    @Param('runId') runId: string,
  ) {
    const principal = this.principal(request);
    this.assertUuid(projectId, 'INVALID_PROJECT_ID');
    this.assertUuid(runId, 'INVALID_RUN_ID');
    return this.database.withTenant(principal, async (client) => {
      const run = await client.query(
        'SELECT id FROM diagnostic_runs WHERE tenant_id = $1 AND project_id = $2 AND id = $3',
        [principal.tenantId, projectId, runId],
      );
      if (!run.rowCount) throw new NotFoundException('DIAGNOSTIC_RUN_NOT_FOUND');
      const result = await client.query(
        `SELECT id, kind, sha256, metadata, created_at
         FROM evidence_objects
         WHERE tenant_id = $1 AND run_id = $2
         ORDER BY created_at ASC, id ASC LIMIT 500`,
        [principal.tenantId, runId],
      );
      return { evidence: result.rows };
    });
  }

  @Get(':runId/evidence/:evidenceId')
  async getEvidence(
    @Req() request: AuthenticatedRequest,
    @Param('projectId') projectId: string,
    @Param('runId') runId: string,
    @Param('evidenceId') evidenceId: string,
  ) {
    const principal = this.principal(request);
    this.assertUuid(projectId, 'INVALID_PROJECT_ID');
    this.assertUuid(runId, 'INVALID_RUN_ID');
    this.assertUuid(evidenceId, 'INVALID_EVIDENCE_ID');
    return this.database.withTenant(principal, async (client) => {
      const result = await client.query(
        `SELECT e.id, e.run_id, e.kind, e.sha256, e.metadata, e.payload,
                e.payload_canonical, e.payload_digest_sha256, e.created_at
         FROM evidence_objects e
         JOIN diagnostic_runs dr
           ON dr.tenant_id = e.tenant_id AND dr.id = e.run_id
         WHERE e.tenant_id = $1 AND dr.project_id = $2
           AND e.run_id = $3 AND e.id = $4
         LIMIT 1`,
        [principal.tenantId, projectId, runId, evidenceId],
      );
      if (!result.rows[0]) throw new NotFoundException('EVIDENCE_NOT_FOUND');
      const { payload_canonical: canonical, payload_digest_sha256: expectedDigest, ...evidence } = result.rows[0];
      const actualDigest = typeof canonical === 'string'
        ? createHash('sha256').update(canonical).digest('hex')
        : null;
      return {
        evidence: {
          ...evidence,
          integrity: {
            algorithm: 'sha256',
            verified: typeof expectedDigest === 'string' && actualDigest === expectedDigest.trim(),
            expectedDigest: typeof expectedDigest === 'string' ? expectedDigest.trim() : null,
            actualDigest,
          },
        },
      };
    });
  }

  @Get(':runId/sandbox-execution')
  async sandboxExecutionStatus(
    @Req() request: AuthenticatedRequest,
    @Param('projectId') projectId: string,
    @Param('runId') runId: string,
  ) {
    const principal = this.principal(request);
    this.assertUuid(projectId, 'INVALID_PROJECT_ID');
    this.assertUuid(runId, 'INVALID_RUN_ID');
    return this.database.withTenant(principal, async (client) => {
      const run = await client.query(
        'SELECT id FROM diagnostic_runs WHERE tenant_id = $1 AND project_id = $2 AND id = $3',
        [principal.tenantId, projectId, runId],
      );
      if (!run.rowCount) throw new NotFoundException('DIAGNOSTIC_RUN_NOT_FOUND');
      const dispatch = await client.query(
        `SELECT execution_id, state, dispatch_attempts, last_error_code,
                attestation_digest, last_transition_at, created_at, updated_at
         FROM sandbox_execution_dispatches
         WHERE tenant_id = $1 AND run_id = $2
         LIMIT 1`,
        [principal.tenantId, runId],
      );
      if (!dispatch.rows[0]) throw new NotFoundException('SANDBOX_EXECUTION_NOT_FOUND');
      const events = await client.query(
        `SELECT from_state, to_state, metadata, occurred_at
         FROM sandbox_execution_dispatch_events
         WHERE tenant_id = $1 AND execution_id = $2
         ORDER BY occurred_at ASC, id ASC LIMIT 100`,
        [principal.tenantId, dispatch.rows[0].execution_id],
      );
      return { execution: dispatch.rows[0], transitions: events.rows };
    });
  }

  @Get(':runId')
  async getOne(
    @Req() request: AuthenticatedRequest,
    @Param('projectId') projectId: string,
    @Param('runId') runId: string,
  ) {
    const principal = this.principal(request);
    this.assertUuid(projectId, 'INVALID_PROJECT_ID');
    this.assertUuid(runId, 'INVALID_RUN_ID');
    return this.database.withTenant(principal, async (client) => {
      const result = await client.query(
        `SELECT id, project_id, source_revision, status, attempt, policy_version, created_at, updated_at
         FROM diagnostic_runs WHERE tenant_id = $1 AND project_id = $2 AND id = $3 LIMIT 1`,
        [principal.tenantId, projectId, runId],
      );
      if (!result.rows[0]) throw new NotFoundException('DIAGNOSTIC_RUN_NOT_FOUND');
      return { run: result.rows[0] };
    });
  }

  @Post(':runId/cancel')
  async cancel(
    @Req() request: AuthenticatedRequest,
    @Param('projectId') projectId: string,
    @Param('runId') runId: string,
  ) {
    const principal = this.principal(request);
    this.assertUuid(projectId, 'INVALID_PROJECT_ID');
    this.assertUuid(runId, 'INVALID_RUN_ID');
    return this.database.withTenant(principal, async (client, membership) => {
      if (!['owner', 'admin', 'engineer'].includes(membership.role)) {
        throw new ForbiddenException('DIAGNOSTIC_RUN_CANCEL_FORBIDDEN');
      }
      const result = await client.query(
        `UPDATE diagnostic_runs SET status = 'cancelled', updated_at = now()
         WHERE tenant_id = $1 AND project_id = $2 AND id = $3
           AND status IN ('queued','planning','running','verifying','awaiting_approval')
         RETURNING id, project_id, source_revision, status, attempt, policy_version, created_at, updated_at`,
        [principal.tenantId, projectId, runId],
      );
      if (!result.rows[0]) {
        const exists = await client.query(
          'SELECT id FROM diagnostic_runs WHERE tenant_id = $1 AND project_id = $2 AND id = $3',
          [principal.tenantId, projectId, runId],
        );
        if (!exists.rowCount) throw new NotFoundException('DIAGNOSTIC_RUN_NOT_FOUND');
        throw new BadRequestException('DIAGNOSTIC_RUN_NOT_CANCELLABLE');
      }
      await cancelQueuedWorkForRun(client, { tenantId: principal.tenantId, runId });
      await client.query(
        'INSERT INTO audit_events (tenant_id, actor_id, action, resource_type, resource_id, decision, details) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)',
        [principal.tenantId, membership.userId, 'diagnostic_run.cancel', 'diagnostic_run', runId, 'allowed', JSON.stringify({ projectId })],
      );
      return { run: result.rows[0] };
    });
  }

  private principal(request: AuthenticatedRequest) {
    if (!request.auth) throw new ForbiddenException('AUTHENTICATED_PRINCIPAL_REQUIRED');
    return request.auth;
  }

  private assertUuid(value: string, code: string) {
    if (!UUID.test(value)) throw new BadRequestException(code);
  }
}
