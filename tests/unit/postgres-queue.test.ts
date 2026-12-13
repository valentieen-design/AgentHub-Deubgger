import test from 'node:test';
import assert from 'node:assert/strict';
import type { PoolClient } from 'pg';
import { enqueueDiagnosticRun, claimWorkItem, completeWorkItem, extendWorkItemLease, retryWorkItem, cancelQueuedWorkForRun } from '../../apps/api/src/work-queue/postgres-queue';

function clientReturning<T>(rows: T[] = [], rowCount = rows.length) {
  const calls: Array<{ sql: string; values: unknown[] }> = [];
  const client = {
    calls,
    query: async (sql: string, values: unknown[] = []) => {
      calls.push({ sql, values });
      return { rows, rowCount };
    },
  };
  return client as unknown as PoolClient & { calls: typeof calls };
}

test('diagnostic run enqueue is tenant scoped and idempotent', async () => {
  const db = clientReturning([]);
  await enqueueDiagnosticRun(db, { tenantId: 'tenant-a', runId: 'run-a', sourceRevision: 'abcdef1234567' });
  assert.match(db.calls[0].sql, /ON CONFLICT \(tenant_id, run_id, kind\) DO NOTHING/);
  assert.deepEqual(db.calls[0].values, ['tenant-a', 'run-a', JSON.stringify({ sourceRevision: 'abcdef1234567' })]);
});

test('worker claim uses row locks and caps lease duration', async () => {
  const item = { id: 'job-1', tenant_id: 'tenant-a', run_id: 'run-a', kind: 'diagnostic_run' as const, payload: {}, attempts: 1, lease_token: 'token-1' };
  const db = clientReturning([item]);
  const claimed = await claimWorkItem(db, { workerId: 'worker-a', leaseSeconds: 9999 });
  assert.equal(claimed?.id, 'job-1');
  assert.match(db.calls[0].sql, /claim_fair_work_item/);
  assert.equal(db.calls[0].values[1], 900);
});

test('completion requires a matching live lease token', async () => {
  const db = clientReturning([], 1);
  assert.equal(await completeWorkItem(db, { id: 'job-1', leaseToken: 'token-1' }), true);
  assert.match(db.calls[0].sql, /lease_expires_at > now\(\)/);
});

test('retry returns lease_lost when token does not match', async () => {
  const db = clientReturning([]);
  assert.equal(await retryWorkItem(db, { id: 'job-1', leaseToken: 'wrong', errorCode: 'WORKER_TIMEOUT' }), 'lease_lost');
  assert.match(db.calls[0].sql, /lease_expires_at > now\(\)/);
});

test('lease renewal requires the current unexpired lease token and caps duration', async () => {
  const db = clientReturning([], 1);
  assert.equal(await extendWorkItemLease(db, { id: 'job-1', leaseToken: 'token-1', leaseSeconds: 5000 }), true);
  assert.ok(db.calls[0].sql.includes('lease_expires_at > now()'));
  assert.equal(db.calls[0].values[2], 900);
});

test('run cancellation only cancels queued work and does not revoke an active worker lease', async () => {
  const db = clientReturning([], 2);
  assert.equal(await cancelQueuedWorkForRun(db, { tenantId: 'tenant-a', runId: 'run-a' }), 2);
  assert.ok(db.calls[0].sql.includes('tenant_id = $1 AND run_id = $2'));
  assert.ok(db.calls[0].sql.includes("status = 'queued'"));
  assert.ok(!db.calls[0].sql.includes("status IN ('queued','leased')"));
});

test('worker claim delegates tenant fairness and concurrency enforcement to the database', async () => {
  const item = { id: 'job-fair', tenant_id: 'tenant-a', run_id: 'run-a', kind: 'diagnostic_run' as const, payload: {}, attempts: 1, lease_token: 'token-fair' };
  const db = clientReturning([item]);
  const claimed = await claimWorkItem(db, { workerId: 'worker-fair', leaseSeconds: 60 });
  assert.equal(claimed?.id, 'job-fair');
  assert.match(db.calls[0].sql, /claim_fair_work_item/);
  assert.deepEqual(db.calls[0].values, ['worker-fair', 60]);
});
