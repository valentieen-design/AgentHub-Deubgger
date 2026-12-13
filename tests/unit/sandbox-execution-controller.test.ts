import test from 'node:test';
import assert from 'node:assert/strict';
import { ConflictException, ForbiddenException } from '@nestjs/common';
import { DiagnosticRunsController } from '../../apps/api/src/projects/diagnostic-runs.controller';
import type { DatabaseService } from '../../apps/api/src/database/database.service';
import type { AuthenticatedRequest } from '../../apps/api/src/auth/auth.types';

const tenantId = '11111111-1111-4111-8111-111111111111';
const projectId = '22222222-2222-4222-8222-222222222222';
const runId = '33333333-3333-4333-8333-333333333333';
const approvalId = '44444444-4444-4444-8444-444444444444';
const request = { auth: { subject: 'sandbox-user', tenantId } } as AuthenticatedRequest;

function harness(options: { role?: string; runStatus?: string; runRevision?: string; approval?: boolean; inserted?: boolean } = {}) {
  const calls: Array<{ sql: string; values: unknown[] }> = [];
  const client = {
    query: async (sql: string, values: unknown[] = []) => {
      calls.push({ sql, values });
      if (sql.includes('SELECT id, source_revision, status FROM diagnostic_runs')) {
        return { rows: options.runStatus === 'missing' ? [] : [{ id: runId, source_revision: options.runRevision ?? 'a'.repeat(40), status: options.runStatus ?? 'succeeded' }], rowCount: options.runStatus === 'missing' ? 0 : 1 };
      }
      if (sql.includes('SELECT id FROM governance_approvals')) {
        return { rows: options.approval === false ? [] : [{ id: approvalId }], rowCount: options.approval === false ? 0 : 1 };
      }
      if (sql.includes('INSERT INTO work_items')) {
        return { rows: options.inserted === false ? [] : [{ id: '55555555-5555-4555-8555-555555555555' }], rowCount: options.inserted === false ? 0 : 1 };
      }
      return { rows: [], rowCount: 1 };
    }
  };
  const database = {
    withTenant: async (_principal: unknown, work: (client: typeof client, membership: { userId: string; role: string }) => Promise<unknown>) =>
      work(client, { userId: 'user-1', role: options.role ?? 'engineer' })
  } as unknown as DatabaseService;
  return { controller: new DiagnosticRunsController(database), calls };
}

const validBody = {
  approvalId,
  sourceBundleUrl: 'https://artifacts.example.test/source.tar',
  sourceBundleSha256: 'b'.repeat(64),
  operation: 'test'
};

test('sandbox execution enqueue binds the run, approved grant, pinned source and idempotent execution ID', async () => {
  const { controller, calls } = harness();
  const result = await controller.createSandboxExecution(request, projectId, runId, validBody) as {
    execution: { id: string; workItemId: string; status: string }
  };
  assert.match(result.execution.id, /^[0-9a-f-]{36}$/i);
  assert.equal(result.execution.status, 'queued');
  assert.deepEqual(calls[0]?.values, [tenantId, projectId, runId]);
  assert.deepEqual(calls[1]?.values, [tenantId, approvalId, 'run:' + runId + ':bundle:' + 'b'.repeat(64) + ':operation:test']);
  const queue = calls.find((call) => call.sql.includes('INSERT INTO work_items'));
  assert.ok(queue);
  const payload = JSON.parse(String(queue.values[2]));
  assert.equal(payload.approvalId, approvalId);
  assert.equal(payload.executionId, result.execution.id);
  assert.equal(payload.sourceRevision, 'a'.repeat(40));
  assert.equal(payload.resourceId, 'run:' + runId + ':bundle:' + 'b'.repeat(64) + ':operation:test');
  assert.equal(payload.operation, 'test');
  assert.ok(calls.some((call) => call.sql.includes('sandbox.execution.requested')));
});

test('sandbox execution enqueue requires an already successful diagnostic run', async () => {
  const { controller, calls } = harness({ runStatus: 'running' });
  await assert.rejects(
    controller.createSandboxExecution(request, projectId, runId, validBody),
    (error: unknown) => error instanceof ConflictException
  );
  assert.equal(calls.length, 1);
});

test('sandbox execution enqueue rejects mutable or non-commit source revisions', async () => {
  const { controller, calls } = harness({ runRevision: 'main' });
  await assert.rejects(
    controller.createSandboxExecution(request, projectId, runId, validBody),
    (error: unknown) => error instanceof ConflictException
  );
  assert.equal(calls.length, 1);
});

test('sandbox execution enqueue rejects missing or mismatched approvals', async () => {
  const { controller, calls } = harness({ approval: false });
  await assert.rejects(
    controller.createSandboxExecution(request, projectId, runId, validBody),
    (error: unknown) => error instanceof ConflictException
  );
  assert.equal(calls.length, 2);
  assert.ok(!calls.some((call) => call.sql.includes('INSERT INTO work_items')));
});

test('sandbox execution enqueue is restricted to tenant engineers and admins', async () => {
  const { controller, calls } = harness({ role: 'viewer' });
  await assert.rejects(
    controller.createSandboxExecution(request, projectId, runId, validBody),
    (error: unknown) => error instanceof ForbiddenException
  );
  assert.equal(calls.length, 0);
});

test('sandbox execution enqueue rejects duplicate queue item for the same run', async () => {
  const { controller, calls } = harness({ inserted: false });
  await assert.rejects(
    controller.createSandboxExecution(request, projectId, runId, validBody),
    (error: unknown) => error instanceof ConflictException
  );
  assert.ok(calls.some((call) => call.sql.includes('INSERT INTO work_items')));
});

test('sandbox execution enqueue rejects insecure source URLs and malformed bundle digests', async () => {
  const { controller, calls } = harness();
  await assert.rejects(
    controller.createSandboxExecution(request, projectId, runId, { ...validBody, sourceBundleUrl: 'http://artifacts.example.test/source.tar' }),
    /SOURCE_BUNDLE_URL_MUST_USE_HTTPS/
  );
  await assert.rejects(
    controller.createSandboxExecution(request, projectId, runId, { ...validBody, sourceBundleSha256: 'not-a-digest' }),
    /INVALID_SOURCE_BUNDLE_DIGEST/
  );
  assert.equal(calls.length, 0);
});
