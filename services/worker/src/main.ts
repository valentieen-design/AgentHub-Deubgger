import { hostname } from 'node:os';
import { randomUUID, createHash } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import { inspectRevisionReference } from './diagnostic-handler.js';
import { inspectGitHubRepository } from './github-app.js';
import { createRepositoryInventory } from './repository-diagnostic.js';
import { inspectTypeScriptSyntax } from './typescript-syntax.js';
import { inspectDependencyManifests } from './dependency-manifest.js';
import { scanForSecretPatterns } from './secret-scan.js';
import { inspectDependencyReproducibility } from './dependency-reproducibility.js';
import { inspectPipelineHardening } from './pipeline-hardening.js';
import { inspectRuntimeSecurityPatterns } from './runtime-security.js';
import { inspectAccessibilitySemantics } from './accessibility-audit.js';
import { createConfiguredModelGateway } from '@agenthub/agent-runtime/model-gateway';
import { superviseDiagnosticEvidence } from './agent-supervision.js';

interface WorkItem {
  id: string;
  tenant_id: string;
  run_id: string;
  payload: { sourceRevision?: unknown; repositoryConnectionId?: string };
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
    const exhausted = await client.query<{ id: string; tenant_id: string; run_id: string }>(
      `UPDATE work_items SET status = 'dead_letter', lease_owner = NULL, lease_token = NULL,
         lease_expires_at = NULL, last_error_code = COALESCE(last_error_code, 'LEASE_EXPIRED_MAX_ATTEMPTS'),
         updated_at = now()
       WHERE status = 'leased' AND lease_expires_at < now() AND attempts >= max_attempts
       RETURNING id, tenant_id, run_id`
    );
    for (const expired of exhausted.rows) {
      await client.query(
        `UPDATE diagnostic_runs SET status = 'failed', updated_at = now()
         WHERE tenant_id = $1 AND id = $2 AND status IN ('queued','running')`,
        [expired.tenant_id, expired.run_id]
      );
      await appendEvent(client, expired.tenant_id, expired.run_id, 'worker.dead_letter', {
        workItemId: expired.id, reason: 'LEASE_EXPIRED_MAX_ATTEMPTS'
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
       RETURNING item.id, item.tenant_id, item.run_id, item.payload, item.attempts, item.lease_token`,
      [workerId, leaseSeconds]
    );
    const item = result.rows[0];
    if (!item) {
      await client.query('COMMIT');
      return null;
    }
    const run = await client.query(
      `UPDATE diagnostic_runs SET status = 'running', updated_at = now()
       WHERE tenant_id = $1 AND id = $2 AND status IN ('queued','running') RETURNING id`,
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
    evidenceItems.push(inspectDependencyManifests(snapshot.sourceFiles));
    evidenceItems.push(scanForSecretPatterns(snapshot.sourceFiles));
    evidenceItems.push(inspectDependencyReproducibility(snapshot.sourceFiles));
    evidenceItems.push(inspectPipelineHardening(snapshot.sourceFiles));
    evidenceItems.push(inspectRuntimeSecurityPatterns(snapshot.sourceFiles));
    evidenceItems.push(inspectAccessibilitySemantics(snapshot.sourceFiles));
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
    await executeDiagnostic(item);
  } finally {
    clearInterval(heartbeat);
  }
}

async function retry(item: WorkItem, error: unknown): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const code = error instanceof Error ? error.message.slice(0, 100) : 'WORKER_EXECUTION_ERROR';
    const delay = Math.min(300, 2 ** Math.min(item.attempts, 8));
    const result = await client.query<{ status: string }>(
      `UPDATE work_items SET status = CASE WHEN attempts >= max_attempts THEN 'dead_letter' ELSE 'queued' END,
         available_at = now() + ($3::text || ' seconds')::interval,
         lease_owner = NULL, lease_token = NULL, lease_expires_at = NULL,
         last_error_code = $4, updated_at = now()
       WHERE id = $1 AND status = 'leased' AND lease_token = $2::uuid RETURNING status`,
      [item.id, item.lease_token, delay, code]
    );
    if (result.rows[0]?.status === 'dead_letter') {
      await client.query(
        `UPDATE diagnostic_runs SET status = 'failed', updated_at = now()
         WHERE tenant_id = $1 AND id = $2 AND status IN ('queued','running')`,
        [item.tenant_id, item.run_id]
      );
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

async function main() {
  console.info(JSON.stringify({ event: 'worker.started', workerId, pollMs, leaseSeconds }));
  while (!stopping) {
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
