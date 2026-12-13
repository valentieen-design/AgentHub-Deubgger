import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluatePolicy } from '../../packages/policy/src/policy';
import { transitionRun } from '../../services/orchestrator/src/run-machine';
import { CapabilityRegistry } from '../../services/debugger/src/capability-registry';
import { evaluateRepair } from '../../services/debugger/src/repair-gate';

test('policy denies cross-tenant access at every autonomy level', () => {
  for (const autonomy of ['A0','A1','A2','A3','A4'] as const) {
    const result = evaluatePolicy({ tenantId: 'tenant-a', resourceTenantId: 'tenant-b', actorId: 'actor', action: 'read', autonomy, policyVersion: 'test-v1' });
    assert.equal(result.allowed, false);
  }
});

test('policy requires explicit approval for repository writes', () => {
  const context = { tenantId: 'tenant-a', resourceTenantId: 'tenant-a', actorId: 'actor', action: 'repository_write' as const, autonomy: 'A2' as const, policyVersion: 'test-v1' };
  assert.equal(evaluatePolicy(context).requiresApproval, true);
  assert.equal(evaluatePolicy(context).allowed, false);
  assert.equal(evaluatePolicy({ ...context, approvedBy: 'reviewer' }).allowed, true);
});

test('policy always denies production deployment and raw secret reads', () => {
  const base = { tenantId: 'tenant-a', resourceTenantId: 'tenant-a', actorId: 'actor', autonomy: 'A4' as const, policyVersion: 'test-v1' };
  assert.equal(evaluatePolicy({ ...base, action: 'production_deploy' }).allowed, false);
  assert.equal(evaluatePolicy({ ...base, action: 'secret_read' }).allowed, false);
});

test('run state machine rejects skipping independent verification', () => {
  const run = { id: 'run-1', tenantId: 'tenant-a', status: 'running' as const, attempt: 1, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', revision: 'a'.repeat(40) };
  assert.throws(() => transitionRun(run, 'succeeded'), /Invalid run transition/);
  assert.equal(transitionRun(run, 'verifying').status, 'verifying');
});

test('capability registry does not overstate unimplemented D4-D12 adapters', () => {
  const registry = new CapabilityRegistry();
  const dimensions = registry.list();
  assert.equal(dimensions.length, 12);
  for (const dimension of dimensions.filter(item => item.dimension !== 'D1_SOURCE_REPOSITORY' && item.dimension !== 'D2_SYNTAX_GRAMMAR' && item.dimension !== 'D3_SEMANTICS_TYPES')) {
    assert.equal(dimension.support, 'experimental');
    assert.match(dimension.limitations.join(' '), /No executable adapter/);
  }
});

test('repair gate rejects a patch without independent verification and test evidence', () => {
  const result = evaluateRepair({ reproductionPassed: true, unitTestsPassed: true, integrationTestsPassed: false, securityChecksPassed: true, independentVerifier: false, patchHash: 'a'.repeat(64), sourceRevision: 'b'.repeat(40), limitations: [] });
  assert.equal(result.accepted, false);
  assert.ok(result.blockers.some(item => item.includes('Integration tests')));
  assert.ok(result.blockers.some(item => item.includes('Independent verification')));
});
