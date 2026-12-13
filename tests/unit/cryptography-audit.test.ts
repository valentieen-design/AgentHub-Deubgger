import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectCryptographyPatterns } from '../../services/worker/src/cryptography-audit';

test('D10 detects weak hashes, legacy ciphers, static nonces and insecure randomness', () => {
  const result = inspectCryptographyPatterns([{
    path: 'src/crypto.ts',
    sha: 'a'.repeat(40),
    content: [
      "const digest = createHash('md5');",
      "const cipher = createCipher('aes-256-cbc', key);",
      "const iv = Buffer.alloc(16);",
      "const token = Math.random();",
      "if (token === expectedToken) accept();"
    ].join('\n')
  }]);
  assert.equal(result.dimension, 'D10');
  assert.equal(result.outcome, 'failed');
  assert.ok(result.findings.some(item => item.code === 'WEAK_HASH_ALGORITHM'));
  assert.ok(result.findings.some(item => item.code === 'LEGACY_CIPHER_API'));
  assert.ok(result.findings.some(item => item.code === 'STATIC_IV_OR_NONCE'));
  assert.ok(result.findings.some(item => item.code === 'CRYPTOGRAPHIC_RANDOM_USES_MATH_RANDOM'));
  assert.match(result.sha256, /^[a-f0-9]{64}$/);
});

test('D10 reports not applicable without retrieved source', () => {
  assert.equal(inspectCryptographyPatterns([]).outcome, 'not_applicable');
});
