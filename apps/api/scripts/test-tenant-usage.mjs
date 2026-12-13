import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

const { Pool } = pg;
const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error('DATABASE_URL_REQUIRED');
const pool = new Pool({ connectionString, max: 8 });
const tenantId = randomUUID();
const projectId = randomUUID();
const schedulerTenantId = randomUUID();
const schedulerProjectId = randomUUID();

async function createRun(ownerTenant, ownerProject) {
  const id = randomUUID();
  await pool.query(
    "INSERT INTO diagnostic_runs (id, tenant_id, project_id, source_revision, status, policy_version) VALUES ($1,$2,$3,$4,'queued','usage-test-v1')",
    [id, ownerTenant, ownerProject, 'a'.repeat(40)],
  );
  return id;
}

async function enqueue(ownerTenant, runId, availableAt) {
  await pool.query(
    "INSERT INTO work_items(tenant_id,run_id,kind,status,payload,available_at) VALUES ($1,$2,'diagnostic_run','queued','{}'::jsonb,$3)",
    [ownerTenant,runId,availableAt],
  );
}

try {
  await pool.query('INSERT INTO tenants(id,name) VALUES ($1,$2),($3,$4)', [
    tenantId,'usage-integration',schedulerTenantId,'scheduler-integration',
  ]);
  await pool.query('INSERT INTO projects(id,tenant_id,name) VALUES ($1,$2,$3),($4,$5,$6)', [
    projectId,tenantId,'usage-integration',schedulerProjectId,schedulerTenantId,'scheduler-integration',
  ]);
  const defaultPlan = await pool.query('SELECT plan_code FROM tenant_plan_assignments WHERE tenant_id=$1',[tenantId]);
  assert.equal(defaultPlan.rows[0].plan_code,'starter','new tenants must receive the default plan');

  await pool.query("UPDATE plan_catalog SET max_runs_per_month=1, max_queued_jobs=10 WHERE plan_code='starter'");
  const firstRun = await createRun(tenantId,projectId);
  const secondRun = await createRun(tenantId,projectId);
  const thirdRun = await createRun(tenantId,projectId);

  const concurrent = await Promise.all([
    pool.query('SELECT * FROM public.reserve_diagnostic_run_usage($1,$2)', [tenantId,firstRun]),
    pool.query('SELECT * FROM public.reserve_diagnostic_run_usage($1,$2)', [tenantId,secondRun]),
  ]);
  const allowed = concurrent.filter(result => result.rows[0].allowed);
  const denied = concurrent.filter(result => !result.rows[0].allowed);
  assert.equal(allowed.length,1,'concurrent reservations must not exceed monthly quota');
  assert.equal(denied.length,1);
  assert.equal(denied[0].rows[0].reason,'MONTHLY_RUN_QUOTA_EXCEEDED');

  const winningRun = concurrent[0].rows[0].allowed ? firstRun : secondRun;
  const replay = await pool.query('SELECT * FROM public.reserve_diagnostic_run_usage($1,$2)',[tenantId,winningRun]);
  assert.equal(replay.rows[0].allowed,true);
  assert.equal(replay.rows[0].reason,'ALREADY_RESERVED');
  const usage = await pool.query('SELECT accepted_diagnostic_runs FROM tenant_usage_periods WHERE tenant_id=$1',[tenantId]);
  assert.equal(usage.rows[0].accepted_diagnostic_runs,1);
  const events = await pool.query(
    "SELECT count(*)::int AS count FROM tenant_usage_events WHERE tenant_id=$1 AND event_type='diagnostic_run.accepted'",
    [tenantId],
  );
  assert.equal(events.rows[0].count,1);

  await pool.query("UPDATE plan_catalog SET max_runs_per_month=100, max_queued_jobs=1 WHERE plan_code='starter'");
  await enqueue(tenantId,winningRun,new Date(Date.now()-10000).toISOString());
  const queueLimited = await pool.query('SELECT * FROM public.reserve_diagnostic_run_usage($1,$2)',[tenantId,thirdRun]);
  assert.equal(queueLimited.rows[0].allowed,false);
  assert.equal(queueLimited.rows[0].reason,'TENANT_QUEUE_LIMIT_EXCEEDED');
  await assert.rejects(
    enqueue(tenantId,thirdRun,new Date().toISOString()),
    /TENANT_QUEUE_LIMIT_EXCEEDED/,
    'database trigger must enforce queue cap for every work-item producer',
  );

  // Exercise the database scheduler, including serialized tenant claims and
  // per-plan concurrency ceilings. Starter is limited to one active job;
  // Growth can run three concurrently and receives twice the scheduling weight.
  await pool.query("UPDATE plan_catalog SET max_runs_per_month=100, max_queued_jobs=10, max_concurrent_jobs=1, queue_weight=1 WHERE plan_code='starter'");
  await pool.query("UPDATE plan_catalog SET max_runs_per_month=1000, max_queued_jobs=50, max_concurrent_jobs=3, queue_weight=2 WHERE plan_code='growth'");
  await pool.query('UPDATE tenant_plan_assignments SET plan_code=\'growth\' WHERE tenant_id=$1',[schedulerTenantId]);

  const starterRuns = await Promise.all([
    createRun(tenantId,projectId),createRun(tenantId,projectId),
  ]);
  const growthRuns = await Promise.all([
    createRun(schedulerTenantId,schedulerProjectId),createRun(schedulerTenantId,schedulerProjectId),
    createRun(schedulerTenantId,schedulerProjectId),createRun(schedulerTenantId,schedulerProjectId),
  ]);
  for (const runId of starterRuns) await enqueue(tenantId,runId,new Date(Date.now()-5000).toISOString());
  for (const runId of growthRuns) await enqueue(schedulerTenantId,runId,new Date().toISOString());

  const claims = [];
  for (let index=0; index<5; index++) {
    const result = await pool.query("SELECT * FROM public.claim_fair_work_item('ci-worker',60)");
    claims.push(result.rows[0] ?? null);
  }
  assert.equal(claims[0]?.tenant_id,tenantId,'oldest eligible tenant should win equal-share tie');
  assert.equal(claims[1]?.tenant_id,schedulerTenantId,'tenant at concurrency cap must yield to another tenant');
  assert.equal(claims[2]?.tenant_id,schedulerTenantId);
  assert.equal(claims[3]?.tenant_id,schedulerTenantId);
  assert.equal(claims[4],null,'neither tenant may exceed its configured concurrency ceiling');

  process.stdout.write('Tenant usage and fair scheduling integration passed: default plan, atomic monthly quota, idempotent ledger, all-producer queue cap, serialized fair claims and per-tenant concurrency ceilings.\\n');
} finally {
  await pool.query("UPDATE plan_catalog SET max_runs_per_month=100, max_queued_jobs=10, max_concurrent_jobs=1, queue_weight=1 WHERE plan_code='starter'").catch(() => undefined);
  await pool.query("UPDATE plan_catalog SET max_runs_per_month=1000, max_queued_jobs=50, max_concurrent_jobs=3, queue_weight=2 WHERE plan_code='growth'").catch(() => undefined);
  await pool.query('DELETE FROM tenants WHERE id=$1 OR id=$2',[tenantId,schedulerTenantId]).catch(() => undefined);
  await pool.end();
}
