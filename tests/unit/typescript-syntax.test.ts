import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectTypeScriptSyntax } from '../../services/worker/src/typescript-syntax';

test('D2 reports TypeScript parser errors with file and source location', () => {
  const result = inspectTypeScriptSyntax([{
    path: 'src/broken.ts',
    sha: 'a'.repeat(40),
    content: 'const value: = 42;'
  }]);
  assert.equal(result.dimension, 'D2');
  assert.equal(result.outcome, 'failed');
  assert.equal(result.filesAnalysed, 1);
  assert.equal(result.findings[0]?.path, 'src/broken.ts');
  assert.ok((result.findings[0]?.line ?? 0) >= 1);
});

test('D2 accepts syntactically valid TypeScript without executing it', () => {
  const result = inspectTypeScriptSyntax([{
    path: 'src/index.ts',
    sha: 'b'.repeat(40),
    content: 'export const sum = (a: number, b: number): number => a + b;'
  }]);
  assert.equal(result.outcome, 'passed');
  assert.equal(result.findings.length, 0);
  assert.ok(result.limitations.some((item) => item.includes('no type checking')));
});

test('D2 reports not applicable when no supported source files were downloaded', () => {
  const result = inspectTypeScriptSyntax([{ path: 'README.md', sha: 'c'.repeat(40), content: '# Project' }]);
  assert.equal(result.outcome, 'not_applicable');
});
