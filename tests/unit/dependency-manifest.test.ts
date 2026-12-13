import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectDependencyManifests } from '../../services/worker/src/dependency-manifest';

test('D12 inventories dependencies without executing package scripts', () => {
  const result = inspectDependencyManifests([{
    path: 'package.json',
    sha: 'a'.repeat(40),
    content: JSON.stringify({
      name: 'sample-app',
      dependencies: { next: '^15.0.0' },
      devDependencies: { typescript: '^5.0.0', tsx: '^4.0.0' },
      scripts: { postinstall: 'node setup.js' }
    })
  }]);
  assert.equal(result.dimension, 'D12');
  assert.equal(result.outcome, 'passed');
  assert.equal(result.manifestsAnalysed, 1);
  assert.equal(result.packages[0]?.dependencies, 1);
  assert.equal(result.packages[0]?.devDependencies, 2);
  assert.deepEqual(result.packages[0]?.lifecycleScripts, ['postinstall']);
  assert.equal(result.findings[0]?.code, 'LIFECYCLE_SCRIPT_PRESENT');
  assert.match(result.sha256, /^[a-f0-9]{64}$/);
});

test('D12 reports malformed package manifests as failed', () => {
  const result = inspectDependencyManifests([{
    path: 'package.json',
    sha: 'b'.repeat(40),
    content: '{not-json'
  }]);
  assert.equal(result.outcome, 'failed');
  assert.equal(result.findings[0]?.code, 'INVALID_PACKAGE_JSON');
});

test('D12 reports not applicable when no root package manifest is present', () => {
  const result = inspectDependencyManifests([{
    path: 'src/index.ts',
    sha: 'c'.repeat(40),
    content: 'export {}'
  }]);
  assert.equal(result.outcome, 'not_applicable');
});
