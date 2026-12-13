import { createHash } from 'node:crypto';
import type { GitHubRepositorySnapshot } from './github-app.js';

export function createRepositoryInventory(snapshot: GitHubRepositorySnapshot) {
  const extensions = new Map<string, number>();
  for (const file of snapshot.files) {
    const match = /\.([A-Za-z0-9]{1,16})$/.exec(file.path);
    const extension = match ? match[1]!.toLowerCase() : '[no extension]';
    extensions.set(extension, (extensions.get(extension) ?? 0) + 1);
  }
  const languageHints = [...extensions.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 20)
    .map(([extension, count]) => ({ extension, fileCount: count }));
  const manifest = {
    adapter: 'github-repository-inventory',
    dimensionMappingVersion: 'agenthub-12d-v1',
    dimension: 'D1',
    check: 'repository_tree_inventory',
    outcome: snapshot.fileCount > 0 ? 'passed' : 'failed',
    repository: snapshot.fullName,
    repositoryId: snapshot.repositoryId,
    commitSha: snapshot.commitSha,
    treeSha: snapshot.treeSha,
    fileCount: snapshot.fileCount,
    languageHints,
    limitations: [
      ...snapshot.limitations,
      'Extension counts are hints, not authoritative language detection.',
      'Git submodules and Git LFS object contents are not expanded.'
    ]
  };
  return { ...manifest, sha256: createHash('sha256').update(JSON.stringify(manifest)).digest('hex') };
}
