import { createHash } from 'node:crypto';

export interface DiagnosticInput {
  runId: string;
  sourceRevision: string;
  attempt: number;
}

export interface DiagnosticEvidence {
  adapter: 'revision-reference';
  dimension: 'D1';
  check: 'revision_reference_syntax';
  outcome: 'passed' | 'failed';
  sourceRevision: string;
  limitations: string[];
  sha256: string;
}

export function inspectRevisionReference(input: DiagnosticInput): DiagnosticEvidence {
  const valid = /^[A-Za-z0-9][A-Za-z0-9._/-]{5,127}$/.test(input.sourceRevision);
  const result = {
    adapter: 'revision-reference' as const,
    dimensionMappingVersion: 'agenthub-12d-v1' as const,
    dimension: 'D1' as const,
    check: 'revision_reference_syntax' as const,
    outcome: valid ? 'passed' as const : 'failed' as const,
    sourceRevision: input.sourceRevision,
    limitations: [
      'This adapter validates revision-reference syntax only.',
      'Repository content has not yet been fetched or inspected.',
      'No source, build, runtime, security or repair verification is implied.'
    ]
  };
  return { ...result, sha256: createHash('sha256').update(JSON.stringify(result)).digest('hex') };
}
