import { createHash } from 'node:crypto';

export interface CryptographySource { path: string; sha: string; content: string }

const RULES: Array<{ code: string; severity: 'warning' | 'error'; expression: RegExp; message: string }> = [
  { code: 'WEAK_HASH_ALGORITHM', severity: 'error', expression: /\b(?:createHash|createHmac)\s*\(\s*['"](?:md5|sha1)['"]/gi, message: 'MD5 and SHA-1 are unsuitable for new security-sensitive cryptographic uses.' },
  { code: 'LEGACY_CIPHER_API', severity: 'warning', expression: /\bcreateCipher\s*\(/g, message: 'The legacy createCipher API derives an IV implicitly; use an explicitly reviewed authenticated-encryption design.' },
  { code: 'INSECURE_CIPHER_ALGORITHM', severity: 'error', expression: /\b(?:des|des-ede|rc4|aes-(?:128|192|256)-ecb)\b/gi, message: 'A legacy or unauthenticated cipher mode was referenced; review and replace it.' },
  { code: 'STATIC_IV_OR_NONCE', severity: 'error', expression: /\b(?:iv|nonce)\s*[:=]\s*(?:Buffer\.alloc\s*\(|['"][0-9a-f]{8,}['"])/gi, message: 'A static IV or nonce can break security requirements for many encryption modes.' },
  { code: 'CRYPTOGRAPHIC_RANDOM_USES_MATH_RANDOM', severity: 'error', expression: /\b(?:token|secret|key|nonce|iv|salt|session(?:Id|Token)?)\w*\s*[:=][^;\n]{0,120}\bMath\.random\s*\(/gi, message: 'Math.random is not a cryptographically secure random source.' },
  { code: 'DIRECT_SECRET_COMPARISON', severity: 'warning', expression: /\b(?:token|signature|mac|hmac)\w*\s*(?:===|!==|==|!=)\s*\w+/gi, message: 'Review secret or MAC comparisons; use constant-time comparison after validating equal-length byte strings.' }
];

export function inspectCryptographyPatterns(files: CryptographySource[]) {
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
    adapter: 'static-cryptography-pattern-audit',
    dimensionMappingVersion: 'agenthub-12d-v1',
    dimension: 'D10',
    check: 'cryptographic_algorithm_and_api_patterns',
    outcome: findings.some(item => item.severity === 'error') ? 'failed' : findings.length ? 'warning' : files.length ? 'passed' : 'not_applicable',
    filesScanned: files.length,
    findings,
    limitations: [
      'Static pattern inspection only; it does not prove cryptographic correctness or constant-time execution.',
      'No known-answer tests, protocol fuzzing, entropy analysis, key-management review or formal verification is performed.',
      'A clean result is not NIST, FIPS or other cryptographic certification.',
      'Only bounded TypeScript/JavaScript source files retrieved from the pinned commit are inspected.'
    ]
  };
  return { ...evidence, sha256: createHash('sha256').update(JSON.stringify(evidence)).digest('hex') };
}
