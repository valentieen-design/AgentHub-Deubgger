import { createHash } from 'node:crypto';

export interface RepositoryPatchFile { path: string; content: string }
export interface RepositoryPatchIntent {
  tenantId: string;
  approvalId: string;
  executionId: string;
  resourceId: string;
  repositoryConnectionId: string;
  baseCommitSha: string;
  files: RepositoryPatchFile[];
}

function stable(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
  if (value && typeof value === 'object') {
    const object = value as Record<string, unknown>;
    return '{' + Object.keys(object).sort().map(key => JSON.stringify(key) + ':' + stable(object[key])).join(',') + '}';
  }
  return JSON.stringify(value);
}

export function validateRepositoryPatchFiles(files: unknown): RepositoryPatchFile[] {
  if (!Array.isArray(files) || files.length < 1 || files.length > 20) throw new Error('PATCH_FILE_COUNT_OUT_OF_RANGE');
  const seen = new Set<string>();
  let bytes = 0;
  const validated = files.map((candidate): RepositoryPatchFile => {
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) throw new Error('PATCH_FILE_INVALID');
    const file = candidate as Record<string, unknown>;
    if (typeof file.path !== 'string' || typeof file.content !== 'string') throw new Error('PATCH_FILE_INVALID');
    const path = file.path;
    const content = file.content;
    const segments = path.split('/');
    const lowerPath = path.toLowerCase();
    const forbidden = new Set(['.git','.env','secrets','secret','credentials','credential','node_modules']);
    const allowedExtensions = ['.ts','.tsx','.js','.jsx','.json','.md','.yml','.yaml','.css','.scss','.html','.sql','.sh','.toml','.xml'];
    if (path.length < 1 || path.length > 240 || content.length > 128 * 1024
      || path.startsWith('/') || path.includes('\\') || path.includes(':')
      || segments.some(part => !part || part === '.' || part === '..' || forbidden.has(part.toLowerCase()) || part.toLowerCase().startsWith('.env.'))
      || !allowedExtensions.some(extension => lowerPath.endsWith(extension))
      || content.includes('\\0')) throw new Error('PATCH_FILE_PATH_OR_CONTENT_REJECTED');
    if (seen.has(path)) throw new Error('PATCH_DUPLICATE_FILE_PATH');
    seen.add(path);
    bytes += Buffer.byteLength(content, 'utf8');
    return { path, content };
  });
  if (bytes > 512 * 1024) throw new Error('PATCH_TOTAL_SIZE_EXCEEDED');
  return validated.sort((a,b) => a.path.localeCompare(b.path));
}

export function digestRepositoryPatch(intent: RepositoryPatchIntent): string {
  return createHash('sha256').update(stable({
    tenantId: intent.tenantId,
    approvalId: intent.approvalId,
    executionId: intent.executionId,
    resourceId: intent.resourceId,
    repositoryConnectionId: intent.repositoryConnectionId,
    baseCommitSha: intent.baseCommitSha,
    files: validateRepositoryPatchFiles(intent.files)
  })).digest('hex');
}
