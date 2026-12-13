import { createHash } from 'node:crypto';

export interface TemporalSource { path: string; sha: string; content: string }

const RULES: Array<{ code: string; severity: 'warning' | 'error'; expression: RegExp; message: string }> = [
  { code: 'WALL_CLOCK_USED_FOR_DURATION', severity: 'warning', expression: /\b(?:Date\.now\s*\(\s*\)|new Date\s*\(\s*\)\.getTime\s*\(\s*\))\s*[-+]\s*\w+/g, message: 'Wall-clock time may jump; use a monotonic clock such as performance.now() or process.hrtime.bigint() for elapsed durations.' },
  { code: 'DATE_ONLY_PARSE_TIMEZONE_AMBIGUITY', severity: 'warning', expression: /\bnew Date\s*\(\s*['"]\d{4}-\d{2}-\d{2}['"]\s*\)/g, message: 'Date-only parsing has timezone semantics that may differ from the intended local calendar date.' },
  { code: 'DATE_PARSE_WITHOUT_ZONE', severity: 'warning', expression: /\bDate\.parse\s*\(\s*['"][^'"]+\d{1,2}:\d{2}(?::\d{2})?['"]\s*\)/g, message: 'A timestamp without an explicit UTC offset or timezone can be interpreted differently across environments.' },
  { code: 'LOCAL_DATE_CONSTRUCTOR', severity: 'warning', expression: /\bnew Date\s*\(\s*\d{4}\s*,\s*\w+\s*,\s*\w+/g, message: 'The multi-argument Date constructor uses the host local timezone; confirm that local-time semantics are intended.' },
  { code: 'LOCALE_FORMAT_WITHOUT_TIMEZONE', severity: 'warning', expression: /\btoLocale(?:String|DateString|TimeString)\s*\(\s*\)/g, message: 'Locale formatting without an explicit timezone depends on host configuration.' }
];

export function inspectTemporalPatterns(files: TemporalSource[]) {
  const findings: Array<{ path: string; line: number; code: string; severity: 'warning' | 'error'; message: string }> = [];
  for (const file of files) {
    const lines = file.content.split(/\r?\n/);
    lines.forEach((line, index) => {
      for (const rule of RULES) {
        rule.expression.lastIndex = 0;
        if (rule.expression.test(line)) {
          findings.push({ path: file.path, line: index + 1, code: rule.code, severity: rule.severity, message: rule.message });
        }
      }
    });
  }
  const evidence = {
    adapter: 'static-clock-temporal-pattern-audit',
    dimensionMappingVersion: 'agenthub-12d-v1',
    dimension: 'D11',
    check: 'wall_clock_timezone_and_temporal_patterns',
    outcome: findings.some(item => item.severity === 'error') ? 'failed' : findings.length ? 'warning' : files.length ? 'passed' : 'not_applicable',
    filesScanned: files.length,
    findings,
    limitations: [
      'Static pattern inspection only; it cannot observe clock drift, NTP/PTP synchronization, distributed ordering or scheduler behaviour.',
      'The audit cannot prove that durations, deadlines or retries are correct on every runtime and timezone.',
      'Only bounded TypeScript/JavaScript source files retrieved from the pinned commit are inspected.',
      'A clean result does not replace deterministic replay, trace correlation or live temporal tests.'
    ]
  };
  return { ...evidence, sha256: createHash('sha256').update(JSON.stringify(evidence)).digest('hex') };
}
