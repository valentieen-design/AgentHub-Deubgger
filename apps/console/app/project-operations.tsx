'use client';

import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { useIdentity } from './identity-provider';

type Project = { id: string; name: string; description: string | null };
type Repository = { id: string; display_name: string; external_repo_id: string; default_branch: string | null };
type DiagnosticRun = { id: string; source_revision: string; status: string; attempt: number; created_at: string };

const API_BASE = (process.env.NEXT_PUBLIC_API_BASE_URL || 'http://localhost:4000').replace(/\/$/, '');

async function request<T>(path: string, token: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...init?.headers },
    cache: 'no-store',
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => null) as { message?: string | string[] } | null;
    const message = Array.isArray(payload?.message) ? payload.message.join(', ') : payload?.message;
    throw new Error(message || `API_REQUEST_FAILED_${response.status}`);
  }
  return response.json() as Promise<T>;
}

export function ProjectOperations({ project, onClose }: { project: Project; onClose: () => void }) {
  const identity = useIdentity();
  const [repositories, setRepositories] = useState<Repository[]>([]);
  const [runs, setRuns] = useState<DiagnosticRun[]>([]);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showRepositoryForm, setShowRepositoryForm] = useState(false);
  const [repoName, setRepoName] = useState('');
  const [repoId, setRepoId] = useState('');
  const [installationId, setInstallationId] = useState('');
  const [defaultBranch, setDefaultBranch] = useState('main');
  const [revision, setRevision] = useState('');
  const [selectedRun, setSelectedRun] = useState<string | null>(null);
  const [events, setEvents] = useState<Array<{ id: string; event_type: string; occurred_at: string }>>([]);
  const [evidence, setEvidence] = useState<Array<{ id: string; kind: string; sha256: string; created_at: string }>>([]);
  const [patchingRun, setPatchingRun] = useState<string | null>(null);
  const [patchRepository, setPatchRepository] = useState('');
  const [patchPath, setPatchPath] = useState('src/fix.ts');
  const [patchContent, setPatchContent] = useState('');
  const [patchPreview, setPatchPreview] = useState<{ resourceId: string; patchDigest: string; baseCommitSha: string } | null>(null);
  const [patchApprovalId, setPatchApprovalId] = useState('');
  const [patchMessage, setPatchMessage] = useState<string | null>(null);
  const [patchResult, setPatchResult] = useState<{ branchName: string; commitSha: string; state: string } | null>(null);

  const load = useCallback(async () => {
    const token = await identity.accessToken();
    if (!token) throw new Error('Your session has expired. Sign in again.');
    const [repositoryResult, runResult] = await Promise.all([
      request<{ repositories: Repository[] }>(`/v1/projects/${project.id}/repositories`, token),
      request<{ runs: DiagnosticRun[] }>(`/v1/projects/${project.id}/runs`, token),
    ]);
    setRepositories(repositoryResult.repositories);
    setRuns(runResult.runs);
  }, [identity.accessToken, project.id]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    void load().catch((cause: unknown) => {
      if (active) setError(cause instanceof Error ? cause.message : 'Could not load project operations.');
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [load]);

  async function connectRepository(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setWorking(true);
    setError(null);
    try {
      const token = await identity.accessToken();
      if (!token) throw new Error('Your session has expired. Sign in again.');
      await request(`/v1/projects/${project.id}/repositories`, token, {
        method: 'POST',
        body: JSON.stringify({
          provider: 'github',
          externalRepoId: repoId.trim(),
          displayName: repoName.trim(),
          installationReference: `github-app-installation://${installationId.trim()}`,
          defaultBranch: defaultBranch.trim() || undefined,
        }),
      });
      setShowRepositoryForm(false);
      setRepoName(''); setRepoId(''); setInstallationId(''); setDefaultBranch('main');
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Repository connection failed.');
    } finally { setWorking(false); }
  }

  async function startDiagnostic(event: FormEvent<HTMLFormElement>, repository: Repository) {
    event.preventDefault();
    setWorking(true);
    setError(null);
    try {
      if (!/^[0-9a-f]{40}$/i.test(revision.trim())) throw new Error('Enter the full 40-character Git commit SHA.');
      const token = await identity.accessToken();
      if (!token) throw new Error('Your session has expired. Sign in again.');
      await request(`/v1/projects/${project.id}/runs`, token, {
        method: 'POST',
        body: JSON.stringify({ sourceRevision: revision.trim(), repositoryConnectionId: repository.id }),
      });
      setRevision('');
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Diagnostic run could not be queued.');
    } finally { setWorking(false); }
  }

  async function cancelRun(runId: string) {
    setWorking(true);
    setError(null);
    try {
      const token = await identity.accessToken();
      if (!token) throw new Error('Your session has expired. Sign in again.');
      await request(`/v1/projects/${project.id}/runs/${runId}/cancel`, token, { method: 'POST' });
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Run cancellation failed.');
    } finally { setWorking(false); }
  }

  async function inspectRun(runId: string) {
    setSelectedRun(runId === selectedRun ? null : runId);
    if (runId === selectedRun) return;
    setError(null);
    try {
      const token = await identity.accessToken();
      if (!token) throw new Error('Your session has expired. Sign in again.');
      const [eventResult, evidenceResult] = await Promise.all([
        request<{ events: Array<{ id: string; event_type: string; occurred_at: string }> }>(`/v1/projects/${project.id}/runs/${runId}/events`, token),
        request<{ evidence: Array<{ id: string; kind: string; sha256: string; created_at: string }> }>(`/v1/projects/${project.id}/runs/${runId}/evidence`, token),
      ]);
      setEvents(eventResult.events);
      setEvidence(evidenceResult.evidence);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Run evidence could not be loaded.'); }
  }

  async function requestPatchApproval(event: FormEvent<HTMLFormElement>, runId: string) {
    event.preventDefault();
    setWorking(true); setError(null); setPatchMessage(null); setPatchResult(null);
    try {
      const token = await identity.accessToken();
      if (!token) throw new Error('Your session has expired. Sign in again.');
      const files = [{ path: patchPath.trim(), content: patchContent }];
      const preview = await request<{ preview: { resourceId: string; patchDigest: string; baseCommitSha: string } }>(
        `/v1/projects/${project.id}/runs/${runId}/repository-patches/preview`, token,
        { method: 'POST', body: JSON.stringify({ repositoryConnectionId: patchRepository, files }) }
      );
      setPatchPreview(preview.preview);
      const approval = await request<{ approval: { id: string; status: string } }>(
        '/v1/governance/approvals', token,
        { method: 'POST', body: JSON.stringify({
          action: 'repository_write',
          resourceId: preview.preview.resourceId,
          reason: `Propose reviewed source changes for diagnostic run ${runId.slice(0,8)}. The worker will create a branch only.`
        }) }
      );
      setPatchApprovalId(approval.approval.id);
      setPatchMessage(`Approval requested: ${approval.approval.id}. A different owner or admin must approve it before the branch can be created.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Patch approval request failed.');
    } finally { setWorking(false); }
  }

  async function refreshPatchStatus(runId: string) {
    setWorking(true); setError(null);
    try {
      const token = await identity.accessToken();
      if (!token) throw new Error('Your session has expired. Sign in again.');
      const status = await request<{ patch: { branch_name: string; resulting_commit_sha: string | null; state: string } }>(
        `/v1/projects/${project.id}/runs/${runId}/repository-patches`, token
      );
      setPatchResult({
        branchName: status.patch.branch_name,
        commitSha: status.patch.resulting_commit_sha || '',
        state: status.patch.state
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Patch status could not be refreshed.');
    } finally { setWorking(false); }
  }

  async function executeApprovedPatch(runId: string) {
    setWorking(true); setError(null); setPatchMessage(null);
    try {
      const token = await identity.accessToken();
      if (!token) throw new Error('Your session has expired. Sign in again.');
      const approvalResult = await request<{ approvals: Array<{ id: string; status: string; action: string; resource_id: string }> }>(
        '/v1/governance/approvals', token
      );
      const approval = approvalResult.approvals.find(item => item.id === patchApprovalId);
      if (!approval || approval.action !== 'repository_write' || approval.status !== 'approved'
        || approval.resource_id !== patchPreview?.resourceId) {
        setPatchMessage('Approval is not yet approved for this exact patch. Ask another owner or admin to review it.');
        return;
      }
      const result = await request<{ patch: { branchName: string; commitSha?: string; state: string } }>(
        `/v1/projects/${project.id}/runs/${runId}/repository-patches`, token,
        { method: 'POST', body: JSON.stringify({
          approvalId: patchApprovalId,
          repositoryConnectionId: patchRepository,
          files: [{ path: patchPath.trim(), content: patchContent }]
        }) }
      );
      const status = await request<{ patch: { branch_name: string; resulting_commit_sha: string | null; state: string } }>(
        `/v1/projects/${project.id}/runs/${runId}/repository-patches`, token
      );
      setPatchResult({
        branchName: status.patch.branch_name,
        commitSha: status.patch.resulting_commit_sha || result.patch.commitSha || '',
        state: status.patch.state
      });
      setPatchMessage('Patch proposal queued. The worker will create a separate branch; no merge or deployment occurs.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Approved patch could not be queued.');
    } finally { setWorking(false); }
  }

  return <section className="project-operations surface">
    <div className="project-operations-head">
      <button className="back-link" onClick={onClose}>← All projects</button>
      <div className="overline">PROJECT OPERATIONS</div>
      <h2>{project.name}</h2>
      <p>{project.description || 'No project description.'}</p>
    </div>
    {error && <div className="connection-notice error"><b>Operation failed</b><p>{error}</p></div>}
    <div className="operations-section-head"><div><div className="overline">SOURCE CONTROL</div><h3>Connected repositories</h3></div><button className="button-secondary" onClick={() => setShowRepositoryForm((value) => !value)}>＋ Connect GitHub</button></div>
    {showRepositoryForm && <form className="project-form" onSubmit={connectRepository}>
      <label>GitHub repository<input required pattern="[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+" value={repoName} onChange={(event) => setRepoName(event.target.value)} placeholder="owner/repository" /></label>
      <label>GitHub repository ID<input required inputMode="numeric" pattern="[0-9]+" value={repoId} onChange={(event) => setRepoId(event.target.value)} placeholder="Numeric repository ID" /></label>
      <label>GitHub App installation ID<input required inputMode="numeric" pattern="[0-9]+" value={installationId} onChange={(event) => setInstallationId(event.target.value)} placeholder="Numeric installation ID" /></label>
      <label>Default branch<input maxLength={255} value={defaultBranch} onChange={(event) => setDefaultBranch(event.target.value)} placeholder="main" /></label>
      <div className="form-actions"><button type="button" className="button-secondary" onClick={() => setShowRepositoryForm(false)}>Cancel</button><button className="button-primary" disabled={working}>{working ? 'Connecting…' : 'Save connection'}</button></div>
      <small className="form-hint">This stores the GitHub App installation reference. The worker still needs valid App credentials and access to the installation.</small>
    </form>}
    {loading ? <div className="projects-empty"><span className="loading-mark">◌</span><b>Loading project services…</b></div> : repositories.length === 0 ? <div className="project-empty-inline">No repository connected. Connect a GitHub repository to enable pinned diagnostics.</div> : <div className="repository-list">{repositories.map((repository) => <article className="repository-card" key={repository.id}>
      <div className="repository-card-head"><span className="project-symbol">⌘</span><div><b>{repository.display_name}</b><small>GitHub · {repository.default_branch || 'default branch not set'}</small></div><span className="project-status">CONNECTED</span></div>
      <form className="run-form" onSubmit={(event) => void startDiagnostic(event, repository)}><label>Commit SHA<input required minLength={40} maxLength={40} pattern="[0-9a-fA-F]{40}" value={revision} onChange={(event) => setRevision(event.target.value)} placeholder="40-character commit SHA" /></label><button className="button-primary" disabled={working || !/^[0-9a-f]{40}$/i.test(revision.trim())}>{working ? 'Queueing…' : 'Run static diagnostics'}</button></form>
    </article>)}</div>}
    <div className="operations-section-head runs-heading"><div><div className="overline">DIAGNOSTICS</div><h3>Recent runs</h3></div><button className="text-action" onClick={() => void load()}>Refresh ↻</button></div>
    {runs.length === 0 ? <div className="project-empty-inline">No diagnostic runs have been queued for this project.</div> : <div className="run-list">{runs.map((run) => <div className="run-entry" key={run.id}><div className="run-entry-main"><b>{run.source_revision.slice(0, 12)}</b><small>{new Date(run.created_at).toLocaleString()} · attempt {run.attempt}</small></div><span className={run.status === 'succeeded' ? 'run-state success' : 'run-state'}>{run.status.toUpperCase()}</span>{['queued','planning','running','verifying','awaiting_approval'].includes(run.status) && <button className="text-action cancel-run" disabled={working} onClick={() => void cancelRun(run.id)}>Cancel</button>}<button className="text-action" onClick={() => void inspectRun(run.id)}>{selectedRun === run.id ? 'Hide evidence' : 'Inspect →'}</button>{run.status === 'succeeded' && <button className="text-action" onClick={() => {
        setPatchingRun(patchingRun === run.id ? null : run.id);
        setPatchRepository(repositories[0]?.id || '');
        setPatchPreview(null); setPatchApprovalId(''); setPatchMessage(null); setPatchResult(null);
      }}>Propose patch</button>}
      {patchingRun === run.id && <form className="project-form patch-proposal-form" onSubmit={(event) => void requestPatchApproval(event,run.id)}>
        <b>Approval-gated patch proposal</b>
        <label>Connected GitHub repository<select required value={patchRepository} onChange={event => setPatchRepository(event.target.value)}>
          <option value="">Select repository</option>
          {repositories.map(repository => <option key={repository.id} value={repository.id}>{repository.display_name}</option>)}
        </select></label>
        <label>File path<input required maxLength={240} value={patchPath} onChange={event => setPatchPath(event.target.value)} placeholder="src/fix.ts" /></label>
        <label>Complete replacement file content<textarea required rows={6} value={patchContent} onChange={event => setPatchContent(event.target.value)} placeholder="Enter the complete replacement file content" /></label>
        <div className="form-actions"><button type="button" className="button-secondary" onClick={() => setPatchingRun(null)}>Cancel</button><button className="button-primary" disabled={working || !patchRepository || !patchContent.trim()}>{working ? 'Requesting…' : 'Preview & request approval'}</button></div>
        {patchPreview && <div className="run-inspection"><small>Patch digest: {patchPreview.patchDigest}</small><small>Approval resource: {patchPreview.resourceId}</small><small>Base commit: {patchPreview.baseCommitSha}</small><label>Approval ID<input value={patchApprovalId} onChange={event => setPatchApprovalId(event.target.value)} /></label><button type="button" className="button-primary" disabled={working || !patchApprovalId || Boolean(patchResult)} onClick={() => void executeApprovedPatch(run.id)}>{working ? 'Checking…' : patchResult ? 'Proposal queued' : 'Check approval & create proposal branch'}</button></div>}
        {patchMessage && <small className="form-hint">{patchMessage}</small>}
        {patchResult && <div className="run-inspection"><b>Patch status: {patchResult.state}</b><small>Branch: {patchResult.branchName}</small>{patchResult.commitSha && <small>Commit: {patchResult.commitSha}</small>}<button type="button" className="text-action" disabled={working} onClick={() => void refreshPatchStatus(run.id)}>Refresh patch status ↻</button></div>}
      </form>}
      {selectedRun === run.id && <div className="run-inspection"><b>Lifecycle events</b>{events.length ? events.map((item) => <small key={item.id}>{item.event_type} · {new Date(item.occurred_at).toLocaleString()}</small>) : <small>No lifecycle events recorded.</small>}<b>Evidence objects</b>{evidence.length ? evidence.map((item) => <small key={item.id}>{item.kind} · SHA-256 {item.sha256.slice(0, 16)}…</small>) : <small>No evidence objects recorded.</small>}</div>}</div>)}</div>}
  </section>;
}
