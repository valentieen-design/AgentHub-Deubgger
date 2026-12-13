import { createHash } from 'node:crypto';

export interface ManifestSource {
  path: string;
  sha: string;
  content: string;
}

export function inspectDependencyManifests(files: ManifestSource[]) {
  const manifests = files.filter((file) => file.path.toLowerCase() === 'package.json');
  const findings: Array<{ path: string; code: string; message: string }> = [];
  const packages: Array<{
    path: string;
    name?: string;
    dependencies: number;
    devDependencies: number;
    optionalDependencies: number;
    peerDependencies: number;
    lifecycleScripts: string[];
  }> = [];

  for (const file of manifests) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(file.content);
    } catch {
      findings.push({ path: file.path, code: 'INVALID_PACKAGE_JSON', message: 'Manifest is not valid JSON.' });
      continue;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      findings.push({ path: file.path, code: 'INVALID_PACKAGE_JSON_ROOT', message: 'Manifest root must be a JSON object.' });
      continue;
    }
    const manifest = parsed as Record<string, unknown>;
    const scripts = manifest.scripts && typeof manifest.scripts === 'object' && !Array.isArray(manifest.scripts)
      ? manifest.scripts as Record<string, unknown> : {};
    const lifecycleScripts = ['preinstall', 'install', 'postinstall', 'prepare']
      .filter((name) => typeof scripts[name] === 'string');
    for (const script of lifecycleScripts) {
      findings.push({
        path: file.path,
        code: 'LIFECYCLE_SCRIPT_PRESENT',
        message: `The ${script} lifecycle script is declared. It was not executed; review before installing dependencies.`
      });
    }
    const count = (key: string) => {
      const value = manifest[key];
      return value && typeof value === 'object' && !Array.isArray(value)
        ? Object.keys(value).length : 0;
    };
    packages.push({
      path: file.path,
      ...(typeof manifest.name === 'string' ? { name: manifest.name } : {}),
      dependencies: count('dependencies'),
      devDependencies: count('devDependencies'),
      optionalDependencies: count('optionalDependencies'),
      peerDependencies: count('peerDependencies'),
      lifecycleScripts
    });
  }

  const malformed = findings.some((finding) => finding.code.startsWith('INVALID_'));
  const evidence = {
    adapter: 'node-dependency-manifest',
    dimensionMappingVersion: 'agenthub-12d-v1',
    dimension: 'D12',
    check: 'package_manifest_inventory',
    outcome: manifests.length === 0 ? 'not_applicable' : malformed ? 'failed' : 'passed',
    manifestsAnalysed: packages.length,
    packageManifestsFound: manifests.length,
    packages,
    findings,
    limitations: [
      'Static package.json inspection only; dependencies were not installed and scripts were not executed.',
      'No CVE, malware, licence, provenance, lockfile consistency or package registry lookup was performed.',
      'Only root-level package.json files retrieved by the bounded source adapter are included.'
    ]
  };
  return { ...evidence, sha256: createHash('sha256').update(JSON.stringify(evidence)).digest('hex') };
}
