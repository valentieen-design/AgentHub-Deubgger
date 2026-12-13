import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectAccessibilitySemantics } from '../../services/worker/src/accessibility-audit';

test('cross-cutting accessibility flags images and form controls without accessible names', () => {
  const result = inspectAccessibilitySemantics([{
    path: 'src/form.tsx',
    sha: 'a'.repeat(40),
    content: [
      'export function Form() {',
      '  return <form><img src="/logo.svg" /><input id="email" /><button /></form>;',
      '}'
    ].join('\n')
  }]);
  assert.equal(result.dimension, 'CROSS_CUTTING_ACCESSIBILITY');
  assert.equal(result.outcome, 'warning');
  assert.ok(result.findings.some(item => item.code === 'IMAGE_ALT_MISSING'));
  assert.ok(result.findings.some(item => item.code === 'FORM_CONTROL_NAME_MISSING'));
  assert.ok(result.findings.some(item => item.code === 'EMPTY_INTERACTIVE_ELEMENT'));
});

test('cross-cutting accessibility accepts labelled controls and decorative images with explicit alt', () => {
  const result = inspectAccessibilitySemantics([{
    path: 'src/accessible.tsx',
    sha: 'b'.repeat(40),
    content: [
      'export function Form() {',
      '  return <form><label htmlFor="email">Email</label><input id="email" /><img src="/decoration.svg" alt="" /><button aria-label="Save" />;</form>;',
      '}'
    ].join('\n')
  }]);
  assert.equal(result.outcome, 'passed');
  assert.equal(result.findingCount, 0);
});

test('cross-cutting accessibility ignores files outside TSX and JSX', () => {
  assert.equal(inspectAccessibilitySemantics([{
    path: 'src/index.ts',
    sha: 'c'.repeat(40),
    content: 'export const ok = true;'
  }]).outcome, 'not_applicable');
});
