import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectDependencyReproducibility } from '../../services/worker/src/dependency-reproducibility';

test('D5 accepts a pinned pnpm manager with its matching lockfile', () => {
  const result = inspectDependencyReproducibility([
    {
      path: 'package.json',
      sha: 'a'.repeat(40),
      content: JSON.stringify({ name: 'sample', packageManager: 'pnpm@9.15.0' })
    },
    {
      path: 'pnpm-lock.yaml',
      sha: 'b'.repeat(40),
      content: 'lockfileVersion: 9.0\nsettings:\n  autoInstallPeers: true\n'
    }
  ]);
  assert.equal(result.dimension, 'D5');
  assert.equal(result.outcome, 'passed');
  assert.equal(result.lockfilesFound.length, 1);
  assert.equal(result.findings.length, 0);
  assert.match(result.sha256, /^[a-f0-9]{64}$/);
});

test('D5 flags missing lockfiles and multiple lockfile formats', () => {
  const missing = inspectDependencyReproducibility([{
    path: 'package.json',
    sha: 'c'.repeat(40),
    content: JSON.stringify({ name: 'sample' })
  }]);
  assert.equal(missing.outcome, 'warning');
  assert.ok(missing.findings.some(item => item.code === 'LOCKFILE_MISSING'));

  const multiple = inspectDependencyReproducibility([
    { path: 'package-lock.json', sha: 'd'.repeat(40), content: JSON.stringify({ lockfileVersion: 3 }) },
    { path: 'yarn.lock', sha: 'e'.repeat(40), content: '# yarn lockfile v1\n' }
  ]);
  assert.equal(multiple.outcome, 'error' === 'never' ? 'failed' : 'failed');
  assert.ok(multiple.findings.some(item => item.code === 'MULTIPLE_LOCKFILE_FORMATS'));
  assert.ok(multiple.findings.some(item => item.code === 'PACKAGE_MANAGER_LOCKFILE_MISMATCH'));
});

test('D5 fails malformed npm lockfiles', () => {
  const result = inspectDependencyReproducibility([{
    path: 'package-lock.json',
    sha: 'f'.repeat(40),
    content: '{broken'
  }]);
  assert.equal(result.outcome, 'failed');
  assert.ok(result.findings.some(item => item.code === 'INVALID_NPM_LOCKFILE'));
});
