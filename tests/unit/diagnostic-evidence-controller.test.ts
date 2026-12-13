import test from 'node:test';
import assert from 'node:assert/strict';
import { NotFoundException } from '@nestjs/common';
import { DiagnosticRunsController } from '../../apps/api/src/projects/diagnostic-runs.controller';
import type { DatabaseService } from '../../apps/api/src/database/database.service';
import type { AuthenticatedRequest } from '../../apps/api/src/auth/auth.types';

const tenantId = '11111111-1111-4111-8111-111111111111';
const projectId = '22222222-2222-4222-8222-222222222222';
const runId = '33333333-3333-4333-8333-333333333333';
const request = { auth: { subject: 'user-subject', tenantId } } as AuthenticatedRequest;

function controllerFor(runExists: boolean) {
  const calls: Array<{ sql: string; values: unknown[] }> = [];
  const client = {
    query: async (sql: string, values: unknown[] = []) => {
      calls.push({ sql, values });
      if (sql.includes('SELECT id FROM diagnostic_runs')) {
        return { rows: runExists ? [{ id: runId }] : [], rowCount: runExists ? 1 : 0 };
      }
      return { rows: [{ id: 'evidence-1', sha256: 'a'.repeat(64) }], rowCount: 1 };
    }
  };
  const database = {
    withTenant: async (_principal: unknown, work: (client: typeof client) => Promise<unknown>) => work(client)
  } as unknown as DatabaseService;
  return { controller: new DiagnosticRunsController(database), calls };
}

test('evidence retrieval first verifies the run belongs to the requested tenant and project', async () => {
  const { controller, calls } = controllerFor(true);
  const result = await controller.evidence(request, projectId, runId) as { evidence: unknown[] };
  assert.equal(result.evidence.length, 1);
  assert.deepEqual(calls[0]?.values, [tenantId, projectId, runId]);
  assert.deepEqual(calls[1]?.values, [tenantId, runId]);
  assert.match(calls[1]?.sql ?? '', /ORDER BY created_at ASC/);
});

test('evidence retrieval returns not found for a run outside the tenant project scope', async () => {
  const { controller, calls } = controllerFor(false);
  await assert.rejects(
    controller.evidence(request, projectId, runId),
    (error: unknown) => error instanceof NotFoundException
  );
  assert.equal(calls.length, 1);
});

test('evidence payload retrieval binds tenant, project, run and evidence identifiers', async () => {
  const { controller, calls } = controllerFor(true);
  const result = await controller.getEvidence(
    request,
    projectId,
    runId,
    '44444444-4444-4444-8444-444444444444'
  ) as { evidence: { id: string } };
  assert.equal(result.evidence.id, 'evidence-1');
  assert.deepEqual(calls[0]?.values, [
    tenantId,
    projectId,
    runId,
    '44444444-4444-4444-8444-444444444444'
  ]);
  assert.match(calls[0]?.sql ?? '', /e\.payload/);
});

test('evidence payload retrieval rejects malformed evidence identifiers', async () => {
  const { controller, calls } = controllerFor(true);
  await assert.rejects(
    controller.getEvidence(request, projectId, runId, 'not-a-uuid'),
    /INVALID_EVIDENCE_ID/
  );
  assert.equal(calls.length, 0);
});
