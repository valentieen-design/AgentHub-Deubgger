import { DIAGNOSTIC_DIMENSIONS, type CapabilityAdapter, type DiagnosticDimension } from '../../../packages/contracts/src/diagnostics';

const baseline: CapabilityAdapter[] = DIAGNOSTIC_DIMENSIONS.map((dimension) => ({ id: `baseline:${dimension.toLowerCase()}`, dimension, version: '0.1.0', support: 'experimental', requiredTools: [], evidenceTypes: [], limitations: ['No executable adapter is registered yet; this entry defines the coverage contract only.'] }));

export class CapabilityRegistry {
  list(): readonly CapabilityAdapter[] { return baseline; }
  forDimension(dimension: DiagnosticDimension): CapabilityAdapter[] { return baseline.filter((adapter) => adapter.dimension === dimension); }
}
