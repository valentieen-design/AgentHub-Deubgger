import test from 'node:test';
import assert from 'node:assert/strict';
import { createRepositoryInventory } from '../../services/worker/src/repository-diagnostic';

test('repository inventory classifies file extensions and hashes the pinned tree evidence', () => {
  const result = createRepositoryInventory({
    repositoryId: '12345',
    fullName: 'example/service',
    commitSha: 'a'.repeat(40),
    treeSha: 'b'.repeat(40),
    defaultBranch: 'main',
    fileCount: 3,
    files: [
      { path: 'src/index.ts', size: 100, sha: '1'.repeat(40) },
      { path: 'src/api.ts', size: 120, sha: '2'.repeat(40) },
      { path: 'README.md', size: 50, sha: '3'.repeat(40) }
    ],
    limitations: []
  });
  assert.equal(result.outcome, 'passed');
  assert.equal(result.dimension, 'D1');
  assert.deepEqual(result.languageHints, [
    { extension: 'ts', fileCount: 2 },
    { extension: 'md', fileCount: 1 }
  ]);
  assert.match(result.sha256, /^[a-f0-9]{64}$/);
});

test('empty repository inventory is not reported as a successful scan', () => {
  const result = createRepositoryInventory({
    repositoryId: '12345',
    fullName: 'example/empty',
    commitSha: 'a'.repeat(40),
    treeSha: 'b'.repeat(40),
    defaultBranch: 'main',
    fileCount: 0,
    files: [],
    limitations: []
  });
  assert.equal(result.outcome, 'failed');
});
