import test from 'node:test';
import assert from 'node:assert/strict';
import { consumeApprovalGrant } from '../../services/worker/src/approval-grants';

const input = {
  tenantId: '11111111-1111-4111-8111-111111111111',
  approvalId: '22222222-2222-4222-8222-222222222222',
  action: 'sandbox_execute' as const,
  resourceId: 'project:33333333-3333-4333-8333-333333333333',
  executionId: '44444444-4444-4444-8444-444444444444',
  executionDigest: 'a'.repeat(64),
  workerId: 'worker-01'
};

test('worker approval client calls the atomic tenant/action/resource-bound function', async () => {
  let call: { sql: string; values: unknown[] } | undefined;
  const database = {
    query: async (sql: string, values: unknown[] = []) => {
      call = { sql, values };
      return { rows: [{ consumed: true }] };
    }
  };
  const consumed = await consumeApprovalGrant(database, input);
  assert.equal(consumed, true);
  assert.match(call?.sql ?? '', /consume_governance_approval/);
  assert.deepEqual(call?.values, [
    input.tenantId,
    input.approvalId,
    input.action,
    input.resourceId,
    input.executionId,
    input.executionDigest,
    input.workerId
  ]);
});

test('worker approval client denies grants that are missing, expired or already consumed', async () => {
  const database = { query: async () => ({ rows: [{ consumed: false }] }) };
  assert.equal(await consumeApprovalGrant(database, input), false);
  const empty = { query: async () => ({ rows: [] }) };
  assert.equal(await consumeApprovalGrant(empty, input), false);
});
