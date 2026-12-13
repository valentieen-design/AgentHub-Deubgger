import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectTemporalPatterns } from '../../services/worker/src/temporal-audit';

test('D11 detects wall-clock durations and timezone-ambiguous date handling', () => {
  const result = inspectTemporalPatterns([{
    path: 'src/time.ts',
    sha: 'b'.repeat(40),
    content: [
      'const elapsed = Date.now() - startedAt;',
      "const day = new Date('2026-12-13');",
      "const parsed = Date.parse('2026-12-13 09:30');",
      'const label = new Date().toLocaleString();'
    ].join('\n')
  }]);
  assert.equal(result.dimension, 'D11');
  assert.equal(result.outcome, 'warning');
  assert.ok(result.findings.some(item => item.code === 'WALL_CLOCK_USED_FOR_DURATION'));
  assert.ok(result.findings.some(item => item.code === 'DATE_ONLY_PARSE_TIMEZONE_AMBIGUITY'));
  assert.ok(result.findings.some(item => item.code === 'DATE_PARSE_WITHOUT_ZONE'));
  assert.ok(result.findings.some(item => item.code === 'LOCALE_FORMAT_WITHOUT_TIMEZONE'));
});

test('D11 accepts monotonic elapsed-time measurement without false positives', () => {
  const result = inspectTemporalPatterns([{
    path: 'src/clock.ts',
    sha: 'c'.repeat(40),
    content: 'const elapsed = performance.now() - startedAt;'
  }]);
  assert.equal(result.outcome, 'passed');
  assert.equal(result.findings.length, 0);
});
