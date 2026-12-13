import test from 'node:test';
import assert from 'node:assert/strict';
import { ServiceUnavailableException } from '@nestjs/common';
import { HealthController } from '../../apps/api/src/modules/health.controller';
import type { DatabaseService } from '../../apps/api/src/database/database.service';

function controller(status: 'up' | 'down' | 'not_configured', latencyMs = 2) {
  let checks = 0;
  const database = {
    check: async () => { checks += 1; return { status, latencyMs }; },
  } as unknown as DatabaseService;
  return { instance: new HealthController(database), getChecks: () => checks };
}

test('liveness reports process health without touching the database', () => {
  const { instance, getChecks } = controller('down');
  assert.equal(instance.health().status, 'ok');
  assert.equal(instance.live().service, 'agenthub-api');
  assert.equal(getChecks(), 0);
});

test('readiness returns ready only when the required database is reachable', async () => {
  const { instance, getChecks } = controller('up', 7);
  const result = await instance.readiness();
  assert.equal(result.status, 'ready');
  assert.equal(result.checks.database, 'up');
  assert.equal(result.checks.worker, 'separate_service');
  assert.equal(result.databaseLatencyMs, 7);
  assert.equal(getChecks(), 1);
});

test('readiness fails closed when the database is down', async () => {
  const { instance } = controller('down', 31);
  await assert.rejects(instance.readiness(), (error: unknown) => {
    assert.ok(error instanceof ServiceUnavailableException);
    assert.equal(error.getStatus(), 503);
    const response = error.getResponse() as { status: string; checks: { database: string } };
    assert.equal(response.status, 'not_ready');
    assert.equal(response.checks.database, 'down');
    return true;
  });
});

test('readiness fails closed when the database is not configured', async () => {
  const { instance } = controller('not_configured');
  await assert.rejects(instance.readiness(), (error: unknown) => error instanceof ServiceUnavailableException);
});
