import test from 'node:test';
import assert from 'node:assert/strict';
import { UsageController } from '../../apps/api/src/modules/usage.controller';
import type { DatabaseService } from '../../apps/api/src/database/database.service';
import type { AuthenticatedRequest } from '../../apps/api/src/auth/auth.types';

const tenantId = '33333333-3333-4333-8333-333333333333';
const request = { auth: { subject: 'usage-subject', tenantId } } as AuthenticatedRequest;

function createController(rows: unknown[]) {
  const calls: Array<{ sql: string; values: unknown[] }> = [];
  const client = { query: async (sql: string, values: unknown[] = []) => {
    calls.push({ sql, values });
    return { rows, rowCount: rows.length };
  }};
  const database = {
    withTenant: async (_principal: unknown, work: (client: typeof client) => Promise<unknown>) => work(client),
  } as unknown as DatabaseService;
  return { controller: new UsageController(database), calls };
}

test('usage endpoint returns tenant plan and monthly allowance', async () => {
  const { controller, calls } = createController([{
    plan_code: 'growth', plan_status: 'active', max_runs_per_month: 1000, accepted_runs: 21,
    remaining_runs: 979, queued_jobs: 3, active_jobs: 2,
  }]);
  const result = await controller.current(request) as { status: string; usage: Record<string, unknown> };
  assert.equal(result.status, 'active');
  assert.equal(result.usage.plan_code, 'growth');
  assert.equal(result.usage.remaining_runs, 979);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].values, [tenantId]);
  assert.match(calls[0].sql, /WHERE tpa\.tenant_id = \$1/);
});

test('usage endpoint reports an unassigned plan without exposing other tenants', async () => {
  const { controller } = createController([]);
  assert.deepEqual(await controller.current(request), { status: 'plan_unassigned' });
});

test('usage endpoint rejects a missing authenticated tenant', async () => {
  const { controller, calls } = createController([]);
  await assert.rejects(
    controller.current({ auth: undefined } as unknown as AuthenticatedRequest),
    /AUTHENTICATED_TENANT_REQUIRED/,
  );
  assert.equal(calls.length, 0);
});
