import test from 'node:test';
import assert from 'node:assert/strict';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { GovernanceApprovalsController } from '../../apps/api/src/modules/governance-approvals.controller';
import type { DatabaseService } from '../../apps/api/src/database/database.service';
import type { AuthenticatedRequest } from '../../apps/api/src/auth/auth.types';

const tenantId = '22222222-2222-4222-8222-222222222222';
const approvalId = '33333333-3333-4333-8333-333333333333';
const request = { auth: { subject: 'subject', tenantId } } as AuthenticatedRequest;

function harness(role = 'engineer', updateRows = 1) {
  const queries: Array<{ sql: string; values: unknown[] }> = [];
  const client = { query: async (sql: string, values: unknown[] = []) => {
    queries.push({ sql, values });
    if (sql.includes('INSERT INTO governance_approvals')) return { rows: [{ id: approvalId, action: 'repository_write', resource_id: 'repo-1', status: 'pending' }], rowCount: 1 };
    if (sql.includes('UPDATE governance_approvals')) return { rows: updateRows ? [{ id: approvalId, status: values[3] }] : [], rowCount: updateRows };
    return { rows: [], rowCount: 1 };
  }};
  const database = { withTenant: async (_principal: unknown, work: (client: typeof client, membership: { userId: string; role: string }) => Promise<unknown>) => work(client, { userId: 'user-1', role }) } as unknown as DatabaseService;
  return { controller: new GovernanceApprovalsController(database), queries };
}

test('approval request validates scope and persists a tenant-scoped pending request', async () => {
  const { controller, queries } = harness();
  const result = await controller.requestApproval(request, { action: 'repository_write', resourceId: 'repo-1', reason: 'Apply reviewed dependency fix' }) as { approval: { status: string } };
  assert.equal(result.approval.status, 'pending');
  assert.deepEqual(queries[0]?.values, [tenantId, 'user-1', 'repository_write', 'repo-1', 'Apply reviewed dependency fix']);
  assert.match(queries[0]?.sql ?? '', /expires_at/);
  assert.match(queries[1]?.sql ?? '', /governance.approval.requested/);
});

test('approval request rejects unsupported actions and short reasons', async () => {
  const { controller, queries } = harness();
  await assert.rejects(controller.requestApproval(request, { action: 'production_deploy', resourceId: 'repo-1', reason: 'Not allowed' }), (e: unknown) => e instanceof BadRequestException);
  await assert.rejects(controller.requestApproval(request, { action: 'repository_write', resourceId: 'repo-1', reason: 'short' }), (e: unknown) => e instanceof BadRequestException);
  assert.equal(queries.length, 0);
});

test('only owners and admins can decide requests', async () => {
  const { controller, queries } = harness('engineer');
  await assert.rejects(controller.decide(request, approvalId, { decision: 'approved' }), (e: unknown) => e instanceof ForbiddenException);
  assert.equal(queries.length, 0);
});

test('approval decisions are tenant-scoped, expire-aware and prohibit self-approval', async () => {
  const { controller, queries } = harness('admin');
  await controller.decide(request, approvalId, { decision: 'approved' });
  assert.deepEqual(queries[0]?.values, [tenantId, approvalId, 'user-1', 'approved']);
  assert.match(queries[0]?.sql ?? '', /tenant_id = \$1/);
  assert.match(queries[0]?.sql ?? '', /requested_by <> \$3/);
  assert.match(queries[0]?.sql ?? '', /expires_at > now\(\)/);
});

test('stale, expired or already decided approvals cannot be decided again', async () => {
  const { controller } = harness('owner', 0);
  await assert.rejects(controller.decide(request, approvalId, { decision: 'rejected' }), (e: unknown) => e instanceof ConflictException);
});

test('approval inbox labels stale pending requests as expired using database time', async () => {
  const { controller, queries } = harness('viewer');
  await controller.list(request);
  assert.match(queries[0]?.sql ?? '', /a\.expires_at <= now\(\) THEN 'expired'/);
  assert.deepEqual(queries[0]?.values, [tenantId]);
});
