import { createHash } from 'node:crypto';

export interface SecretScanSource {
  path: string;
  sha: string;
  content: string;
}

const PATTERNS: Array<{ kind: string; expression: RegExp }> = [
  { kind: 'private_key_block', expression: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g },
  { kind: 'aws_access_key_id', expression: /\bAKIA[0-9A-Z]{16}\b/g },
  { kind: 'github_token', expression: /\bgh[pousr]_[A-Za-z0-9]{30,255}\b/g },
  { kind: 'slack_token', expression: /\bxox[baprs]-[A-Za-z0-9-]{20,}\b/g },
  { kind: 'generic_secret_assignment', expression: /\b(api[_-]?key|access[_-]?token|client[_-]?secret|password|passwd|secret)\b\s*[:=]\s*["']([^"'\s]{12,})["']/gi }
];

const PLACEHOLDERS = /^(?:example|changeme|change_me|placeholder|your[_-].*|<.*>|\$\{.*\}|process\.env\..*|redacted|not[_-]a[_-]secret.*)$/i;

export function scanForSecretPatterns(files: SecretScanSource[]) {
  const findings: Array<{ path: string; line: number; kind: string; fingerprint: string }> = [];
  let filesScanned = 0;
  for (const file of files) {
    filesScanned += 1;
    const lines = file.content.split(/\r?\n/);
    for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
      const line = lines[lineIndex] ?? '';
      for (const pattern of PATTERNS) {
        pattern.expression.lastIndex = 0;
        let match: RegExpExecArray | null;
        while ((match = pattern.expression.exec(line)) !== null) {
          const candidate = pattern.kind === 'generic_secret_assignment' ? match[2] ?? '' : match[0];
          if (PLACEHOLDERS.test(candidate)) continue;
          findings.push({
            path: file.path,
            line: lineIndex + 1,
            kind: pattern.kind,
            fingerprint: createHash('sha256').update(candidate).digest('hex').slice(0, 16)
          });
          if (match[0].length === 0) pattern.expression.lastIndex += 1;
        }
      }
    }
  }
  const uniqueFindings = [...new Map(findings.map((finding) =>
    [`${finding.path}:${finding.line}:${finding.kind}:${finding.fingerprint}`, finding]
  )).values()];
  const evidence = {
    adapter: 'static-secret-pattern-scanner',
    dimensionMappingVersion: 'agenthub-12d-v1',
    dimension: 'D12',
    check: 'tracked_source_secret_patterns',
    outcome: uniqueFindings.length > 0 ? 'failed' : filesScanned > 0 ? 'passed' : 'not_applicable',
    filesScanned,
    findingCount: uniqueFindings.length,
    findings: uniqueFindings,
    limitations: [
      'Pattern-based static scan only; findings require human validation and may include false positives.',
      'Raw matched values are never included in evidence; only file, line, type and a short one-way fingerprint are stored.',
      'This scan cannot prove absence of secrets, detect every encoding or identify credentials outside retrieved source files.',
      'No repository code, package scripts or network requests were executed.'
    ]
  };
  return { ...evidence, sha256: createHash('sha256').update(JSON.stringify(evidence)).digest('hex') };
}
