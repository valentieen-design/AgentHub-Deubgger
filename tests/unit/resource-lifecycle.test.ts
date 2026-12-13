import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectResourceLifecycle } from '../../services/worker/src/resource-lifecycle';

test('D7 flags intervals, listeners, workers, sockets and streams without local cleanup', () => {
  const result=inspectResourceLifecycle([{
    path:'src/resources.ts',
    sha:'a'.repeat(40),
    content:[
      'const timer = setInterval(tick, 1000);',
      "window.addEventListener('resize', onResize);",
      "const worker = new Worker('worker.js');",
      "const socket = new WebSocket('wss://example.invalid');",
      'const stream = fs.createReadStream(file);'
    ].join('\n')
  }]);
  assert.equal(result.dimension,'D7');
  assert.equal(result.outcome,'warning');
  for(const code of ['RESOURCE_CLEANUP_MISSING_INTERVAL','RESOURCE_CLEANUP_MISSING_LISTENER','RESOURCE_CLEANUP_MISSING_WORKER','RESOURCE_CLEANUP_MISSING_WEBSOCKET','RESOURCE_CLEANUP_MISSING_STREAM']) {
    assert.ok(result.findings.some(item=>item.code===code),code);
  }
});

test('D7 accepts resources with matching local cleanup patterns', () => {
  const result=inspectResourceLifecycle([{
    path:'src/resources.ts',
    sha:'b'.repeat(40),
    content:[
      'const timer = setInterval(tick, 1000); clearInterval(timer);',
      "window.addEventListener('resize', onResize); window.removeEventListener('resize', onResize);",
      "const worker = new Worker('worker.js'); worker.terminate();",
      "const socket = new WebSocket('wss://example.invalid'); socket.close();",
      'const stream = fs.createReadStream(file); stream.destroy();'
    ].join('\n')
  }]);
  assert.equal(result.outcome,'passed');
  assert.equal(result.findings.length,0);
});

test('D7 does not treat WebSocket close as stream cleanup', () => {
  const result=inspectResourceLifecycle([{
    path:'src/mixed.ts',
    sha:'c'.repeat(40),
    content:"const socket = new WebSocket('wss://example.invalid'); socket.close(); const stream = fs.createReadStream(file);"
  }]);
  assert.ok(result.findings.some(item=>item.code==='RESOURCE_CLEANUP_MISSING_STREAM'));
});

test('D7 reports not applicable without source files', () => {
  assert.equal(inspectResourceLifecycle([]).outcome,'not_applicable');
});
