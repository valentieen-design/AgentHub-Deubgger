import { DIAGNOSTIC_DIMENSIONS, type CapabilityAdapter, type DiagnosticDimension } from '../../../packages/contracts/src/diagnostics';

const IMPLEMENTED: Partial<Record<DiagnosticDimension, {
  id: string;
  requiredTools: string[];
  evidenceTypes: string[];
  limitations: string[];
}>> = {
  D1_SOURCE_REPOSITORY: {
    id: 'github-repository-inventory',
    requiredTools: ['github-app'],
    evidenceTypes: ['repository_tree', 'commit_metadata', 'revision_reference'],
    limitations: [
      'Experimental bounded repository inventory only; no complete history, blame, diff intelligence or language coverage.',
      'Large files, submodules, LFS content and unsupported file formats are omitted.'
    ]
  },
  D2_SYNTAX_GRAMMAR: {
    id: 'typescript-javascript-parser',
    requiredTools: ['typescript-parser'],
    evidenceTypes: ['parser_diagnostic', 'source_location'],
    limitations: [
      'Experimental TypeScript/JavaScript syntax parsing only; no compiler type checking or semantic analysis.',
      'Only bounded source files retrieved from the pinned revision are inspected.'
    ]
  },
  D12_INFRASTRUCTURE_SECURITY: {
    id: 'static-infrastructure-security-suite',
    requiredTools: ['bounded-source-retrieval', 'static-pattern-rules'],
    evidenceTypes: ['secret_pattern_fingerprint', 'package_manifest', 'lockfile_consistency', 'pipeline_hardening', 'runtime_security_pattern'],
    limitations: [
      'Experimental static source checks only; no live infrastructure, IAM, network, vulnerability database, SBOM or runtime inspection.',
      'No source code is executed and a clean scan does not prove security.'
    ]
  }
};

const baseline: CapabilityAdapter[] = DIAGNOSTIC_DIMENSIONS.map((dimension) => {
  const implementation = IMPLEMENTED[dimension];
  return {
    id: implementation?.id ?? `contract-only:${dimension.toLowerCase()}`,
    dimension,
    version: '0.2.0',
    support: implementation ? 'experimental' : 'unsupported',
    requiredTools: implementation?.requiredTools ?? [],
    evidenceTypes: implementation?.evidenceTypes ?? [],
    limitations: implementation?.limitations ?? ['No executable adapter is registered for this canonical dimension.']
  };
});

export class CapabilityRegistry {
  list(): readonly CapabilityAdapter[] { return baseline; }
  forDimension(dimension: DiagnosticDimension): CapabilityAdapter[] {
    return baseline.filter((adapter) => adapter.dimension === dimension);
  }
}
