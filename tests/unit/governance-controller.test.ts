import test from 'node:test';
import assert from 'node:assert/strict';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { GovernanceController } from '../../apps/api/src/modules/governance.controller';
import type { DatabaseService } from '../../apps/api/src/database/database.service';
import type { AuthenticatedRequest } from '../../apps/api/src/auth/auth.types';

const tenantId = '22222222-2222-4222-8222-222222222222';
const request = { auth: { subject: 'auditor-subject', tenantId } } as AuthenticatedRequest;

function createController(role = 'auditor') {
  const queries: Array<{ sql: string; values: unknown[] }> = [];
  const client = {
    query: async (sql: string, values: unknown[] = []) => {
      queries.push({ sql, values });
      if (sql.includes('COUNT(*)::int AS total')) return { rows: [{ total: 4 }], rowCount: 1 };
      if (sql.includes('GROUP BY status')) return { rows: [{ status: 'queued', count: 2 }], rowCount: 1 };
      return { rows: [{ id: 'event-1', action: 'project.create' }], rowCount: 1 };
    },
  };
  const database = {
    withTenant: async (_principal: unknown, work: (client: typeof client, membership: { userId: string; role: string }) => Promise<unknown>) =>
      work(client, { userId: 'user-1', role }),
  } as unknown as DatabaseService;
  return { controller: new GovernanceController(database), queries };
}

test('audit endpoint returns only current-tenant events to auditors', async () => {
  const { controller, queries } = createController('auditor');
  const result = await controller.audit(request, '25') as { events: unknown[] };
  assert.equal(result.events.length, 1);
  assert.deepEqual(queries[0]?.values, [tenantId, 25]);
  assert.match(queries[0]?.sql ?? '', /WHERE tenant_id = \$1/);
});

test('audit endpoint rejects viewers', async () => {
  const { controller, queries } = createController('viewer');
  await assert.rejects(controller.audit(request), (error: unknown) => error instanceof ForbiddenException);
  assert.equal(queries.length, 0);
});

test('audit endpoint bounds page size', async () => {
  const { controller, queries } = createController();
  await assert.rejects(controller.audit(request, '1000'), (error: unknown) => error instanceof BadRequestException);
  assert.equal(queries.length, 0);
});

test('operations summary uses tenant-scoped project, run and queue aggregates', async () => {
  const { controller, queries } = createController('viewer');
  const result = await controller.summary(request) as { projects: number; runs: unknown[]; queue: unknown[] };
  assert.equal(result.projects, 4);
  assert.equal(result.runs.length, 1);
  assert.equal(result.queue.length, 1);
  assert.equal(queries.length, 3);
  for (const query of queries) assert.deepEqual(query.values, [tenantId]);
});

test('operations run feed bounds result size and scopes query by tenant', async () => {
  const { controller, queries } = createController('viewer');
  const result = await controller.runs(request, '10') as { runs: unknown[] };
  assert.equal(result.runs.length, 1);
  assert.deepEqual(queries[0]?.values, [tenantId, 10]);
  assert.match(queries[0]?.sql ?? '', /WHERE dr.tenant_id = \$1/);
});


test('evidence vault returns tenant-scoped metadata joined to project and run', async () => {
  const { controller, queries } = createController('viewer');
  const result = await controller.evidence(request, '20') as { evidence: unknown[] };
  assert.equal(result.evidence.length, 1);
  assert.deepEqual(queries[0]?.values, [tenantId, 20]);
  assert.match(queries[0]?.sql ?? '', /e\.tenant_id = \$1/);
  assert.match(queries[0]?.sql ?? '', /JOIN diagnostic_runs/);
  assert.match(queries[0]?.sql ?? '', /JOIN projects/);
});

test('evidence vault bounds result size', async () => {
  const { controller, queries } = createController('viewer');
  await assert.rejects(controller.evidence(request, '101'), (error: unknown) => error instanceof BadRequestException);
  assert.equal(queries.length, 0);
});

test('sandbox reconciliation endpoint is restricted to audit roles and tenant scoped', async () => {
  const { controller, queries } = createController('auditor');
  const result = await controller.reconciliation(request) as { unresolved: unknown[]; counts: unknown[] };
  assert.equal(result.unresolved.length, 1);
  assert.equal(result.counts.length, 1);
  assert.equal(queries.length, 2);
  for (const query of queries) assert.deepEqual(query.values, [tenantId]);
  assert.match(queries[0]?.sql ?? '', /d\.tenant_id = \$1/);
  assert.match(queries[0]?.sql ?? '', /state IN \('dispatching','unknown'\)/);
});

test('sandbox reconciliation endpoint allows tenant viewers read-only access', async () => {
  const { controller, queries } = createController('viewer');
  const result = await controller.reconciliation(request) as { unresolved: unknown[] };
  assert.equal(result.unresolved.length, 1);
  assert.equal(queries.length, 2);
});
