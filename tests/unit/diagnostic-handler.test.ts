import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectRevisionReference } from '../../services/worker/src/diagnostic-handler';

test('D1 revision adapter accepts a pinned revision reference and hashes its evidence', () => {
  const result = inspectRevisionReference({ runId: 'run-1', sourceRevision: 'a1b2c3d4e5f6', attempt: 1 });
  assert.equal(result.dimension, 'D1');
  assert.equal(result.outcome, 'passed');
  assert.match(result.sha256, /^[a-f0-9]{64}$/);
  assert.ok(result.limitations.some((item) => item.includes('not yet been fetched')));
});

test('D1 revision adapter rejects whitespace and malformed references', () => {
  const result = inspectRevisionReference({ runId: 'run-1', sourceRevision: 'not a revision', attempt: 1 });
  assert.equal(result.outcome, 'failed');
  assert.equal(result.check, 'revision_reference_syntax');
});
