import { createHash } from 'node:crypto';

export interface LockfileSource { path: string; sha: string; content: string }
const LOCKFILES = new Map([
  ['package-lock.json', 'npm'],
  ['npm-shrinkwrap.json', 'npm'],
  ['pnpm-lock.yaml', 'pnpm'],
  ['yarn.lock', 'yarn']
]);

function hash(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

export function inspectDependencyReproducibility(files: LockfileSource[]) {
  const manifests = files.filter(file => file.path.toLowerCase().endsWith('/package.json') || file.path.toLowerCase() === 'package.json');
  const lockfiles = files.filter(file => LOCKFILES.has(file.path.split('/').pop()?.toLowerCase() ?? ''));
  const managerSet = new Set<string>();
  const findings: Array<{ code: string; severity: 'warning' | 'error'; path: string; message: string }> = [];
  const packageManagers: Array<{ path: string; declared: string | null }> = [];

  for (const file of manifests) {
    try {
      const parsed: unknown = JSON.parse(file.content);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('INVALID_ROOT');
      const manager = (parsed as Record<string, unknown>).packageManager;
      if (typeof manager === 'string') {
        const match = /^(npm|pnpm|yarn)@([^+]+)(?:\+.*)?$/.exec(manager);
        if (!match) {
          findings.push({ code: 'INVALID_PACKAGE_MANAGER_PIN', severity: 'error', path: file.path, message: 'packageManager must identify a supported manager and version.' });
        } else {
          managerSet.add(match[1]!);
          if (!/^\d+\.\d+\.\d+/.test(match[2]!)) {
            findings.push({ code: 'UNPINNED_PACKAGE_MANAGER', severity: 'warning', path: file.path, message: 'packageManager version should be an exact semantic version.' });
          }
        }
        packageManagers.push({ path: file.path, declared: manager });
      } else {
        packageManagers.push({ path: file.path, declared: null });
        findings.push({ code: 'PACKAGE_MANAGER_NOT_PINNED', severity: 'warning', path: file.path, message: 'No packageManager field declares the expected package manager and version.' });
      }
    } catch {
      findings.push({ code: 'PACKAGE_MANIFEST_UNREADABLE', severity: 'error', path: file.path, message: 'Could not parse package.json to validate package manager consistency.' });
    }
  }

  const detected = [...new Set(lockfiles.map(file => LOCKFILES.get(file.path.split('/').pop()?.toLowerCase() ?? '')!))];
  for (const manager of detected) managerSet.add(manager);
  if (detected.length === 0) {
    findings.push({ code: 'LOCKFILE_MISSING', severity: 'warning', path: '.', message: 'No supported dependency lockfile was found in the retrieved repository files.' });
  }
  if (detected.length > 1) {
    findings.push({ code: 'MULTIPLE_LOCKFILE_FORMATS', severity: 'warning', path: '.', message: 'Multiple lockfile formats were found; package-manager resolution may differ between environments.' });
  }
  if (managerSet.size > 1) {
    findings.push({ code: 'PACKAGE_MANAGER_LOCKFILE_MISMATCH', severity: 'error', path: '.', message: 'Declared package manager and detected lockfile formats are inconsistent.' });
  }

  for (const file of lockfiles) {
    const basename = file.path.split('/').pop()?.toLowerCase();
    if (basename === 'package-lock.json' || basename === 'npm-shrinkwrap.json') {
      try {
        const parsed: unknown = JSON.parse(file.content);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('INVALID');
        const lock = parsed as Record<string, unknown>;
        if (typeof lock.lockfileVersion !== 'number' || lock.lockfileVersion < 1) {
          findings.push({ code: 'NPM_LOCKFILE_VERSION_MISSING', severity: 'error', path: file.path, message: 'npm lockfileVersion is missing or invalid.' });
        }
        if (lock.lockfileVersion === 1) {
          findings.push({ code: 'LEGACY_NPM_LOCKFILE', severity: 'warning', path: file.path, message: 'Legacy npm lockfile format detected; consider regenerating with a supported npm version.' });
        }
      } catch {
        findings.push({ code: 'INVALID_NPM_LOCKFILE', severity: 'error', path: file.path, message: 'npm lockfile is not valid JSON.' });
      }
    }
    if (basename === 'pnpm-lock.yaml' && !/^lockfileVersion:\s*['"]?\d/m.test(file.content)) {
      findings.push({ code: 'INVALID_PNPM_LOCKFILE_HEADER', severity: 'error', path: file.path, message: 'pnpm lockfile header or version could not be validated.' });
    }
    if (basename === 'yarn.lock' && !/^# yarn lockfile v\d+/m.test(file.content)) {
      findings.push({ code: 'INVALID_YARN_LOCKFILE_HEADER', severity: 'error', path: file.path, message: 'Yarn lockfile header could not be validated.' });
    }
  }

  const evidence = {
    adapter: 'static-dependency-reproducibility',
    dimensionMappingVersion: 'agenthub-12d-v1',
    dimension: 'D12',
    check: 'package_manager_and_lockfile_consistency',
    outcome: findings.some(item => item.severity === 'error') ? 'failed' : findings.length ? 'warning' : 'passed',
    manifestsFound: manifests.length,
    lockfilesFound: lockfiles.map(file => ({ path: file.path, manager: LOCKFILES.get(file.path.split('/').pop()?.toLowerCase() ?? ''), sha: file.sha })),
    packageManagers,
    findings,
    limitations: [
      'Static lockfile format and package-manager consistency checks only; dependencies are not installed.',
      'No advisory database, malware, licence, provenance or registry reachability checks are performed.',
      'Only lockfiles included by the bounded GitHub source retrieval are assessed; large or omitted files may be absent.',
      'This check does not prove deterministic installation across operating systems or architectures.'
    ]
  };
  return { ...evidence, sha256: hash(evidence) };
}
