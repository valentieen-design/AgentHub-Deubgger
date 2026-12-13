import test from 'node:test';
import assert from 'node:assert/strict';
import { AgentsController } from '../../apps/api/src/modules/agents.controller';

test('agent catalog exposes all specialist definitions without claiming runtime execution', () => {
  const result = new AgentsController().catalog();
  assert.equal(result.agents.length, 16);
  assert.equal(new Set(result.agents.map(agent => agent.id)).size, 16);
  assert.equal(result.runtime.executionEnabled, false);
  assert.equal(result.runtime.status, 'not_configured');
  assert.ok(result.agents.every(agent => agent.availability === 'defined' && agent.execution === 'not_connected'));
});
