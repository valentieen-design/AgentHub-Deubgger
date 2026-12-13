import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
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
  await pool.query('GRANT SELECT, UPDATE ON sandbox_execution_dispatches TO agenthub_worker');
  await pool.query('GRANT INSERT ON sandbox_execution_dispatch_events TO agenthub_worker');
  await pool.query('GRANT USAGE, SELECT ON SEQUENCE sandbox_execution_dispatch_events_id_seq TO agenthub_worker');
  await pool.query('GRANT EXECUTE ON FUNCTION public.transition_sandbox_dispatch(uuid, uuid, text[], text, jsonb) TO agenthub_worker');
  await pool.query('GRANT SELECT, UPDATE ON repository_patch_executions TO agenthub_worker');
  await pool.query('GRANT INSERT ON repository_patch_execution_events TO agenthub_worker');
  await pool.query('GRANT USAGE, SELECT ON SEQUENCE repository_patch_execution_events_id_seq TO agenthub_worker');
  await pool.query('GRANT EXECUTE ON FUNCTION public.transition_repository_patch_execution(uuid, uuid, text[], text, jsonb) TO agenthub_worker');

  const permissions = await pool.query([
    'SELECT',
    "  has_function_privilege('agenthub_worker', 'public.consume_governance_approval(uuid,uuid,text,text,uuid,text,text)', 'EXECUTE') AS can_consume,",
    "  has_table_privilege('agenthub_worker', 'public.governance_approvals', 'SELECT') AS can_read_approvals,",
    "  has_table_privilege('agenthub_worker', 'public.governance_approvals', 'UPDATE') AS can_update_approvals,",
    "  has_table_privilege('agenthub_worker', 'public.sandbox_execution_dispatches', 'UPDATE') AS can_update_dispatches,",
    "  has_function_privilege('agenthub_worker', 'public.transition_sandbox_dispatch(uuid,uuid,text[],text,jsonb)', 'EXECUTE') AS can_transition_dispatch"
  ].join('\n'));
  assert.equal(permissions.rows[0].can_consume, true, 'worker must execute the narrow approval function');
  assert.equal(permissions.rows[0].can_read_approvals, false, 'worker must not read approval rows directly');
  assert.equal(permissions.rows[0].can_update_approvals, false, 'worker must not update approval rows directly');
  assert.equal(permissions.rows[0].can_update_dispatches, true, 'worker must update only its dispatch ledger');
  assert.equal(permissions.rows[0].can_transition_dispatch, true, 'worker must use the constrained dispatch transition function');
  const patchPermissions = await pool.query([
    'SELECT',
    "  has_table_privilege('agenthub_worker','public.repository_patch_executions','UPDATE') AS can_update_patch_ledger,",
    "  has_table_privilege('agenthub_worker','public.repository_patch_execution_events','INSERT') AS can_append_patch_events,",
    "  has_function_privilege('agenthub_worker','public.transition_repository_patch_execution(uuid,uuid,text[],text,jsonb)','EXECUTE') AS can_transition_patch"
  ].join('\n'));
  assert.equal(patchPermissions.rows[0].can_update_patch_ledger, true);
  assert.equal(patchPermissions.rows[0].can_append_patch_events, true);
  assert.equal(patchPermissions.rows[0].can_transition_patch, true);
  assert.equal(await pool.query("SELECT has_table_privilege('agenthub_worker','public.governance_approvals','SELECT') AS allowed").then(r => r.rows[0].allowed), false);

  await pool.query('INSERT INTO tenants (id, name) VALUES ($1, $2), ($3, $4)', [
    tenantId, 'Approval integration tenant', otherTenantId, 'Other tenant'
  ]);
  await pool.query('INSERT INTO projects (id, tenant_id, name) VALUES ($1, $2, $3), ($4, $5, $6)', [
    projectId, tenantId, 'Tenant A project', otherProjectId, otherTenantId, 'Tenant B project'
  ]);
  const dispatchRunId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const dispatchExecutionId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const dispatchWorkItemId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  const dispatchApprovalId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  await pool.query(
    "INSERT INTO diagnostic_runs (id, tenant_id, project_id, source_revision, status, policy_version) VALUES ($1,$2,$3,$4,'succeeded','integration-v1')",
    [dispatchRunId, tenantId, projectId, 'a'.repeat(40)]
  );
  const patchConnectionId = '12121212-1212-4121-8121-121212121212';
  const patchExecutionId = '13131313-1313-4131-8131-131313131313';
  const patchWorkItemId = '14141414-1414-4141-8141-141414141414';
  await pool.query(
    `INSERT INTO repository_connections
      (id,tenant_id,project_id,provider,external_repo_id,display_name,default_branch,credential_reference)
     VALUES($1,$2,$3,'github','123456','integration/repo','main','github-app-installation://789')`,
    [patchConnectionId,tenantId,projectId]
  );
  await pool.query(
    `INSERT INTO work_items(id,tenant_id,run_id,kind,status,payload)
     VALUES($1,$2,$3,'repository_patch','queued','{}'::jsonb)`,
    [patchWorkItemId,tenantId,dispatchRunId]
  );
  const patchIntent = { executionId:patchExecutionId, baseCommitSha:'a'.repeat(40), patchDigest:'b'.repeat(64) };
  await pool.query(
    `INSERT INTO repository_patch_executions
      (execution_id,tenant_id,run_id,work_item_id,repository_connection_id,approval_id,resource_id,
       repository_id,installation_id,base_commit_sha,branch_name,patch_digest,immutable_intent)
     VALUES($1,$2,$3,$4,$5,$6,$7,'123456','789',$8,$9,$10,$11::jsonb)`,
    [patchExecutionId,tenantId,dispatchRunId,patchWorkItemId,patchConnectionId,dispatchApprovalId,
      'patch-resource','a'.repeat(40),'agenthub/'+patchExecutionId,'b'.repeat(64),JSON.stringify(patchIntent)]
  );
  await pool.query(
    `INSERT INTO repository_patch_execution_events(execution_id,tenant_id,from_state,to_state,metadata)
     VALUES($1,$2,NULL,'prepared','{}'::jsonb)`,
    [patchExecutionId,tenantId]
  );
  const dispatchIntent = { executionId: dispatchExecutionId, operation: 'test', sourceRevision: 'a'.repeat(40), sourceBundleSha256: 'b'.repeat(64) };
  await pool.query(
    `INSERT INTO sandbox_execution_dispatches
      (execution_id, tenant_id, run_id, work_item_id, approval_id, resource_id, immutable_intent)
     VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)`,
    [dispatchExecutionId, tenantId, dispatchRunId, dispatchWorkItemId, dispatchApprovalId, 'run:' + dispatchRunId, JSON.stringify(dispatchIntent)]
  );
  await pool.query(
    "INSERT INTO sandbox_execution_dispatch_events (execution_id, tenant_id, from_state, to_state, metadata) VALUES ($1,$2,NULL,'prepared','{}'::jsonb)",
    [dispatchExecutionId, tenantId]
  );
  await pool.query([
    'DO $$ BEGIN',
    "  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'agenthub_tenant_rls_test') THEN",
    '    CREATE ROLE agenthub_tenant_rls_test NOLOGIN;',
    '  END IF;',
    'END $$'
  ].join('\n'));
  await pool.query('GRANT USAGE ON SCHEMA public TO agenthub_tenant_rls_test');
  await pool.query('GRANT SELECT ON projects TO agenthub_tenant_rls_test');
  await pool.query('GRANT SELECT ON sandbox_execution_dispatches TO agenthub_tenant_rls_test');
  await pool.query('GRANT SELECT ON repository_patch_executions TO agenthub_tenant_rls_test');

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
    const tenantBDispatches = await rlsClient.query('SELECT execution_id FROM sandbox_execution_dispatches');
    assert.equal(tenantBDispatches.rowCount, 0, 'dispatch ledger RLS must hide another tenant');
    const tenantBPatches = await rlsClient.query('SELECT execution_id FROM repository_patch_executions');
    assert.equal(tenantBPatches.rowCount, 0, 'patch ledger RLS must hide another tenant');
    await rlsClient.query("SELECT set_config('app.tenant_id', $1, false)", [tenantId]);
    const tenantADispatches = await rlsClient.query('SELECT execution_id FROM sandbox_execution_dispatches');
    assert.deepEqual(tenantADispatches.rows.map((row) => row.execution_id), [dispatchExecutionId], 'dispatch ledger RLS must expose only the active tenant');
    const tenantAPatches = await rlsClient.query('SELECT execution_id FROM repository_patch_executions');
    assert.deepEqual(tenantAPatches.rows.map(row => row.execution_id), [patchExecutionId], 'patch ledger RLS must expose only the active tenant');
  } finally {
    await rlsClient.query('RESET ROLE');
    rlsClient.release();
  }

  await pool.query('INSERT INTO users (id, external_subject) VALUES ($1, $2), ($3, $4)', [
    requesterId, 'integration-requester', approverId, 'integration-approver'
  ]);

  const dispatchStart = await pool.query(
    "SELECT public.transition_sandbox_dispatch($1,$2,ARRAY['prepared']::text[],'dispatching',$3::jsonb) AS changed",
    [dispatchExecutionId, tenantId, JSON.stringify({ attempt: 1 })]
  );
  assert.equal(dispatchStart.rows[0].changed, true, 'prepared dispatch must enter dispatching');
  const dispatchUnknown = await pool.query(
    "SELECT public.transition_sandbox_dispatch($1,$2,ARRAY['dispatching']::text[],'unknown',$3::jsonb) AS changed",
    [dispatchExecutionId, tenantId, JSON.stringify({ errorCode: 'NETWORK_RESPONSE_LOST' })]
  );
  assert.equal(dispatchUnknown.rows[0].changed, true, 'lost response must remain reconcilable as unknown');
  const dispatchRetry = await pool.query(
    "SELECT public.transition_sandbox_dispatch($1,$2,ARRAY['unknown']::text[],'dispatching',$3::jsonb) AS changed",
    [dispatchExecutionId, tenantId, JSON.stringify({ attempt: 2 })]
  );
  assert.equal(dispatchRetry.rows[0].changed, true, 'retry must resume the same execution');
  const dispatchComplete = await pool.query(
    "SELECT public.transition_sandbox_dispatch($1,$2,ARRAY['dispatching']::text[],'completed',$3::jsonb) AS changed",
    [dispatchExecutionId, tenantId, JSON.stringify({ attestationDigest: 'f'.repeat(64) })]
  );
  assert.equal(dispatchComplete.rows[0].changed, true, 'verified attestation must complete dispatch');
  const dispatchReplay = await pool.query(
    "SELECT public.transition_sandbox_dispatch($1,$2,ARRAY['dispatching']::text[],'completed',$3::jsonb) AS changed",
    [dispatchExecutionId, tenantId, JSON.stringify({ attestationDigest: 'f'.repeat(64) })]
  );
  assert.equal(dispatchReplay.rows[0].changed, false, 'completed dispatch must not be completed twice');
  const dispatchState = await pool.query(
    "SELECT state, dispatch_attempts, attestation_digest FROM sandbox_execution_dispatches WHERE execution_id = $1",
    [dispatchExecutionId]
  );
  assert.deepEqual(dispatchState.rows[0], { state: 'completed', dispatch_attempts: 2, attestation_digest: 'f'.repeat(64) });
  await assert.rejects(
    pool.query("UPDATE sandbox_execution_dispatches SET immutable_intent = '{}'::jsonb WHERE execution_id = $1", [dispatchExecutionId]),
    /SANDBOX_DISPATCH_INTENT_IMMUTABLE/
  );

  const recoveryExecutionId = 'abababab-abab-4bab-8bab-abababababab';
  const recoveryWorkItemId = 'acacacac-acac-4cac-8cac-acacacacacac';
  await pool.query(
    `INSERT INTO work_items(id,tenant_id,run_id,kind,status,payload)
     VALUES($1,$2,$3,'sandbox_execute','dead_letter',$4::jsonb)`,
    [recoveryWorkItemId,tenantId,dispatchRunId,JSON.stringify({
      executionId:recoveryExecutionId,approvalId:dispatchApprovalId,resourceId:'recovery-test',
      sourceBundleUrl:'https://artifacts.example.test/source.tgz',sourceBundleSha256:'b'.repeat(64),operation:'test'
    })]
  );
  await pool.query(
    `INSERT INTO sandbox_execution_dispatches
      (execution_id,tenant_id,run_id,work_item_id,approval_id,resource_id,immutable_intent,state)
     VALUES($1,$2,$3,$4,$5,'recovery-test',$6::jsonb,'dispatching')`,
    [recoveryExecutionId,tenantId,dispatchRunId,recoveryWorkItemId,dispatchApprovalId,
      JSON.stringify({executionId:recoveryExecutionId,sourceRevision:'a'.repeat(40)})]
  );
  await pool.query(
    "INSERT INTO sandbox_execution_dispatch_events(execution_id,tenant_id,from_state,to_state,metadata) VALUES($1,$2,'prepared','dispatching','{}'::jsonb)",
    [recoveryExecutionId,tenantId]
  );
  const recoveryUnknown = await pool.query(
    "SELECT public.transition_sandbox_dispatch($1,$2,ARRAY['dispatching']::text[],'unknown',$3::jsonb) AS changed",
    [recoveryExecutionId,tenantId,JSON.stringify({errorCode:'WORKER_CRASH'})]
  );
  assert.equal(recoveryUnknown.rows[0].changed,true,'interrupted dispatch must remain recoverable');
  const evidencePayload=JSON.stringify({executionId:recoveryExecutionId,attestation:'signed-test-receipt'});
  const recoveryDigest=createHash('sha256').update(evidencePayload).digest('hex');
  const recoveryTransitions = await Promise.all([1,2].map(() => pool.query(
    "SELECT public.transition_sandbox_dispatch($1,$2,ARRAY['unknown']::text[],'completed',$3::jsonb) AS changed",
    [recoveryExecutionId,tenantId,JSON.stringify({attestationDigest:recoveryDigest,reconciled:true})]
  )));
  assert.deepEqual(recoveryTransitions.map(result => result.rows[0].changed).sort(),[false,true],
    'concurrent reconcilers must produce exactly one state transition');
  const queueClosure=await pool.query(
    `UPDATE work_items SET status='completed',last_error_code=NULL,updated_at=now()
     WHERE id=$1 AND tenant_id=$2 AND status IN ('queued','dead_letter')`,
    [recoveryWorkItemId,tenantId]
  );
  assert.equal(queueClosure.rowCount,1,'recovered remote success must close the exhausted queue item');
  const closedQueue=await pool.query('SELECT status FROM work_items WHERE id=$1',[recoveryWorkItemId]);
  assert.equal(closedQueue.rows[0].status,'completed','queue and execution ledger must converge');
  const evidenceValues=[tenantId,dispatchRunId,'agenthub://sandbox-executions/'+recoveryExecutionId,recoveryDigest,
    JSON.stringify({executionId:recoveryExecutionId}),evidencePayload,evidencePayload,recoveryDigest];
  const evidenceInsert=`INSERT INTO evidence_objects
    (tenant_id,run_id,kind,object_uri,sha256,metadata,payload,payload_canonical,payload_digest_sha256)
    VALUES($1,$2,'sandbox_attestation',$3,$4,$5::jsonb,$6::jsonb,$7,$8)
    ON CONFLICT (tenant_id,kind,object_uri) WHERE kind='sandbox_attestation' DO NOTHING`;
  const concurrentEvidence = await Promise.all([
    pool.query(evidenceInsert,evidenceValues), pool.query(evidenceInsert,evidenceValues)
  ]);
  assert.deepEqual(concurrentEvidence.map(result => result.rowCount).sort(),[0,1],
    'concurrent receipt writers must converge on one evidence row');
  const receiptCount=await pool.query(
    "SELECT count(*)::int AS count FROM evidence_objects WHERE tenant_id=$1 AND kind='sandbox_attestation' AND object_uri=$2",
    [tenantId,'agenthub://sandbox-executions/'+recoveryExecutionId]
  );
  assert.equal(receiptCount.rows[0].count,1,'exactly one receipt row must exist per execution');

  const patchStart = await pool.query(
    "SELECT public.transition_repository_patch_execution($1,$2,ARRAY['prepared']::text[],'applying',$3::jsonb) AS changed",
    [patchExecutionId,tenantId,JSON.stringify({attempt:1})]
  );
  assert.equal(patchStart.rows[0].changed,true,'prepared patch must enter applying');
  const patchUnknown = await pool.query(
    "SELECT public.transition_repository_patch_execution($1,$2,ARRAY['applying']::text[],'unknown',$3::jsonb) AS changed",
    [patchExecutionId,tenantId,JSON.stringify({errorCode:'GITHUB_RESPONSE_LOST'})]
  );
  assert.equal(patchUnknown.rows[0].changed,true,'uncertain remote patch must enter unknown');
  const patchRetry = await pool.query(
    "SELECT public.transition_repository_patch_execution($1,$2,ARRAY['unknown']::text[],'applying',$3::jsonb) AS changed",
    [patchExecutionId,tenantId,JSON.stringify({attempt:2})]
  );
  assert.equal(patchRetry.rows[0].changed,true,'patch retry must resume same immutable execution');
  const patchComplete = await pool.query(
    "SELECT public.transition_repository_patch_execution($1,$2,ARRAY['applying']::text[],'completed',$3::jsonb) AS changed",
    [patchExecutionId,tenantId,JSON.stringify({commitSha:'c'.repeat(40)})]
  );
  assert.equal(patchComplete.rows[0].changed,true,'patch commit must complete');
  const patchReplay = await pool.query(
    "SELECT public.transition_repository_patch_execution($1,$2,ARRAY['applying']::text[],'completed',$3::jsonb) AS changed",
    [patchExecutionId,tenantId,JSON.stringify({commitSha:'c'.repeat(40)})]
  );
  assert.equal(patchReplay.rows[0].changed,false,'completed patch cannot complete twice');
  await assert.rejects(
    pool.query("UPDATE repository_patch_executions SET immutable_intent='{}'::jsonb WHERE execution_id=$1",[patchExecutionId]),
    /REPOSITORY_PATCH_INTENT_IMMUTABLE/
  );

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

  process.stdout.write('PostgreSQL integration checks passed: tenant RLS isolation, dispatch and patch ledger isolation, immutable execution intents, retry/reconciliation transitions including unknown-state receipt recovery, exactly-once evidence persistence, terminal idempotency, approval concurrency, one-time use, expiry, decision state, action/resource/digest binding, audit event and worker grants.\\n');
} finally {
  await pool.query('DELETE FROM tenants WHERE id = $1 OR id = $2', [tenantId, otherTenantId]).catch(() => undefined);
  await pool.end();
}
