import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectControlDataFlow } from '../../services/worker/src/control-data-flow';

test('D4 tracks request-derived values into command, SQL and DOM sinks', () => {
  const result=inspectControlDataFlow([{
    path:'src/handler.ts',
    sha:'a'.repeat(40),
    content:[
      'const command = req.query.command;',
      'exec(command);',
      "const sql = 'SELECT * FROM users WHERE name=' + command;",
      'database.query(sql);',
      'element.innerHTML = command;'
    ].join('\n')
  }]);
  assert.equal(result.dimension,'D4');
  assert.equal(result.outcome,'warning');
  assert.ok(result.findings.some(item=>item.code==='UNTRUSTED_INPUT_TO_COMMAND'));
  assert.ok(result.findings.some(item=>item.code==='UNTRUSTED_INPUT_TO_SQL'));
  assert.ok(result.findings.some(item=>item.code==='UNTRUSTED_INPUT_TO_DOM'));
});

test('D4 does not report sinks with no request-derived values', () => {
  const result=inspectControlDataFlow([{
    path:'src/handler.ts',
    sha:'b'.repeat(40),
    content:"const sql = 'SELECT 1'; database.query(sql); exec('fixed-command');"
  }]);
  assert.equal(result.outcome,'passed');
  assert.equal(result.findings.length,0);
});

test('D4 reports not applicable without retrieved JavaScript or TypeScript', () => {
  assert.equal(inspectControlDataFlow([]).outcome,'not_applicable');
});
