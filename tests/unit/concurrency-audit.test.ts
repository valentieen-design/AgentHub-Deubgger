import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectConcurrencyPatterns } from '../../services/worker/src/concurrency-audit';

test('D6 flags async forEach callbacks, bare async operations and unobserved async event handlers', () => {
  const result=inspectConcurrencyPatterns([{
    path:'src/jobs.ts',
    sha:'a'.repeat(40),
    content:[
      'async function run(items) {',
      '  items.forEach(async item => { await save(item); });',
      '  publish("started");',
      '}',
      'emitter.on("job", async () => { await save({}); });'
    ].join('\n')
  }]);
  assert.equal(result.dimension,'D6');
  assert.equal(result.outcome,'warning');
  assert.ok(result.findings.some(item=>item.code==='ASYNC_CALLBACK_NOT_JOINED'));
  assert.ok(result.findings.some(item=>item.code==='UNAWAITED_ASYNC_OPERATION'));
  assert.ok(result.findings.some(item=>item.code==='ASYNC_EVENT_HANDLER_UNOBSERVED'));
});

test('D6 does not flag awaited async operations or Promise.all map patterns', () => {
  const result=inspectConcurrencyPatterns([{
    path:'src/jobs.ts',
    sha:'b'.repeat(40),
    content:'async function run(items) { await Promise.all(items.map(async item => save(item))); }'
  }]);
  assert.equal(result.outcome,'passed');
  assert.equal(result.findings.length,0);
});

test('D6 does not flag synchronous filesystem operations as unawaited promises', () => {
  const result=inspectConcurrencyPatterns([{
    path:'src/sync.ts',
    sha:'c'.repeat(40),
    content:"async function run() { readFileSync('input'); writeFileSync('output','x'); }"
  }]);
  assert.equal(result.findings.length,0);
});

test('D6 reports not applicable without source files', () => {
  assert.equal(inspectConcurrencyPatterns([]).outcome,'not_applicable');
});
