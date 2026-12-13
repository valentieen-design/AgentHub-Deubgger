import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluatePolicy } from '../../packages/policy/src/policy';

const base = { tenantId: 'tenant-a', resourceTenantId: 'tenant-a', actorId: 'actor', resourceId: 'repo-1', policyVersion: 'test-v2' };

test('policy denies cross-tenant requests at every autonomy level', () => {
  for (const autonomy of ['A0', 'A1', 'A2', 'A3', 'A4'] as const) {
    assert.equal(evaluatePolicy({ ...base, resourceTenantId: 'tenant-b', action: 'read', autonomy }).allowed, false);
  }
});

test('autonomy levels grant only their documented action set', () => {
  assert.equal(evaluatePolicy({ ...base, action: 'sandbox_execute', autonomy: 'A1' }).allowed, false);
  assert.equal(evaluatePolicy({ ...base, action: 'sandbox_execute', autonomy: 'A2' }).allowed, true);
  assert.equal(evaluatePolicy({ ...base, action: 'propose_patch', autonomy: 'A2' }).allowed, false);
  assert.equal(evaluatePolicy({ ...base, action: 'propose_patch', autonomy: 'A3' }).allowed, true);
  assert.equal(evaluatePolicy({ ...base, action: 'repository_write', autonomy: 'A4' }).allowed, false);
});

test('repository writes require a valid, scoped, unexpired approval from another principal', () => {
  const context = { ...base, action: 'repository_write' as const, autonomy: 'A4' as const };
  assert.equal(evaluatePolicy(context).requiresApproval, true);
  const approval = { id: 'approval-1', tenantId: 'tenant-a', approverId: 'reviewer', action: 'repository_write' as const, resourceId: 'repo-1', expiresAt: new Date(Date.now() + 60_000).toISOString() };
  assert.equal(evaluatePolicy({ ...context, approval }).allowed, true);
  assert.equal(evaluatePolicy({ ...context, approval: { ...approval, approverId: 'actor' } }).allowed, false);
  assert.equal(evaluatePolicy({ ...context, approval: { ...approval, tenantId: 'tenant-b' } }).allowed, false);
  assert.equal(evaluatePolicy({ ...context, approval: { ...approval, resourceId: 'repo-2' } }).allowed, false);
  assert.equal(evaluatePolicy({ ...context, approval: { ...approval, expiresAt: new Date(Date.now() - 60_000).toISOString() } }).allowed, false);
});

test('production deployment and raw secret reads are always denied', () => {
  for (const autonomy of ['A0', 'A1', 'A2', 'A3', 'A4'] as const) {
    assert.equal(evaluatePolicy({ ...base, action: 'production_deploy', autonomy }).allowed, false);
    assert.equal(evaluatePolicy({ ...base, action: 'secret_read', autonomy }).allowed, false);
  }
});

test('missing identity and policy version fail closed', () => {
  assert.equal(evaluatePolicy({ ...base, tenantId: '', action: 'read', autonomy: 'A4' }).allowed, false);
  assert.equal(evaluatePolicy({ ...base, policyVersion: '', action: 'read', autonomy: 'A4' }).allowed, false);
});
