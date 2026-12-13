import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectTypeScriptSemantics } from '../../services/worker/src/typescript-semantics';

test('D3 reports bounded TypeScript semantic type incompatibilities with source locations', () => {
  const result = inspectTypeScriptSemantics([{
    path:'src/example.ts',
    sha:'a'.repeat(40),
    content:"const answer: number = 'not a number';"
  }]);
  assert.equal(result.dimension,'D3');
  assert.equal(result.outcome,'failed');
  assert.ok(result.findings.some(item => item.code===2322 && item.path==='src/example.ts' && item.line===1));
  assert.match(JSON.stringify(result.sha256 ?? 'not-signed'),/not-signed/);
});

test('D3 accepts compatible local declarations', () => {
  const result = inspectTypeScriptSemantics([{
    path:'src/example.ts',
    sha:'b'.repeat(40),
    content:'const answer: number = 42;'
  }]);
  assert.equal(result.outcome,'passed');
  assert.equal(result.findings.length,0);
});

test('D3 excludes missing external dependency declarations and reports no source when absent', () => {
  const external = inspectTypeScriptSemantics([{
    path:'src/example.ts',
    sha:'c'.repeat(40),
    content:"import { thing } from 'missing-external-package'; void thing;"
  }]);
  assert.equal(external.outcome,'passed');
  assert.equal(inspectTypeScriptSemantics([]).outcome,'not_applicable');
});
