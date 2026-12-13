import { SignJWT, importPKCS8 } from 'jose';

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

async function github<T>(path: string, token: string, method: 'GET' | 'POST' = 'GET'): Promise<T> {
  const response = await fetch(`${API}${path}`, {
    method,
    ...(method === 'POST' ? { body: '{}' } : {}),
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${token}`,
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
  limitations: string[];
}

export async function inspectGitHubRepository(input: {
  repositoryId: string;
  installationId: string;
  pinnedRevision: string;
}): Promise<GitHubRepositorySnapshot> {
  if (!/^\d{1,20}$/.test(input.repositoryId)) throw new Error('INVALID_GITHUB_REPOSITORY_ID');
  if (!/^\d{1,20}$/.test(input.installationId)) throw new Error('INVALID_GITHUB_INSTALLATION_ID');
  if (!/^[0-9a-f]{7,40}$/i.test(input.pinnedRevision)) throw new Error('GITHUB_REVISION_MUST_BE_COMMIT_SHA');

  const jwt = await appJwt();
  const installation = await github<{ token: string }>(
    `/app/installations/${input.installationId}/access_tokens`,
    jwt,
    'POST'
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
  return {
    repositoryId: String(repo.id),
    fullName: repo.full_name,
    commitSha: commit.sha,
    treeSha: commit.commit.tree.sha,
    defaultBranch: repo.default_branch,
    fileCount: files.length,
    files,
    sourceFiles,
    limitations: [
      ...(tree.truncated ? ['GitHub reported a truncated recursive tree; inventory may be incomplete.'] : []),
      'Repository tree and metadata were retrieved from the pinned commit.',
      `Downloaded source text for ${sourceFiles.length} supported TypeScript/JavaScript files within strict size limits.`,
      'No repository code or package lifecycle scripts were executed.',
      'Other languages, oversized files, generated code and omitted files are not analysed.'
    ]
  };
}
