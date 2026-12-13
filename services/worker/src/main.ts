import { hostname } from 'node:os';
import { randomUUID, createHash } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import { inspectRevisionReference } from './diagnostic-handler.js';
import { inspectGitHubRepository, applyApprovedRepositoryPatch } from './github-app.js';
import { validateRepositoryPatchFiles } from './repository-patch.js';
import { createRepositoryInventory } from './repository-diagnostic.js';
import { inspectTypeScriptSyntax } from './typescript-syntax.js';
import { inspectTypeScriptSemantics } from './typescript-semantics.js';
import { inspectControlDataFlow } from './control-data-flow.js';
import { inspectConcurrencyPatterns } from './concurrency-audit.js';
import { inspectResourceLifecycle } from './resource-lifecycle.js';
import { inspectBinaryFormats } from './binary-abi.js';
import { inspectDependencyManifests } from './dependency-manifest.js';
import { scanForSecretPatterns } from './secret-scan.js';
import { inspectDependencyReproducibility } from './dependency-reproducibility.js';
import { inspectPipelineHardening } from './pipeline-hardening.js';
import { inspectRuntimeSecurityPatterns } from './runtime-security.js';
import { inspectCryptographyPatterns } from './cryptography-audit.js';
import { inspectTemporalPatterns } from './temporal-audit.js';
import { inspectAccessibilitySemantics } from './accessibility-audit.js';
import { createConfiguredModelGateway } from '@agenthub/agent-runtime/model-gateway';
import { superviseDiagnosticEvidence } from './agent-supervision.js';
import { executeApprovedSandbox, reconcileSandboxExecution, type SandboxExecutorConfig, type SandboxExecutionRequest } from './sandbox-executor.js';
import { expiredSandboxDispatchTransition } from './recovery-policy.js';

interface WorkItem {
  id: string;
  tenant_id: string;
  run_id: string;
  kind: 'diagnostic_run' | 'sandbox_execute' | 'repository_patch';
  payload: Record<string, unknown>;
  attempts: number;
  lease_token: string;
}

const connectionString = process.env.WORKER_DATABASE_URL;
if (!connectionString) throw new Error('WORKER_DATABASE_URL_REQUIRED');

const pool = new Pool({
  connectionString,
  max: Number(process.env.WORKER_DB_POOL_MAX ?? 2),
  connectionTimeoutMillis: 5_000,
  idleTimeoutMillis: 10_000,
  statement_timeout: 15_000,
  application_name: 'agenthub-diagnostic-worker'
});
const modelGateway = createConfiguredModelGateway();
const workerId = process.env.WORKER_ID ?? `${hostname()}-${process.pid}-${randomUUID().slice(0, 8)}`;
const pollMs = Math.max(250, Number(process.env.WORKER_POLL_INTERVAL_MS ?? 1000));
const leaseSeconds = Math.max(30, Math.min(Number(process.env.WORKER_LEASE_SECONDS ?? 120), 900));
let stopping = false;

async function appendEvent(client: PoolClient, tenantId: string, runId: string, eventType: string, payload: unknown) {
  const inserted = await client.query<{ id: string }>(
    'INSERT INTO diagnostic_run_events (tenant_id, run_id, event_type, payload) VALUES ($1, $2, $3, $4::jsonb) RETURNING id',
    [tenantId, runId, eventType, JSON.stringify(payload)]
  );
  return inserted.rows[0]!.id;
}

async function claim(): Promise<WorkItem | null> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const exhausted = await client.query<{ id: string; tenant_id: string; run_id: string; kind: WorkItem['kind'] }>(
      `UPDATE work_items SET status = 'dead_letter', lease_owner = NULL, lease_token = NULL,
         lease_expires_at = NULL, last_error_code = COALESCE(last_error_code, 'LEASE_EXPIRED_MAX_ATTEMPTS'),
         updated_at = now()
       WHERE status = 'leased' AND lease_expires_at < now() AND attempts >= max_attempts
       RETURNING id, tenant_id, run_id, kind`
    );
    for (const expired of exhausted.rows) {
      if (expired.kind === 'diagnostic_run') {
        await client.query(
          `UPDATE diagnostic_runs SET status = 'failed', updated_at = now()
           WHERE tenant_id = $1 AND id = $2 AND status IN ('queued','running')`,
          [expired.tenant_id, expired.run_id]
        );
      } else if (expired.kind === 'repository_patch') {
        const patch = await client.query<{ execution_id: string; state: string }>(
          'SELECT execution_id,state FROM repository_patch_executions WHERE tenant_id=$1 AND work_item_id=$2',
          [expired.tenant_id,expired.id]
        );
        const record = patch.rows[0];
        if (record && (record.state === 'prepared' || record.state === 'applying' || record.state === 'unknown')) {
          const nextState = record.state === 'prepared' ? 'failed' : 'unknown';
          await client.query(
            `SELECT public.transition_repository_patch_execution(
              $1::uuid,$2::uuid,$3::text[],$4::text,$5::jsonb
            )`,
            [record.execution_id,expired.tenant_id,[record.state],nextState,
              JSON.stringify({errorCode:'LEASE_EXPIRED_MAX_ATTEMPTS',workItemId:expired.id})]
          );
        }
      } else if (expired.kind === 'sandbox_execute') {
        const dispatch = await client.query<{ execution_id: string; state: 'prepared' | 'dispatching' | 'unknown' | 'completed' | 'failed' }>(
          'SELECT execution_id,state FROM sandbox_execution_dispatches WHERE tenant_id=$1 AND work_item_id=$2 FOR UPDATE',
          [expired.tenant_id, expired.id]
        );
        const record = dispatch.rows[0];
        if (record) {
          const nextState = expiredSandboxDispatchTransition(record.state);
          if (nextState) {
            await client.query(
              `SELECT public.transition_sandbox_dispatch(
                $1::uuid,$2::uuid,$3::text[],$4::text,$5::jsonb
              )`,
              [record.execution_id, expired.tenant_id, [record.state], nextState,
                JSON.stringify({
                  errorCode: 'LEASE_EXPIRED_MAX_ATTEMPTS',
                  workItemId: expired.id,
                  recovery: nextState === 'unknown'
                    ? 'Remote execution may have started; outcome requires status reconciliation.'
                    : 'Dispatch never began; safe to mark failed.'
                })]
            );
          }
        }
      }
      await appendEvent(client, expired.tenant_id, expired.run_id, 'worker.dead_letter', {
        workItemId: expired.id, reason: 'LEASE_EXPIRED_MAX_ATTEMPTS', kind: expired.kind
      });
    }
    const result = await client.query<WorkItem>(
      `WITH candidate AS (
         SELECT id FROM work_items
         WHERE (status = 'queued' AND available_at <= now())
            OR (status = 'leased' AND lease_expires_at < now() AND attempts < max_attempts)
         ORDER BY available_at, created_at FOR UPDATE SKIP LOCKED LIMIT 1
       )
       UPDATE work_items AS item
       SET status = 'leased', attempts = item.attempts + 1, lease_owner = $1,
           lease_token = gen_random_uuid(),
           lease_expires_at = now() + ($2::text || ' seconds')::interval, updated_at = now()
       FROM candidate WHERE item.id = candidate.id
       RETURNING item.id, item.tenant_id, item.run_id, item.kind, item.payload, item.attempts, item.lease_token`,
      [workerId, leaseSeconds]
    );
    const item = result.rows[0];
    if (!item) {
      await client.query('COMMIT');
      return null;
    }
    const run = item.kind === 'diagnostic_run'
      ? await client.query(
          `UPDATE diagnostic_runs SET status = 'running', updated_at = now()
           WHERE tenant_id = $1 AND id = $2 AND status IN ('queued','running') RETURNING id`,
          [item.tenant_id, item.run_id]
        )
      : await client.query(
          `SELECT id FROM diagnostic_runs
           WHERE tenant_id = $1 AND id = $2 AND status = 'succeeded'`,
          [item.tenant_id, item.run_id]
        );
    if (!run.rowCount) {
      await client.query(
        `UPDATE work_items SET status = 'cancelled', lease_owner = NULL, lease_token = NULL,
           lease_expires_at = NULL, updated_at = now() WHERE id = $1 AND lease_token = $2::uuid`,
        [item.id, item.lease_token]
      );
      await client.query('COMMIT');
      return null;
    }
    await appendEvent(client, item.tenant_id, item.run_id, 'worker.started', {
      workItemId: item.id, workerId, attempt: item.attempts
    });
    await client.query('COMMIT');
    return item;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function executeDiagnostic(item: WorkItem): Promise<void> {
  const revision = item.payload?.sourceRevision;
  if (typeof revision !== 'string') throw new Error('SOURCE_REVISION_MISSING');
  const evidenceItems: Array<{
    adapter: string; dimension: string; check: string; outcome: string;
    limitations: string[]; sha256: string;
  }> = [];

  if (item.payload.repositoryConnectionId) {
    const connection = await pool.query<{ external_repo_id: string; credential_reference: string }>(
      `SELECT rc.external_repo_id, rc.credential_reference
       FROM repository_connections rc
       JOIN diagnostic_runs dr ON dr.tenant_id = rc.tenant_id AND dr.project_id = rc.project_id
       WHERE rc.tenant_id = $1 AND rc.id = $2 AND dr.id = $3`,
      [item.tenant_id, item.payload.repositoryConnectionId, item.run_id]
    );
    const linked = connection.rows[0];
    if (!linked) throw new Error('REPOSITORY_CONNECTION_NOT_FOUND');
    const installationId = /^github-app-installation:\/\/(\d{1,20})$/.exec(linked.credential_reference)?.[1];
    if (!installationId) throw new Error('INVALID_GITHUB_INSTALLATION_REFERENCE');
    const snapshot = await inspectGitHubRepository({
      repositoryId: linked.external_repo_id,
      installationId,
      pinnedRevision: revision
    });
    evidenceItems.push(createRepositoryInventory(snapshot));
    const syntax = inspectTypeScriptSyntax(snapshot.sourceFiles);
    evidenceItems.push({
      ...syntax,
      sha256: createHash('sha256').update(JSON.stringify(syntax)).digest('hex')
    });
    const semantics = inspectTypeScriptSemantics(snapshot.sourceFiles);
    evidenceItems.push({
      ...semantics,
      sha256: createHash('sha256').update(JSON.stringify(semantics)).digest('hex')
    });
    const dataFlow = inspectControlDataFlow(snapshot.sourceFiles);
    evidenceItems.push({
      ...dataFlow,
      sha256: createHash('sha256').update(JSON.stringify(dataFlow)).digest('hex')
    });
    const concurrency = inspectConcurrencyPatterns(snapshot.sourceFiles);
    evidenceItems.push({
      ...concurrency,
      sha256: createHash('sha256').update(JSON.stringify(concurrency)).digest('hex')
    });
    const resourceLifecycle = inspectResourceLifecycle(snapshot.sourceFiles);
    evidenceItems.push({
      ...resourceLifecycle,
      sha256: createHash('sha256').update(JSON.stringify(resourceLifecycle)).digest('hex')
    });
    const binaryFormats = inspectBinaryFormats(snapshot.binaryFiles);
    evidenceItems.push({
      ...binaryFormats,
      sha256: createHash('sha256').update(JSON.stringify(binaryFormats)).digest('hex')
    });
    evidenceItems.push(inspectDependencyManifests(snapshot.sourceFiles));
    evidenceItems.push(scanForSecretPatterns(snapshot.sourceFiles));
    evidenceItems.push(inspectDependencyReproducibility(snapshot.sourceFiles));
    evidenceItems.push(inspectPipelineHardening(snapshot.sourceFiles));
    evidenceItems.push(inspectRuntimeSecurityPatterns(snapshot.sourceFiles));
    evidenceItems.push(inspectAccessibilitySemantics(snapshot.sourceFiles));
    evidenceItems.push(inspectCryptographyPatterns(snapshot.sourceFiles));
    evidenceItems.push(inspectTemporalPatterns(snapshot.sourceFiles));
  } else {
    evidenceItems.push(inspectRevisionReference({
      runId: item.run_id,
      sourceRevision: revision,
      attempt: item.attempts
    }));
  }

  let supervision: Awaited<ReturnType<typeof superviseDiagnosticEvidence>> | null = null;
  let supervisionError: string | null = null;
  if (modelGateway) {
    try {
      supervision = await superviseDiagnosticEvidence({
        runId: item.run_id,
        sourceRevision: revision,
        evidence: evidenceItems.map(({ adapter, dimension, check, outcome, sha256, limitations }) => ({
          adapter, dimension, check, outcome, sha256, limitations
        })),
        gateway: modelGateway
      });
    } catch (error) {
      supervisionError = error instanceof Error ? error.message.slice(0, 100) : 'SUPERVISION_FAILED';
    }
  }

  const outcome = evidenceItems.some((evidence) => evidence.outcome === 'failed') ? 'failed' : 'succeeded';
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const run = await client.query(
      `UPDATE diagnostic_runs SET status = $3, updated_at = now()
       WHERE tenant_id = $1 AND id = $2 AND status = 'running' RETURNING id`,
      [item.tenant_id, item.run_id, outcome]
    );
    const completed = await client.query(
      `UPDATE work_items SET status = 'completed', lease_owner = NULL, lease_token = NULL,
         lease_expires_at = NULL, updated_at = now()
       WHERE id = $1 AND status = 'leased' AND lease_token = $2::uuid AND lease_expires_at > now()`,
      [item.id, item.lease_token]
    );
    if (!run.rowCount || !completed.rowCount) {
      await client.query('ROLLBACK');
      return;
    }
    const dimensions: Array<{ dimension: string; outcome: string }> = [];
    for (const evidence of evidenceItems) {
      const eventId = await appendEvent(client, item.tenant_id, item.run_id, 'diagnostic.dimension.completed', {
        workItemId: item.id, ...evidence
      });
      await client.query(
        `INSERT INTO evidence_objects (tenant_id, run_id, kind, object_uri, sha256, metadata, payload, payload_canonical, payload_digest_sha256)
         VALUES ($1, $2, 'diagnostic_result', $3, $4, $5::jsonb, $6::jsonb, $7, $8)`,
        [item.tenant_id, item.run_id, `postgres://diagnostic_run_events/${eventId}`, evidence.sha256,
         JSON.stringify({ eventId, adapter: evidence.adapter, dimension: evidence.dimension, check: evidence.check }),
         JSON.stringify(evidence), JSON.stringify(evidence),
         createHash('sha256').update(JSON.stringify(evidence)).digest('hex')]
      );
      dimensions.push({ dimension: evidence.dimension, outcome: evidence.outcome });
    }
    if (supervision) {
      const analysisDigest = createHash('sha256').update(JSON.stringify(supervision)).digest('hex');
      const eventId = await appendEvent(client, item.tenant_id, item.run_id, 'agent.supervision.completed', {
        model: supervision.model,
        plan: supervision.plan,
        outputs: supervision.outputs.map(({ taskId, agentId, output }) => ({ taskId, agentId, output }))
      });
      await client.query(
        `INSERT INTO evidence_objects (tenant_id, run_id, kind, object_uri, sha256, metadata, payload, payload_canonical, payload_digest_sha256)
         VALUES ($1, $2, 'agent_analysis', $3, $4, $5::jsonb, $6::jsonb, $7, $8)`,
        [item.tenant_id, item.run_id, `postgres://diagnostic_run_events/${eventId}`, analysisDigest,
         JSON.stringify({ eventId, provider: supervision.model.provider, model: supervision.model.name, taskCount: supervision.outputs.length }),
         JSON.stringify(supervision), JSON.stringify(supervision),
         createHash('sha256').update(JSON.stringify(supervision)).digest('hex')]
      );
    } else {
      await appendEvent(client, item.tenant_id, item.run_id,
        supervisionError ? 'agent.supervision.failed' : 'agent.supervision.skipped',
        { reason: supervisionError ?? 'MODEL_PROVIDER_NOT_CONFIGURED' });
    }
    await appendEvent(client, item.tenant_id, item.run_id, 'diagnostic.completed', {
      outcome, coverage: dimensions, sourceRevision: revision,
      agentSupervision: supervision ? 'completed' : supervisionError ? 'failed' : 'not_configured'
    });
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}


async function executeSandbox(item: WorkItem): Promise<void> {
  const payload = item.payload;
  const executionId = typeof payload.executionId === 'string' ? payload.executionId : '';
  if (!executionId) throw new Error('SANDBOX_EXECUTION_ID_MISSING');
  const dispatching = await pool.query<{ transitioned: boolean }>(
    `SELECT public.transition_sandbox_dispatch(
       $1::uuid, $2::uuid, ARRAY['prepared','dispatching','unknown']::text[],
       'dispatching', $3::jsonb
     ) AS transitioned`,
    [executionId, item.tenant_id, JSON.stringify({ workItemId: item.id, workerId, attempt: item.attempts })],
  );
  if (!dispatching.rows[0]?.transitioned) throw new Error('SANDBOX_DISPATCH_STATE_CONFLICT');
  const requiredString = (key: string): string => {
    const value = payload[key];
    if (typeof value !== 'string' || value.length === 0) throw new Error('SANDBOX_PAYLOAD_' + key.toUpperCase() + '_MISSING');
    return value;
  };
  const endpoint = process.env.AGENTHUB_SANDBOX_URL ?? '';
  const bearerToken = process.env.AGENTHUB_SANDBOX_TOKEN ?? '';
  const attestationKey = process.env.AGENTHUB_SANDBOX_ATTESTATION_KEY ?? '';
  const imageDigest = process.env.AGENTHUB_SANDBOX_IMAGE_DIGEST ?? '';
  const artifactHosts = (process.env.AGENTHUB_SANDBOX_ARTIFACT_HOSTS ?? '')
    .split(',').map((host) => host.trim().toLowerCase()).filter(Boolean);
  const numberSetting = (name: string, fallback: number): number => {
    const raw = process.env[name];
    return raw === undefined ? fallback : Number(raw);
  };
  const config: SandboxExecutorConfig = {
    endpoint, bearerToken, attestationKey, imageDigest, artifactHosts,
    limits: {
      cpuMillis: numberSetting('AGENTHUB_SANDBOX_CPU_MILLIS', 1000),
      memoryMiB: numberSetting('AGENTHUB_SANDBOX_MEMORY_MIB', 1024),
      pids: numberSetting('AGENTHUB_SANDBOX_PIDS', 64),
      timeoutSeconds: numberSetting('AGENTHUB_SANDBOX_TIMEOUT_SECONDS', 300),
      diskMiB: numberSetting('AGENTHUB_SANDBOX_DISK_MIB', 1024),
    },
  };
  const runResult = await pool.query<{ source_revision: string; status: string }>(
    'SELECT source_revision, status FROM diagnostic_runs WHERE tenant_id = $1 AND id = $2',
    [item.tenant_id, item.run_id],
  );
  const run = runResult.rows[0];
  if (!run || run.status !== 'succeeded') throw new Error('SANDBOX_REQUIRES_SUCCESSFUL_DIAGNOSTIC_RUN');
  if (payload.sourceRevision !== run.source_revision) throw new Error('SANDBOX_SOURCE_REVISION_MISMATCH');
  const operation = requiredString('operation');
  if (operation !== 'test' && operation !== 'build' && operation !== 'lint') throw new Error('SANDBOX_OPERATION_NOT_ALLOWED');
  const request: SandboxExecutionRequest = {
    tenantId: item.tenant_id,
    approvalId: requiredString('approvalId'),
    resourceId: requiredString('resourceId'),
    executionId: requiredString('executionId'),
    workerId,
    sourceRevision: run.source_revision,
    sourceBundleUrl: requiredString('sourceBundleUrl'),
    sourceBundleSha256: requiredString('sourceBundleSha256'),
    imageDigest,
    operation,
  };
  const attestation = await executeApprovedSandbox(request, config, { database: pool });
  const canonical = JSON.stringify(attestation);
  const digest = createHash('sha256').update(canonical).digest('hex');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const completed = await client.query(
      `UPDATE work_items SET status = 'completed', lease_owner = NULL, lease_token = NULL,
         lease_expires_at = NULL, updated_at = now()
       WHERE id = $1 AND status = 'leased' AND lease_token = $2::uuid AND lease_expires_at > now()`,
      [item.id, item.lease_token],
    );
    if (!completed.rowCount) {
      await client.query('ROLLBACK');
      return;
    }
    const eventId = await appendEvent(client, item.tenant_id, item.run_id, 'sandbox.execution.attested', {
      workItemId: item.id,
      executionId: attestation.executionId,
      approvalId: attestation.approvalId,
      executionDigest: attestation.executionDigest,
      operation: attestation.operation,
      exitCode: attestation.exitCode,
      imageDigest: attestation.imageDigest,
      sourceRevision: attestation.sourceRevision,
      stdoutSha256: attestation.stdoutSha256,
      stderrSha256: attestation.stderrSha256,
      sandboxProfile: attestation.sandboxProfile,
    });
    await client.query(
      `INSERT INTO evidence_objects
        (tenant_id, run_id, kind, object_uri, sha256, metadata, payload, payload_canonical, payload_digest_sha256)
       VALUES ($1, $2, 'sandbox_attestation', $3, $4, $5::jsonb, $6::jsonb, $7, $8)
       ON CONFLICT (tenant_id,kind,object_uri) WHERE kind='sandbox_attestation' DO NOTHING`,
      [item.tenant_id, item.run_id, 'agenthub://sandbox-executions/' + attestation.executionId,
        digest, JSON.stringify({ eventId, executionId: attestation.executionId, operation: attestation.operation }),
        canonical, canonical, digest],
    );
    const stored = await client.query<{ sha256: string }>(
      `SELECT sha256 FROM evidence_objects
       WHERE tenant_id=$1 AND kind='sandbox_attestation' AND object_uri=$2`,
      [item.tenant_id,'agenthub://sandbox-executions/'+attestation.executionId]
    );
    if (stored.rows[0]?.sha256 !== digest) throw new Error('SANDBOX_RECEIPT_IDEMPOTENCY_CONFLICT');
    const transitioned = await client.query<{ transitioned: boolean }>(
      `SELECT public.transition_sandbox_dispatch(
         $1::uuid, $2::uuid, ARRAY['dispatching','unknown']::text[],
         'completed', $3::jsonb
       ) AS transitioned`,
      [attestation.executionId, item.tenant_id, JSON.stringify({ attestationDigest: digest, exitCode: attestation.exitCode })],
    );
    if (!transitioned.rows[0]?.transitioned) {
      const current = await client.query(
        'SELECT state,attestation_digest FROM sandbox_execution_dispatches WHERE tenant_id=$1 AND execution_id=$2',
        [item.tenant_id,attestation.executionId]
      );
      if (current.rows[0]?.state !== 'completed' || current.rows[0]?.attestation_digest !== digest) {
        throw new Error('SANDBOX_DISPATCH_COMPLETION_CONFLICT');
      }
    } else {
      await appendEvent(client, item.tenant_id, item.run_id, 'sandbox.execution.completed', {
        executionId: attestation.executionId,
        outcome: attestation.exitCode === 0 ? 'passed' : 'failed',
        exitCode: attestation.exitCode,
        evidenceDigest: digest,
      });
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}


async function executeRepositoryPatch(item: WorkItem): Promise<void> {
  const payload = item.payload;
  const required = (key: string): string => {
    const value = payload[key];
    if (typeof value !== 'string' || !value) throw new Error('PATCH_PAYLOAD_' + key.toUpperCase() + '_MISSING');
    return value;
  };
  const executionId = required('executionId');
  const approvalId = required('approvalId');
  const resourceId = required('resourceId');
  const connectionId = required('repositoryConnectionId');
  const repositoryId = required('repositoryId');
  const installationId = required('installationId');
  const baseCommitSha = required('baseCommitSha');
  const patchDigest = required('patchDigest');
  if (!/^[a-f0-9-]{36}$/.test(executionId) || !/^[a-f0-9]{40}$/.test(baseCommitSha)
    || !/^[a-f0-9]{64}$/.test(patchDigest)) throw new Error('PATCH_IMMUTABLE_BINDING_INVALID');
  const files = validateRepositoryPatchFiles(payload.files);
  const canonical = JSON.stringify({
    tenantId: item.tenant_id, repositoryConnectionId: connectionId,
    baseCommitSha, files
  });
  const actualDigest = createHash('sha256').update(canonical).digest('hex');
  if (actualDigest !== patchDigest) throw new Error('PATCH_DIGEST_MISMATCH');

  const linked = await pool.query<{ external_repo_id: string; provider: string; credential_reference: string; source_revision: string; run_status: string }>(
    `SELECT rc.external_repo_id, rc.provider, rc.credential_reference, dr.source_revision, dr.status AS run_status
     FROM repository_connections rc
     JOIN diagnostic_runs dr ON dr.tenant_id=rc.tenant_id AND dr.project_id=rc.project_id
     WHERE rc.tenant_id=$1 AND rc.id=$2 AND dr.id=$3`,
    [item.tenant_id, connectionId, item.run_id]
  );
  const repository = linked.rows[0];
  if (!repository || repository.provider !== 'github' || repository.run_status !== 'succeeded' || repository.source_revision !== baseCommitSha
    || repository.external_repo_id !== repositoryId
    || repository.credential_reference !== `github-app-installation://${installationId}`) {
    throw new Error('PATCH_REPOSITORY_OR_BASE_REVISION_MISMATCH');
  }
  const transitioned = await pool.query<{ transitioned: boolean }>(
    `SELECT public.transition_repository_patch_execution(
       $1::uuid,$2::uuid,ARRAY['prepared','applying','unknown']::text[],'applying',$3::jsonb
     ) AS transitioned`,
    [executionId,item.tenant_id,JSON.stringify({ workItemId:item.id,workerId,attempt:item.attempts,patchDigest })]
  );
  if (!transitioned.rows[0]?.transitioned) throw new Error('PATCH_EXECUTION_STATE_CONFLICT');
  const { consumeApprovalGrant } = await import('./approval-grants.js');
  const consumed = await consumeApprovalGrant(pool, {
    tenantId: item.tenant_id, approvalId, action: 'repository_write',
    resourceId, executionId, executionDigest: patchDigest, workerId
  });
  if (!consumed) throw new Error('PATCH_APPROVAL_DENIED');
  const result = await applyApprovedRepositoryPatch({
    repositoryId, installationId, baseCommitSha, executionId, patchDigest, files
  });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const completed = await client.query(
      `UPDATE work_items SET status='completed',lease_owner=NULL,lease_token=NULL,
       lease_expires_at=NULL,updated_at=now()
       WHERE id=$1 AND status='leased' AND lease_token=$2::uuid AND lease_expires_at>now()`,
      [item.id,item.lease_token]
    );
    if (!completed.rowCount) { await client.query('ROLLBACK'); return; }
    const eventId = await appendEvent(client,item.tenant_id,item.run_id,'repository.patch.proposed',{
      executionId,branchName:result.branchName,commitSha:result.commitSha,
      baseCommitSha,patchDigest,changedFiles:result.changedFiles,merged:false
    });
    const evidence = {
      adapter:'approved-github-patch-proposer',dimension:'CROSS_CUTTING_REPOSITORY_MUTATION',
      check:'approved_patch_branch_creation',outcome:'passed',
      executionId,branchName:result.branchName,commitSha:result.commitSha,baseCommitSha,
      patchDigest,changedFiles:result.changedFiles,merged:false,
      limitations:['Creates a proposal branch only; it never merges or deploys.','No repository code, hooks, package scripts or tests are executed by this worker.'],
      eventId
    };
    const evidenceDigest=createHash('sha256').update(JSON.stringify(evidence)).digest('hex');
    await client.query(
      `INSERT INTO evidence_objects
       (tenant_id,run_id,kind,object_uri,sha256,metadata,payload,payload_canonical,payload_digest_sha256)
       VALUES($1,$2,'repository_patch',$3,$4,$5::jsonb,$6::jsonb,$7,$8)`,
      [item.tenant_id,item.run_id,`https://github.com/${result.repositoryFullName}/tree/${result.branchName}`,
       evidenceDigest,JSON.stringify({eventId,executionId,branchName:result.branchName,commitSha:result.commitSha}),
       JSON.stringify(evidence),JSON.stringify(evidence),evidenceDigest]
    );
    const state = await client.query<{ transitioned:boolean }>(
      `SELECT public.transition_repository_patch_execution(
        $1::uuid,$2::uuid,ARRAY['applying']::text[],'completed',$3::jsonb
      ) AS transitioned`,
      [executionId,item.tenant_id,JSON.stringify({commitSha:result.commitSha,branchName:result.branchName})]
    );
    if (!state.rows[0]?.transitioned) throw new Error('PATCH_COMPLETION_STATE_CONFLICT');
    await appendEvent(client,item.tenant_id,item.run_id,'repository.patch.completed',{
      executionId,branchName:result.branchName,commitSha:result.commitSha,merged:false,evidenceDigest
    });
    await client.query('COMMIT');
  } catch(error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
}

async function execute(item: WorkItem): Promise<void> {
  const heartbeatMs = Math.max(5_000, Math.floor(leaseSeconds * 1_000 / 3));
  const heartbeat = setInterval(() => {
    void pool.query(
      `UPDATE work_items
       SET lease_expires_at = now() + ($3::text || ' seconds')::interval, updated_at = now()
       WHERE id = $1 AND status = 'leased' AND lease_token = $2::uuid
         AND lease_expires_at > now()`,
      [item.id, item.lease_token, leaseSeconds]
    ).then((result) => {
      if (result.rowCount !== 1) {
        process.stderr.write(JSON.stringify({ level: 'warn', event: 'worker.lease_lost', workItemId: item.id }) + '\n');
      }
    }).catch((error: unknown) => {
      process.stderr.write(JSON.stringify({
        level: 'error',
        event: 'worker.lease_heartbeat_failed',
        workItemId: item.id,
        message: error instanceof Error ? error.message : 'UNKNOWN'
      }) + '\n');
    });
  }, heartbeatMs);
  heartbeat.unref();
  try {
    if (item.kind === 'sandbox_execute') await executeSandbox(item);
    else if (item.kind === 'repository_patch') await executeRepositoryPatch(item);
    else await executeDiagnostic(item);
  } finally {
    clearInterval(heartbeat);
  }
}

async function retry(item: WorkItem, error: unknown): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Fence every retry-side mutation behind the current, unexpired lease.
    // A stale worker must not alter dispatch state after another worker can reclaim the job.
    const ownership = await client.query(
      `SELECT id FROM work_items
       WHERE id = $1 AND status = 'leased' AND lease_token = $2::uuid
         AND lease_expires_at > now()
       FOR UPDATE`,
      [item.id, item.lease_token]
    );
    if (!ownership.rowCount) {
      await client.query('COMMIT');
      return;
    }
    const code = error instanceof Error ? error.message.slice(0, 100) : 'WORKER_EXECUTION_ERROR';
    if (item.kind === 'sandbox_execute' && typeof item.payload.executionId === 'string') {
      const uncertain = code.includes('GRANT_CONSUMED');
      await client.query(
        `SELECT public.transition_sandbox_dispatch(
           $1::uuid, $2::uuid, $3::text[], $4::text, $5::jsonb
         )`,
        [
          item.payload.executionId, item.tenant_id,
          uncertain ? ['dispatching','unknown'] : ['prepared','dispatching','unknown'],
          uncertain ? 'unknown' : 'failed',
          JSON.stringify({ errorCode: code, workItemId: item.id, attempt: item.attempts }),
        ],
      );
    }
    const delay = Math.min(300, 2 ** Math.min(item.attempts, 8));
    const terminalPatchError = item.kind === 'repository_patch'
      && ['PATCH_APPROVAL_DENIED','PATCH_DIGEST_MISMATCH','PATCH_IMMUTABLE_BINDING_INVALID',
          'PATCH_REPOSITORY_OR_BASE_REVISION_MISMATCH','PATCH_FILE_PATH_OR_CONTENT_REJECTED']
        .some(marker => code.includes(marker));
    const result = await client.query<{ status: string }>(
      `UPDATE work_items SET status = CASE WHEN attempts >= max_attempts OR $5::boolean THEN 'dead_letter' ELSE 'queued' END,
         available_at = now() + ($3::text || ' seconds')::interval,
         lease_owner = NULL, lease_token = NULL, lease_expires_at = NULL,
         last_error_code = $4, updated_at = now()
       WHERE id = $1 AND status = 'leased' AND lease_token = $2::uuid
         AND lease_expires_at > now() RETURNING status`,
      [item.id, item.lease_token, delay, code, terminalPatchError]
    );
    if (result.rows[0]?.status === 'dead_letter') {
      await client.query(
        `UPDATE diagnostic_runs SET status = 'failed', updated_at = now()
         WHERE tenant_id = $1 AND id = $2 AND status IN ('queued','running')`,
        [item.tenant_id, item.run_id]
      );
    }
    if (result.rows[0]?.status === 'dead_letter' && item.kind === 'repository_patch'
      && typeof item.payload.executionId === 'string') {
      const patchState = await client.query<{ state: string }>(
        'SELECT state FROM repository_patch_executions WHERE tenant_id=$1 AND execution_id=$2',
        [item.tenant_id,item.payload.executionId]
      );
      const currentState = patchState.rows[0]?.state;
      if (currentState === 'prepared' || currentState === 'applying' || currentState === 'unknown') {
        const terminal = terminalPatchError || currentState === 'prepared';
        await client.query(
          `SELECT public.transition_repository_patch_execution(
            $1::uuid,$2::uuid,$3::text[],$4::text,$5::jsonb
          )`,
          [
            item.payload.executionId,item.tenant_id,[currentState],
            terminal ? 'failed' : 'unknown',
            JSON.stringify({ errorCode:code, workItemId:item.id, attempt:item.attempts })
          ]
        );
      }
    }
    if (result.rows[0]?.status === 'dead_letter') {
      await appendEvent(client, item.tenant_id, item.run_id, 'worker.dead_letter', {
        workItemId: item.id, errorCode: code, reason: 'MAX_ATTEMPTS_EXCEEDED'
      });
    } else if (result.rows[0]?.status === 'queued') {
      await appendEvent(client, item.tenant_id, item.run_id, 'worker.retry_scheduled', {
        workItemId: item.id, errorCode: code, retryDelaySeconds: delay
      });
    }
    await client.query('COMMIT');
  } catch (retryError) {
    await client.query('ROLLBACK');
    throw retryError;
  } finally {
    client.release();
  }
}

async function sleep(ms: number) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}


function sandboxExecutorConfig(): SandboxExecutorConfig {
  const numberSetting = (name: string, fallback: number): number => {
    const raw = process.env[name];
    return raw === undefined ? fallback : Number(raw);
  };
  return {
    endpoint: process.env.AGENTHUB_SANDBOX_URL ?? '',
    bearerToken: process.env.AGENTHUB_SANDBOX_TOKEN ?? '',
    attestationKey: process.env.AGENTHUB_SANDBOX_ATTESTATION_KEY ?? '',
    imageDigest: process.env.AGENTHUB_SANDBOX_IMAGE_DIGEST ?? '',
    artifactHosts: (process.env.AGENTHUB_SANDBOX_ARTIFACT_HOSTS ?? '')
      .split(',').map((host) => host.trim().toLowerCase()).filter(Boolean),
    limits: {
      cpuMillis: numberSetting('AGENTHUB_SANDBOX_CPU_MILLIS', 1000),
      memoryMiB: numberSetting('AGENTHUB_SANDBOX_MEMORY_MIB', 1024),
      pids: numberSetting('AGENTHUB_SANDBOX_PIDS', 64),
      timeoutSeconds: numberSetting('AGENTHUB_SANDBOX_TIMEOUT_SECONDS', 300),
      diskMiB: numberSetting('AGENTHUB_SANDBOX_DISK_MIB', 1024),
    },
  };
}

/**
 * Reconcile remote runner state independently of queue leases. This is GET-only:
 * it never redispatches an execution whose outcome is uncertain.
 */
async function reconcileSandboxDispatches(): Promise<void> {
  const config = sandboxExecutorConfig();
  if (!config.endpoint || !config.bearerToken || !config.attestationKey || !config.imageDigest || !config.artifactHosts.length) return;
  const due = await pool.query<{
    execution_id: string; tenant_id: string; run_id: string; work_item_id: string;
    payload: Record<string, unknown>; source_revision: string;
  }>(
    `SELECT d.execution_id, d.tenant_id, d.run_id, d.work_item_id,
            w.payload, dr.source_revision
     FROM sandbox_execution_dispatches d
     JOIN work_items w ON w.id=d.work_item_id AND w.tenant_id=d.tenant_id
     JOIN diagnostic_runs dr ON dr.id=d.run_id AND dr.tenant_id=d.tenant_id
     WHERE d.state IN ('dispatching','unknown')
       AND (d.last_reconciled_at IS NULL OR d.last_reconciled_at < now() - interval '15 seconds')
     ORDER BY d.last_transition_at ASC
     LIMIT 20`
  );
  for (const row of due.rows) {
    const payload = row.payload;
    const required = (key: string): string => {
      const value = payload[key];
      if (typeof value !== 'string' || !value) throw new Error('SANDBOX_RECONCILIATION_PAYLOAD_INVALID');
      return value;
    };
    try {
      const request: SandboxExecutionRequest = {
        tenantId: row.tenant_id,
        approvalId: required('approvalId'),
        resourceId: required('resourceId'),
        executionId: row.execution_id,
        workerId: 'agenthub-reconciler',
        sourceRevision: row.source_revision,
        sourceBundleUrl: required('sourceBundleUrl'),
        sourceBundleSha256: required('sourceBundleSha256'),
        imageDigest: config.imageDigest,
        operation: required('operation') as SandboxExecutionRequest['operation'],
      };
      const remote = await reconcileSandboxExecution(request, config);
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        if (remote.state === 'completed') {
          const canonical = JSON.stringify(remote.attestation);
          const digest = createHash('sha256').update(canonical).digest('hex');
          await client.query(
            `INSERT INTO evidence_objects
              (tenant_id,run_id,kind,object_uri,sha256,metadata,payload,payload_canonical,payload_digest_sha256)
             VALUES($1,$2,'sandbox_attestation',$3,$4,$5::jsonb,$6::jsonb,$7,$8)
             ON CONFLICT (tenant_id,kind,object_uri) WHERE kind='sandbox_attestation' DO NOTHING`,
            [row.tenant_id,row.run_id,'agenthub://sandbox-executions/'+row.execution_id,
              digest,JSON.stringify({executionId:row.execution_id,reconciled:true}),
              canonical,canonical,digest]
          );
          const stored = await client.query<{ sha256: string }>(
            `SELECT sha256 FROM evidence_objects
             WHERE tenant_id=$1 AND kind='sandbox_attestation' AND object_uri=$2`,
            [row.tenant_id,'agenthub://sandbox-executions/'+row.execution_id]
          );
          if (stored.rows[0]?.sha256 !== digest) throw new Error('SANDBOX_RECEIPT_IDEMPOTENCY_CONFLICT');
          const transition = await client.query<{ transitioned: boolean }>(
            `SELECT public.transition_sandbox_dispatch(
              $1::uuid,$2::uuid,ARRAY['dispatching','unknown']::text[],'completed',$3::jsonb
            ) AS transitioned`,
            [row.execution_id,row.tenant_id,JSON.stringify({attestationDigest:digest,reconciled:true})]
          );
          if (!transition.rows[0]?.transitioned) {
            const current = await client.query(
              'SELECT state,attestation_digest FROM sandbox_execution_dispatches WHERE tenant_id=$1 AND execution_id=$2',
              [row.tenant_id,row.execution_id]
            );
            if (current.rows[0]?.state !== 'completed' || current.rows[0]?.attestation_digest !== digest) {
              throw new Error('SANDBOX_RECONCILIATION_STATE_CONFLICT');
            }
          } else {
            await appendEvent(client,row.tenant_id,row.run_id,'sandbox.execution.recovered',{
              executionId:row.execution_id,evidenceDigest:digest,exitCode:remote.attestation.exitCode
            });
          }
          const queueClosed = await client.query(
            `UPDATE work_items
             SET status='completed',lease_owner=NULL,lease_token=NULL,lease_expires_at=NULL,
                 last_error_code=NULL,updated_at=now()
             WHERE id=$1 AND tenant_id=$2
               AND (status IN ('queued','dead_letter')
                 OR (status='leased' AND lease_expires_at <= now()))`,
            [row.work_item_id,row.tenant_id]
          );
          if (queueClosed.rowCount) {
            await appendEvent(client,row.tenant_id,row.run_id,'worker.reconciled_completed',{
              workItemId:row.work_item_id,executionId:row.execution_id,evidenceDigest:digest
            });
          }
          await client.query(
            `UPDATE sandbox_execution_dispatches
             SET reconciliation_attempts=reconciliation_attempts+1,last_reconciled_at=now(),
                 last_remote_state='completed',reconciliation_error_code=NULL,updated_at=now()
             WHERE tenant_id=$1 AND execution_id=$2`,
            [row.tenant_id,row.execution_id]
          );
        } else {
          await client.query(
            `UPDATE sandbox_execution_dispatches
             SET reconciliation_attempts=reconciliation_attempts+1,last_reconciled_at=now(),
                 last_remote_state=$3,reconciliation_error_code=$4,updated_at=now()
             WHERE tenant_id=$1 AND execution_id=$2 AND state IN ('dispatching','unknown')`,
            [row.tenant_id,row.execution_id,remote.state,
              remote.state === 'not_found' ? 'RUNNER_RECORD_NOT_FOUND_NO_REDISPATCH' : null]
          );
        }
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally { client.release(); }
    } catch (error) {
      await pool.query(
        `UPDATE sandbox_execution_dispatches
         SET reconciliation_attempts=reconciliation_attempts+1,last_reconciled_at=now(),
             reconciliation_error_code=$3,updated_at=now()
         WHERE tenant_id=$1 AND execution_id=$2 AND state IN ('dispatching','unknown')`,
        [row.tenant_id,row.execution_id,error instanceof Error ? error.message.slice(0,100) : 'RECONCILIATION_FAILED']
      );
      console.error(JSON.stringify({event:'sandbox.reconciliation_failed',executionId:row.execution_id}));
    }
  }
}

async function main() {
  console.info(JSON.stringify({ event: 'worker.started', workerId, pollMs, leaseSeconds }));
  let nextReconciliationAt = 0;
  while (!stopping) {
    if (Date.now() >= nextReconciliationAt) {
      nextReconciliationAt = Date.now() + 15_000;
      try { await reconcileSandboxDispatches(); }
      catch { console.error(JSON.stringify({event:'sandbox.reconciliation_poll_failed',workerId})); }
    }
    try {
      const item = await claim();
      if (!item) {
        await sleep(pollMs);
        continue;
      }
      try {
        await execute(item);
      } catch (error) {
        console.error(JSON.stringify({ event: 'worker.execution_error', workItemId: item.id }));
        await retry(item, error);
      }
    } catch {
      console.error(JSON.stringify({ event: 'worker.poll_error', workerId }));
      await sleep(Math.min(pollMs * 5, 10_000));
    }
  }
  await pool.end();
  console.info(JSON.stringify({ event: 'worker.stopped', workerId }));
}

process.once('SIGINT', () => { stopping = true; });
process.once('SIGTERM', () => { stopping = true; });
void main().catch(async () => {
  console.error('WORKER_FATAL');
  await pool.end();
  process.exitCode = 1;
});
