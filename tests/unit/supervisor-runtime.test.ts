import test from 'node:test';
import assert from 'node:assert/strict';
import { ModelGateway } from '../../services/agent-runtime/src/model-gateway.js';
import { SupervisorRuntime, validateSupervisorPlan, type SupervisorLimits } from '../../services/agent-runtime/src/supervisor.js';

const plan = {
  version: 1,
  tasks: [
    { id: 'inspect-source', agentId: 'debugging-specialist', objective: 'Inspect the supplied source evidence.', dependsOn: [] },
    { id: 'verify-findings', agentId: 'qa-verification', objective: 'Independently verify the diagnostic findings.', dependsOn: ['inspect-source'] },
  ],
};

function runtime(response: string, limits: SupervisorLimits = {}) {
  const gateway = new ModelGateway({
    id: 'test',
    async complete() {
      return { provider: 'test-provider', model: 'test-model', content: response, finishReason: 'stop' };
    },
  });
  return new SupervisorRuntime(gateway, limits);
}

test('validates a bounded specialist plan and dependencies', () => {
  assert.deepEqual(validateSupervisorPlan(plan), plan);
});

test('rejects unknown specialists, missing dependencies and cycles', () => {
  assert.throws(() => validateSupervisorPlan({ version: 1, tasks: [{ ...plan.tasks[0], agentId: 'root-shell' }] }), /SUPERVISOR_AGENT_NOT_ALLOWED/);
  assert.throws(() => validateSupervisorPlan({ version: 1, tasks: [{ ...plan.tasks[0], dependsOn: ['missing-task'] }] }), /SUPERVISOR_DEPENDENCY_NOT_FOUND/);
  assert.throws(() => validateSupervisorPlan({ version: 1, tasks: [
    { ...plan.tasks[0], dependsOn: ['verify-findings'] },
    plan.tasks[1],
  ] }), /SUPERVISOR_DEPENDENCY_CYCLE/);
});

test('executes registered handlers in dependency order and returns bounded outputs', async () => {
  const calls: string[] = [];
  const supervisor = runtime(JSON.stringify(plan));
  const result = await supervisor.run({
    runId: '550e8400-e29b-41d4-a716-446655440000',
    request: 'Inspect and verify this source revision.',
    handlers: {
      'debugging-specialist': async ({ task }) => { calls.push(task.id); return 'diagnostic evidence'; },
      'qa-verification': async ({ task, dependencyOutputs }) => {
        calls.push(task.id);
        assert.equal(dependencyOutputs['inspect-source'], 'diagnostic evidence');
        return 'independent verification';
      },
    },
  });
  assert.deepEqual(calls, ['inspect-source', 'verify-findings']);
  assert.equal(result.outputs.length, 2);
  assert.equal(result.model.name, 'test-model');
});

test('fails closed when a specialist handler is missing', async () => {
  await assert.rejects(() => runtime(JSON.stringify(plan)).run({
    runId: 'run-123',
    request: 'Inspect and verify this source revision.',
    handlers: {},
  }), /SPECIALIST_HANDLER_NOT_REGISTERED/);
});

test('rejects malformed model output and over-budget plans', async () => {
  await assert.rejects(() => runtime('not json').plan('Inspect this source revision.'), /SUPERVISOR_PLAN_NOT_VALID_JSON/);
  await assert.rejects(() => runtime(JSON.stringify(plan), { maxTasks: 1 }).plan('Inspect this source revision.'), /SUPERVISOR_PLAN_SHAPE_INVALID/);
});

test('enforces the supervisor deadline even when a handler ignores its abort signal', async () => {
  const supervisor = runtime(JSON.stringify({ version: 1, tasks: [plan.tasks[0]] }), { maxExecutionMs: 1000 });
  await assert.rejects(() => supervisor.run({
    runId: 'run-timeout',
    request: 'Inspect this source revision within the execution budget.',
    handlers: {
      'debugging-specialist': async () => new Promise<string>(() => undefined),
    },
  }), /SUPERVISOR_EXECUTION_BUDGET_EXCEEDED/);
});

test('rejects unsafe supervisor budget configuration', () => {
  assert.throws(() => runtime(JSON.stringify(plan), { maxExecutionMs: 1 }), /SUPERVISOR_EXECUTION_BUDGET_INVALID/);
});
