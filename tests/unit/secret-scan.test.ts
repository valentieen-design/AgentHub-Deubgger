import test from 'node:test';
import assert from 'node:assert/strict';
import { scanForSecretPatterns } from '../../services/worker/src/secret-scan';

test('D12 detects likely hard-coded secrets without persisting matched values', () => {
  const value = 'sample-secret-value-12345';
  const result = scanForSecretPatterns([{
    path: 'src/config.ts',
    sha: 'a'.repeat(40),
    content: `export const client_secret = "${value}";`
  }]);
  assert.equal(result.dimension, 'D12');
  assert.equal(result.outcome, 'failed');
  assert.equal(result.findingCount, 1);
  assert.equal(result.findings[0]?.path, 'src/config.ts');
  assert.equal(result.findings[0]?.line, 1);
  assert.equal(result.findings[0]?.kind, 'generic_secret_assignment');
  assert.equal(JSON.stringify(result).includes(value), false);
  assert.match(result.sha256, /^[a-f0-9]{64}$/);
});

test('D12 ignores documented placeholders and reports not applicable on empty input', () => {
  const placeholder = scanForSecretPatterns([{
    path: 'src/config.ts',
    sha: 'b'.repeat(40),
    content: 'const apiKey = "your_api_key_here";'
  }]);
  assert.equal(placeholder.findingCount, 0);
  assert.equal(placeholder.outcome, 'passed');

  const empty = scanForSecretPatterns([]);
  assert.equal(empty.outcome, 'not_applicable');
});
