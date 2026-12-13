import { createHash } from 'node:crypto';

export interface RuntimeSource { path: string; sha: string; content: string }

const RULES: Array<{ code: string; severity: 'warning' | 'error'; expression: RegExp; message: string }> = [
  { code: 'DYNAMIC_EVAL', severity: 'error', expression: /\beval\s*\(/g, message: 'Dynamic eval can execute untrusted input; replace it with explicit parsing or dispatch.' },
  { code: 'DYNAMIC_FUNCTION_CONSTRUCTOR', severity: 'error', expression: /\bnew\s+Function\s*\(/g, message: 'The Function constructor dynamically compiles code and should not process untrusted input.' },
  { code: 'UNSAFE_CHILD_PROCESS_EXEC', severity: 'warning', expression: /\b(?:exec|execSync)\s*\(\s*[^'"\s]/g, message: 'Review shell command construction for injection; prefer fixed executables and argument arrays.' },
  { code: 'TLS_VERIFICATION_DISABLED', severity: 'error', expression: /\brejectUnauthorized\s*:\s*false\b/gi, message: 'TLS certificate verification is disabled.' },
  { code: 'WILDCARD_CORS', severity: 'warning', expression: /(?:Access-Control-Allow-Origin|origin)\s*[:=]\s*['"]\*['"]/gi, message: 'Wildcard CORS origin may expose authenticated resources to unintended origins.' },
  { code: 'UNSAFE_HTML_SINK', severity: 'warning', expression: /\b(?:innerHTML|outerHTML)\s*=/g, message: 'Review HTML injection risk; avoid assigning untrusted strings to HTML sinks.' },
  { code: 'DISABLED_TLS_IN_NODE', severity: 'error', expression: /\bNODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]?0\b/g, message: 'Node TLS verification is globally disabled.' }
];

export function inspectRuntimeSecurityPatterns(files: RuntimeSource[]) {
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
    adapter: 'static-runtime-security-patterns',
    dimensionMappingVersion: 'agenthub-12d-v1',
    dimension: 'D12',
    check: 'unsafe_runtime_and_injection_patterns',
    outcome: findings.some(item => item.severity === 'error') ? 'failed' : findings.length ? 'warning' : files.length ? 'passed' : 'not_applicable',
    filesScanned: files.length,
    findings,
    limitations: [
      'Static pattern matching only; findings require code review and may be false positives.',
      'A clean scan cannot establish application security or detect all injection, authentication or authorization flaws.',
      'Only bounded source files retrieved from the pinned Git commit are inspected.',
      'No code is executed and no network requests are made by this diagnostic.'
    ]
  };
  return { ...evidence, sha256: createHash('sha256').update(JSON.stringify(evidence)).digest('hex') };
}
