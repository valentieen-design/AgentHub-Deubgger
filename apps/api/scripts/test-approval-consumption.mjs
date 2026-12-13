import assert from 'node:assert/strict';
import { Pool } from 'pg';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error('DATABASE_URL is required');
const pool = new Pool({ connectionString, max: 6, application_name: 'agenthub-postgres-integration-test' });
const tenantId = '11111111-1111-4111-8111-111111111111';
const requesterId = '22222222-2222-4222-8222-222222222222';
const approverId = '33333333-3333-4333-8333-333333333333';
const workerId = 'integration-worker';
const digest = 'a'.repeat(64);
const resourceId = 'project:44444444-4444-4444-8444-444444444444';
const otherTenantId = '88888888-8888-4888-8888-888888888888';
const projectId = '99999999-9999-4999-8999-999999999999';
const otherProjectId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

async function createApproval(status, expiresAt, action = 'sandbox_execute', resource = resourceId) {
  const result = await pool.query([
    'INSERT INTO governance_approvals',
    '  (tenant_id, requested_by, decided_by, action, resource_id, reason, status, expires_at, decided_at)',
    "VALUES ($1, $2, $3, $4, $5, 'Integration test approval reason', $6, $7,",
    "  CASE WHEN $6 = 'pending' THEN NULL ELSE now() END)",
    'RETURNING id'
  ].join('\n'), [tenantId, requesterId, status === 'pending' ? null : approverId, action, resource, status, expiresAt]);
  return result.rows[0].id;
}

async function consume(approvalId, overrides = {}) {
  const result = await pool.query(
    'SELECT public.consume_governance_approval($1,$2,$3,$4,$5,$6,$7) AS consumed',
    [
      tenantId, approvalId, overrides.action ?? 'sandbox_execute',
      overrides.resourceId ?? resourceId,
      overrides.executionId ?? '55555555-5555-4555-8555-555555555555',
      overrides.executionDigest ?? digest, workerId
    ]
  );
  return result.rows[0].consumed;
}

try {
  await pool.query([
    'DO $$ BEGIN',
    "  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'agenthub_worker') THEN",
    '    CREATE ROLE agenthub_worker LOGIN BYPASSRLS;',
    '  END IF;',
    'END $$'
  ].join('\n'));
  await pool.query('GRANT EXECUTE ON FUNCTION public.consume_governance_approval(uuid, uuid, text, text, uuid, text, text) TO agenthub_worker');

  const permissions = await pool.query([
    'SELECT',
    "  has_function_privilege('agenthub_worker', 'public.consume_governance_approval(uuid,uuid,text,text,uuid,text,text)', 'EXECUTE') AS can_consume,",
    "  has_table_privilege('agenthub_worker', 'public.governance_approvals', 'SELECT') AS can_read_approvals,",
    "  has_table_privilege('agenthub_worker', 'public.governance_approvals', 'UPDATE') AS can_update_approvals"
  ].join('\n'));
  assert.equal(permissions.rows[0].can_consume, true, 'worker must execute the narrow approval function');
  assert.equal(permissions.rows[0].can_read_approvals, false, 'worker must not read approval rows directly');
  assert.equal(permissions.rows[0].can_update_approvals, false, 'worker must not update approval rows directly');

  await pool.query('INSERT INTO tenants (id, name) VALUES ($1, $2), ($3, $4)', [
    tenantId, 'Approval integration tenant', otherTenantId, 'Other tenant'
  ]);
  await pool.query('INSERT INTO projects (id, tenant_id, name) VALUES ($1, $2, $3), ($4, $5, $6)', [
    projectId, tenantId, 'Tenant A project', otherProjectId, otherTenantId, 'Tenant B project'
  ]);
  await pool.query([
    'DO $$ BEGIN',
    "  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'agenthub_tenant_rls_test') THEN",
    '    CREATE ROLE agenthub_tenant_rls_test NOLOGIN;',
    '  END IF;',
    'END $$'
  ].join('\n'));
  await pool.query('GRANT USAGE ON SCHEMA public TO agenthub_tenant_rls_test');
  await pool.query('GRANT SELECT ON projects TO agenthub_tenant_rls_test');

  const rlsClient = await pool.connect();
  try {
    await rlsClient.query('SET ROLE agenthub_tenant_rls_test');
    const noTenant = await rlsClient.query('SELECT id FROM projects');
    assert.equal(noTenant.rowCount, 0, 'missing tenant context must fail closed');
    await rlsClient.query("SELECT set_config('app.tenant_id', $1, false)", [tenantId]);
    const tenantA = await rlsClient.query('SELECT id FROM projects ORDER BY id');
    assert.deepEqual(tenantA.rows.map((row) => row.id), [projectId], 'RLS must hide other tenants projects');
    await rlsClient.query("SELECT set_config('app.tenant_id', $1, false)", [otherTenantId]);
    const tenantB = await rlsClient.query('SELECT id FROM projects ORDER BY id');
    assert.deepEqual(tenantB.rows.map((row) => row.id), [otherProjectId], 'RLS tenant context must switch visible tenant');
  } finally {
    await rlsClient.query('RESET ROLE');
    rlsClient.release();
  }

  await pool.query('INSERT INTO users (id, external_subject) VALUES ($1, $2), ($3, $4)', [
    requesterId, 'integration-requester', approverId, 'integration-approver'
  ]);

  const raceApproval = await createApproval('approved', new Date(Date.now() + 60_000));
  const raceResults = await Promise.all([
    consume(raceApproval, { executionId: '66666666-6666-4666-8666-666666666666' }),
    consume(raceApproval, { executionId: '77777777-7777-4777-8777-777777777777' })
  ]);
  assert.deepEqual(raceResults.sort(), [false, true], 'exactly one concurrent consumer must win');

  const audit = await pool.query([
    'SELECT count(*)::int AS count FROM audit_events',
    "WHERE tenant_id = $1 AND action = 'governance.approval.consumed'",
    'AND resource_id = $2'
  ].join('\n'), [tenantId, raceApproval]);
  assert.equal(audit.rows[0].count, 1, 'successful consumption must create exactly one audit event');

  const replayApproval = await createApproval('approved', new Date(Date.now() + 60_000));
  assert.equal(await consume(replayApproval), true, 'first exact execution consumption must succeed');
  assert.equal(await consume(replayApproval), true, 'exact same execution replay must be idempotently accepted');
  assert.equal(await consume(replayApproval, { executionDigest: 'b'.repeat(64) }), false, 'changed execution digest must not replay');
  const replayAudit = await pool.query(
    "SELECT count(*)::int AS count FROM audit_events WHERE tenant_id = $1 AND action = 'governance.approval.consumed' AND resource_id = $2",
    [tenantId, replayApproval]
  );
  assert.equal(replayAudit.rows[0].count, 1, 'idempotent replay must not duplicate the audit event');

  const expired = await createApproval('approved', new Date(Date.now() - 60_000));
  assert.equal(await consume(expired), false, 'expired approval must be denied');
  const pending = await createApproval('pending', new Date(Date.now() + 60_000));
  assert.equal(await consume(pending), false, 'pending approval must be denied');
  const wrongAction = await createApproval('approved', new Date(Date.now() + 60_000));
  assert.equal(await consume(wrongAction, { action: 'repository_write' }), false, 'action mismatch must be denied');
  const wrongResource = await createApproval('approved', new Date(Date.now() + 60_000));
  assert.equal(await consume(wrongResource, { resourceId: 'project:other' }), false, 'resource mismatch must be denied');
  const wrongDigest = await createApproval('approved', new Date(Date.now() + 60_000));
  assert.equal(await consume(wrongDigest, { executionDigest: 'not-a-sha256-digest' }), false, 'invalid execution digest must be denied');

  process.stdout.write('PostgreSQL integration checks passed: tenant RLS isolation, fail-closed missing tenant context, approval concurrency, one-time use, expiry, decision state, action/resource/digest binding, audit event and worker grants.\\n');
} finally {
  await pool.query('DELETE FROM tenants WHERE id = $1 OR id = $2', [tenantId, otherTenantId]).catch(() => undefined);
  await pool.end();
}
