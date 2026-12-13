import test from 'node:test';
import assert from 'node:assert/strict';
import { expiredSandboxDispatchTransition } from '../../services/worker/src/recovery-policy.js';

test('expired sandbox dispatch is failed only when no remote dispatch could have started', () => {
  assert.equal(expiredSandboxDispatchTransition('prepared'), 'failed');
  assert.equal(expiredSandboxDispatchTransition('dispatching'), 'unknown');
  assert.equal(expiredSandboxDispatchTransition('unknown'), null);
  assert.equal(expiredSandboxDispatchTransition('completed'), null);
  assert.equal(expiredSandboxDispatchTransition('failed'), null);
});
