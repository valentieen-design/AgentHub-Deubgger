import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectRuntimeSecurityPatterns } from '../../services/worker/src/runtime-security';

test('D12 detects dangerous dynamic execution and disabled TLS verification', () => {
  const result = inspectRuntimeSecurityPatterns([{
    path: 'src/unsafe.ts',
    sha: 'a'.repeat(40),
    content: [
      'const result = eval(userInput);',
      'const handler = new Function(source);',
      'const agent = new https.Agent({ rejectUnauthorized: false });'
    ].join('\n')
  }]);
  assert.equal(result.dimension, 'D12');
  assert.equal(result.outcome, 'failed');
  assert.ok(result.findings.some(item => item.code === 'DYNAMIC_EVAL'));
  assert.ok(result.findings.some(item => item.code === 'DYNAMIC_FUNCTION_CONSTRUCTOR'));
  assert.ok(result.findings.some(item => item.code === 'TLS_VERIFICATION_DISABLED'));
});

test('D12 reports review warnings for HTML sinks and wildcard CORS', () => {
  const result = inspectRuntimeSecurityPatterns([{
    path: 'src/web.ts',
    sha: 'b'.repeat(40),
    content: [
      'element.innerHTML = userInput;',
      'const origin = "*"; // Access-Control-Allow-Origin'
    ].join('\n')
  }]);
  assert.equal(result.outcome, 'warning');
  assert.ok(result.findings.some(item => item.code === 'UNSAFE_HTML_SINK'));
  assert.ok(result.findings.some(item => item.code === 'WILDCARD_CORS'));
});

test('D12 reports not applicable when no source files are retrieved', () => {
  assert.equal(inspectRuntimeSecurityPatterns([]).outcome, 'not_applicable');
});
