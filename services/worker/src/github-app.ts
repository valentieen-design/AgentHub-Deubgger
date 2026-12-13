import { SignJWT, importPKCS8 } from 'jose';
import { createHash } from 'node:crypto';

const API = 'https://api.github.com';
const APP_ID = process.env.GITHUB_APP_ID;
const PRIVATE_KEY = process.env.GITHUB_APP_PRIVATE_KEY?.replace(/\\n/g, '\n');

let signingKey: Awaited<ReturnType<typeof importPKCS8>> | undefined;

function required(value: string | undefined, name: string): string {
  if (!value) throw new Error(`${name}_REQUIRED`);
  return value;
}

async function appJwt(): Promise<string> {
  const appId = required(APP_ID, 'GITHUB_APP_ID');
  const pem = required(PRIVATE_KEY, 'GITHUB_APP_PRIVATE_KEY');
  signingKey ??= await importPKCS8(pem, 'RS256');
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({})
    .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
    .setIssuer(appId)
    .setIssuedAt(now - 30)
    .setExpirationTime(now + 8 * 60)
    .sign(signingKey);
}

async function github<T>(
  path: string,
  token: string,
  method: 'GET' | 'POST' | 'PATCH' = 'GET',
  body?: Record<string, unknown>
): Promise<T> {
  const response = await fetch(`${API}${path}`, {
    method,
    ...(method !== 'GET' ? { body: JSON.stringify(body ?? {}) } : {}),
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      'x-github-api-version': '2022-11-28',
      'user-agent': 'AgentHub-TITAN'
    },
    signal: AbortSignal.timeout(20_000)
  });
  if (!response.ok) throw new Error(`GITHUB_API_${response.status}`);
  return response.json() as Promise<T>;
}

export interface GitHubRepositorySnapshot {
  repositoryId: string;
  fullName: string;
  commitSha: string;
  treeSha: string;
  defaultBranch: string;
  fileCount: number;
  files: Array<{ path: string; size: number; sha: string }>;
  sourceFiles: Array<{ path: string; sha: string; content: string }>;
  binaryFiles: Array<{ path: string; sha: string; size: number; base64: string }>;
  limitations: string[];
}

export async function inspectGitHubRepository(input: {
  repositoryId: string;
  installationId: string;
  pinnedRevision: string;
}): Promise<GitHubRepositorySnapshot> {
  if (!/^\d{1,20}$/.test(input.repositoryId) || !Number.isSafeInteger(Number(input.repositoryId))) throw new Error('INVALID_GITHUB_REPOSITORY_ID');
  if (!/^\d{1,20}$/.test(input.installationId)) throw new Error('INVALID_GITHUB_INSTALLATION_ID');
  if (!/^[0-9a-f]{7,40}$/i.test(input.pinnedRevision)) throw new Error('GITHUB_REVISION_MUST_BE_COMMIT_SHA');

  const jwt = await appJwt();
  const installation = await github<{ token: string }>(
    `/app/installations/${input.installationId}/access_tokens`,
    jwt,
    'POST', { repository_ids: [Number(input.repositoryId)], permissions: { contents: 'read' } }
  );
  const token = installation.token;
  const repo = await github<{ id: number; full_name: string; default_branch: string }>(
    `/repositories/${input.repositoryId}`,
    token
  );
  const [owner, name] = repo.full_name.split('/');
  if (!owner || !name) throw new Error('INVALID_GITHUB_REPOSITORY_NAME');

  const commit = await github<{ sha: string; commit: { tree: { sha: string } } }>(
    `/repos/${owner}/${name}/commits/${input.pinnedRevision}`,
    token
  );
  const tree = await github<{ tree: Array<{ path: string; mode: string; type: string; sha: string; size?: number }>; truncated: boolean }>(
    `/repos/${owner}/${name}/git/trees/${commit.commit.tree.sha}?recursive=1`,
    token
  );
  const files = tree.tree
    .filter((entry) => entry.type === 'blob' && entry.mode !== '120000')
    .map((entry) => ({ path: entry.path, size: entry.size ?? 0, sha: entry.sha }))
    .slice(0, 20_000);
  const sourceCandidates = files.filter((file) =>
    (
      /\.(ts|tsx|js|jsx)$/i.test(file.path)
      || /(^|\/)(package\.json|package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock)$/i.test(file.path)
      || /^\.github\/workflows\/[^/]+\.ya?ml$/i.test(file.path)
      || /(^|\/)Dockerfile(?:\.[^/]*)?$/i.test(file.path)
      || /\.(tf|tfvars)$/i.test(file.path)
      || /(^|\/)(?:docker-compose|compose)\.ya?ml$/i.test(file.path)
      || /(^|\/)(?:k8s|kubernetes|helm|terraform|infra|deploy|manifests)\/.*\.ya?ml$/i.test(file.path)
    ) && file.size > 0 && file.size <= 512 * 1024
  ).slice(0, 100);
  const sourceFiles: GitHubRepositorySnapshot['sourceFiles'] = [];
  let downloadedBytes = 0;
  for (const file of sourceCandidates) {
    if (downloadedBytes >= 5 * 1024 * 1024) break;
    const blob = await github<{ content: string; encoding: string }>(
      `/repos/${owner}/${name}/git/blobs/${file.sha}`,
      token
    );
    if (blob.encoding !== 'base64') continue;
    const content = Buffer.from(blob.content.replace(/\s/g, ''), 'base64').toString('utf8');
    const bytes = Buffer.byteLength(content, 'utf8');
    if (downloadedBytes + bytes > 5 * 1024 * 1024) break;
    sourceFiles.push({ path: file.path, sha: file.sha, content });
    downloadedBytes += bytes;
  }
  const binaryCandidates = files.filter(file =>
    /\.(?:wasm|elf|so|dylib|dll|exe|o|a|bin)$/i.test(file.path)
    && file.size > 0 && file.size <= 1024 * 1024
  ).slice(0,20);
  const binaryFiles: GitHubRepositorySnapshot['binaryFiles'] = [];
  let binaryBytes = 0;
  for (const file of binaryCandidates) {
    if (binaryBytes >= 4 * 1024 * 1024) break;
    const blob = await github<{ content: string; encoding: string }>(
      `/repos/${owner}/${name}/git/blobs/${file.sha}`, token
    );
    if (blob.encoding !== 'base64') continue;
    const base64 = blob.content.replace(/\s/g, '');
    const bytes = Buffer.from(base64,'base64');
    if (bytes.length !== file.size || binaryBytes + bytes.length > 4 * 1024 * 1024) continue;
    binaryFiles.push({ path:file.path,sha:file.sha,size:bytes.length,base64 });
    binaryBytes += bytes.length;
  }
  return {
    repositoryId: String(repo.id),
    fullName: repo.full_name,
    commitSha: commit.sha,
    treeSha: commit.commit.tree.sha,
    defaultBranch: repo.default_branch,
    fileCount: files.length,
    files,
    sourceFiles,
    binaryFiles,
    limitations: [
      ...(tree.truncated ? ['GitHub reported a truncated recursive tree; inventory may be incomplete.'] : []),
      'Repository tree and metadata were retrieved from the pinned commit.',
      `Downloaded source text for ${sourceFiles.length} supported TypeScript/JavaScript files within strict size limits.`,
      'No repository code or package lifecycle scripts were executed.',
      `Downloaded metadata for ${binaryFiles.length} supported binary files within a separate 4 MiB limit.`,
      'Other languages, oversized files, generated code and omitted files are not analysed.'
    ]
  };
}


export interface ApprovedPatchFile {
  path: string;
  content: string;
}

export interface ApprovedRepositoryPatchInput {
  repositoryId: string;
  installationId: string;
  baseCommitSha: string;
  executionId: string;
  patchDigest: string;
  files: ApprovedPatchFile[];
}

/**
 * Creates an immutable proposal branch and commit from explicitly approved
 * text-file replacements. It never merges, runs hooks, or executes repository code.
 */
export async function applyApprovedRepositoryPatch(input: ApprovedRepositoryPatchInput): Promise<{
  branchName: string;
  commitSha: string;
  changedFiles: number;
  repositoryFullName: string;
}> {
  if (!/^\\d{1,20}$/.test(input.repositoryId) || !/^\\d{1,20}$/.test(input.installationId)) {
    throw new Error('INVALID_GITHUB_INSTALLATION_OR_REPOSITORY_ID');
  }
  if (!/^[a-f0-9]{40}$/.test(input.baseCommitSha) || !/^[a-f0-9-]{36}$/.test(input.executionId)
    || !/^[a-f0-9]{64}$/.test(input.patchDigest)) throw new Error('INVALID_APPROVED_PATCH_BINDING');
  if (!Array.isArray(input.files) || input.files.length < 1 || input.files.length > 20) {
    throw new Error('PATCH_FILE_COUNT_OUT_OF_RANGE');
  }
  let totalBytes = 0;
  const seen = new Set<string>();
  for (const file of input.files) {
    if (!file || typeof file.path !== 'string' || typeof file.content !== 'string') throw new Error('PATCH_FILE_INVALID');
    const segments = file.path.split('/');
    const lowerPath = file.path.toLowerCase();
    const forbidden = new Set(['.git','.env','secrets','secret','credentials','credential','node_modules']);
    const allowedExtensions = ['.ts','.tsx','.js','.jsx','.json','.md','.yml','.yaml','.css','.scss','.html','.sql','.sh','.toml','.xml'];
    if (file.path.length < 1 || file.path.length > 240 || file.content.length > 128 * 1024
      || file.path.startsWith('/') || file.path.includes('\\') || file.path.includes(':')
      || segments.some(part => !part || part === '.' || part === '..' || forbidden.has(part.toLowerCase()) || part.toLowerCase().startsWith('.env.'))
      || !allowedExtensions.some(extension => lowerPath.endsWith(extension))
      || file.content.includes('\0')) throw new Error('PATCH_FILE_PATH_OR_CONTENT_REJECTED');
    if (seen.has(file.path)) throw new Error('PATCH_DUPLICATE_FILE_PATH');
    seen.add(file.path);
    totalBytes += Buffer.byteLength(file.content, 'utf8');
  }
  if (totalBytes > 512 * 1024) throw new Error('PATCH_TOTAL_SIZE_EXCEEDED');

  const jwt = await appJwt();
  const installation = await github<{ token: string }>(
    `/app/installations/${input.installationId}/access_tokens`, jwt, 'POST',
    { repository_ids: [Number(input.repositoryId)], permissions: { contents: 'write' } }
  );
  const token = installation.token;
  const repository = await github<{ full_name: string }>(`/repositories/${input.repositoryId}`, token);
  const [owner, name] = repository.full_name.split('/');
  if (!owner || !name) throw new Error('INVALID_GITHUB_REPOSITORY_NAME');
  const base = await github<{ sha: string; commit: { tree: { sha: string } } }>(
    `/repos/${owner}/${name}/commits/${input.baseCommitSha}`, token
  );
  if (base.sha !== input.baseCommitSha) throw new Error('PATCH_BASE_COMMIT_MISMATCH');

  const branchName = `agenthub/${input.executionId}`;
  const commitMessage = `AgentHub approved patch\n\nAgentHub-Execution: ${input.executionId}\nPatch-Digest: ${input.patchDigest}`;
  const blobEntries = await Promise.all(input.files.map(async file => {
    const blob = await github<{ sha: string }>(`/repos/${owner}/${name}/git/blobs`, token, 'POST', {
      content: file.content, encoding: 'utf-8'
    });
    return { path: file.path, mode: '100644', type: 'blob', sha: blob.sha };
  }));
  const tree = await github<{ sha: string }>(`/repos/${owner}/${name}/git/trees`, token, 'POST', {
    base_tree: base.commit.tree.sha, tree: blobEntries
  });
  const commit = await github<{ sha: string }>(`/repos/${owner}/${name}/git/commits`, token, 'POST', {
    message: commitMessage, tree: tree.sha, parents: [base.sha]
  });

  try {
    await github(`/repos/${owner}/${name}/git/refs`, token, 'POST', {
      ref: `refs/heads/${branchName}`, sha: commit.sha
    });
  } catch (error) {
    // A retry may find the branch created by the first attempt. Accept only
    // the exact commit whose parent and embedded immutable execution binding match.
    const existing = await github<{ object: { sha: string } }>(
      `/repos/${owner}/${name}/git/ref/heads/${branchName}`, token
    );
    const existingCommit = await github<{ message: string; parents: Array<{ sha: string }>; tree: { sha: string } }>(
      `/repos/${owner}/${name}/git/commits/${existing.object.sha}`, token
    );
    if (!existingCommit.message.includes(`AgentHub-Execution: ${input.executionId}`)
      || !existingCommit.message.includes(`Patch-Digest: ${input.patchDigest}`)
      || existingCommit.parents[0]?.sha !== base.sha) {
      throw new Error('PATCH_BRANCH_ALREADY_EXISTS_WITH_DIFFERENT_COMMIT');
    }
    const existingTree = await github<{ tree: Array<{ path: string; type: string; sha: string }> }>(
      `/repos/${owner}/${name}/git/trees/${existingCommit.tree.sha}?recursive=1`, token
    );
    const existingBlobs = new Map(existingTree.tree.filter(entry => entry.type === 'blob').map(entry => [entry.path, entry.sha]));
    for (const file of input.files) {
      const bytes = Buffer.from(file.content, 'utf8');
      const expectedBlob = createHash('sha1')
        .update(Buffer.concat([Buffer.from('blob ' + bytes.length + '\0'), bytes])).digest('hex');
      if (existingBlobs.get(file.path) !== expectedBlob) {
        throw new Error('PATCH_BRANCH_CONTENT_MISMATCH');
      }
    }
    return { branchName, commitSha: existing.object.sha, changedFiles: input.files.length, repositoryFullName: repository.full_name };
  }
  return { branchName, commitSha: commit.sha, changedFiles: input.files.length, repositoryFullName: repository.full_name };
}
