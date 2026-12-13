import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluatePolicy } from '../../packages/policy/src/policy';
import { transitionRun } from '../../services/orchestrator/src/run-machine';
import { CapabilityRegistry } from '../../services/debugger/src/capability-registry';
import { evaluateRepair } from '../../services/debugger/src/repair-gate';

test('policy denies cross-tenant access at every autonomy level', () => {
  for (const autonomy of ['A0','A1','A2','A3','A4'] as const) {
    const result = evaluatePolicy({ tenantId: 'tenant-a', resourceTenantId: 'tenant-b', actorId: 'actor', action: 'read', autonomy, policyVersion: 'test-v2' });
    assert.equal(result.allowed, false);
  }
});

test('repository write approval is bound to tenant, actor, action, resource and expiry', () => {
  const context = { tenantId: 'tenant-a', resourceTenantId: 'tenant-a', resourceId: 'repo-1', actorId: 'actor', action: 'repository_write' as const, autonomy: 'A4' as const, policyVersion: 'test-v2' };
  assert.equal(evaluatePolicy(context).requiresApproval, true);
  const approval = { id: 'approval-1', tenantId: 'tenant-a', approverId: 'reviewer', action: 'repository_write' as const, resourceId: 'repo-1', expiresAt: new Date(Date.now() + 60_000).toISOString() };
  assert.equal(evaluatePolicy({ ...context, approval }).allowed, true);
  assert.equal(evaluatePolicy({ ...context, approval: { ...approval, approverId: 'actor' } }).allowed, false);
  assert.equal(evaluatePolicy({ ...context, approval: { ...approval, resourceId: 'other-repo' } }).allowed, false);
});

test('policy always denies production deployment and raw secret reads', () => {
  const base = { tenantId: 'tenant-a', resourceTenantId: 'tenant-a', actorId: 'actor', autonomy: 'A4' as const, policyVersion: 'test-v2' };
  assert.equal(evaluatePolicy({ ...base, action: 'production_deploy' }).allowed, false);
  assert.equal(evaluatePolicy({ ...base, action: 'secret_read' }).allowed, false);
});

test('run state machine rejects skipping independent verification', () => {
  const run = { id: 'run-1', tenantId: 'tenant-a', status: 'running' as const, attempt: 1, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', revision: 'a'.repeat(40) };
  assert.throws(() => transitionRun(run, 'succeeded'), /Invalid run transition/);
  assert.equal(transitionRun(run, 'verifying').status, 'verifying');
});

test('capability registry reports only implemented canonical dimensions as experimental', () => {
  const registry = new CapabilityRegistry();
  const dimensions = registry.list();
  assert.equal(dimensions.length, 12);
  const experimental = dimensions.filter(item => item.support === 'experimental').map(item => item.dimension).sort();
  assert.deepEqual(experimental, [
    'D10_CRYPTOGRAPHY',
    'D11_CLOCK_TEMPORAL',
    'D3_SEMANTICS_TYPES',
    'D4_CONTROL_DATA_FLOW',
    'D6_CONCURRENCY_DISTRIBUTION',
    'D7_MEMORY_RESOURCES',
    'D8_BINARY_ABI_INSTRUCTIONS',
    'D12_INFRASTRUCTURE_SECURITY',
    'D1_SOURCE_REPOSITORY',
    'D2_SYNTAX_GRAMMAR'
  ].sort());
  for (const dimension of dimensions.filter(item => item.support === 'unsupported')) {
    assert.match(dimension.limitations.join(' '), /No executable adapter/);
  }
});

test('repair gate rejects a patch without independent verification and test evidence', () => {
  const result = evaluateRepair({ reproductionPassed: true, unitTestsPassed: true, integrationTestsPassed: false, securityChecksPassed: true, independentVerifier: false, patchHash: 'a'.repeat(64), sourceRevision: 'b'.repeat(40), limitations: [] });
  assert.equal(result.accepted, false);
  assert.ok(result.blockers.some(item => item.includes('Integration tests')));
  assert.ok(result.blockers.some(item => item.includes('Independent verification')));
});
