'use client';

import { useCallback, useEffect, useState } from 'react';
import { useIdentity } from './identity-provider';

const API = (process.env.NEXT_PUBLIC_API_BASE_URL || 'http://localhost:4000').replace(/\/$/, '');
type Run = { id: string; project_id: string; project_name: string; source_revision: string; status: string; attempt: number; created_at: string };
type AuditEvent = { id: string; actor_id: string; action: string; resource_type: string; resource_id: string; decision: string; details: Record<string, unknown>; created_at: string };
type Approval = { id: string; action: string; resource_id: string; reason: string; status: string; expires_at: string; created_at: string; requester_email?: string | null; decider_email?: string | null };
type Evidence = { id: string; run_id: string; kind: string; sha256: string; metadata: Record<string, unknown>; created_at: string; project_id: string; project_name: string; source_revision: string; run_status: string };
type Summary = { projects: number; runs: Array<{ status: string; count: number }>; queue: Array<{ status: string; count: number; oldest_created_at: string | null }> };
type Reconciliation = { execution_id: string; run_id: string; state: string; dispatch_attempts: number; reconciliation_attempts: number; last_remote_state: string | null; last_error_code: string | null; reconciliation_error_code: string | null; last_transition_at: string; last_reconciled_at: string | null; work_status: string | null; work_error_code: string | null };
type ReconciliationData = { unresolved: Reconciliation[]; counts: Array<{ state: string; count: number }> };

async function post<T>(path: string, token: string, body: unknown): Promise<T> {
  const response = await fetch(API + path, { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store' });
  if (!response.ok) throw new Error('API_REQUEST_FAILED_' + response.status);
  return response.json() as Promise<T>;
}

async function get<T>(path: string, token: string): Promise<T> {
  const response = await fetch(API + path, { headers: { Authorization: 'Bearer ' + token }, cache: 'no-store' });
  if (!response.ok) throw new Error('API_REQUEST_FAILED_' + response.status);
  return response.json() as Promise<T>;
}

export function ControlPanel({ mode }: { mode: 'operations' | 'governance' | 'evidence' }) {
  const identity = useIdentity();
  const [summary, setSummary] = useState<Summary | null>(null);
  const [reconciliation, setReconciliation] = useState<ReconciliationData | null>(null);
  const [runs, setRuns] = useState<Run[]>([]);
  const [audit, setAudit] = useState<AuditEvent[]>([]);
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [approvalAction, setApprovalAction] = useState('repository_write');
  const [approvalResource, setApprovalResource] = useState('');
  const [approvalReason, setApprovalReason] = useState('');
  const [approvalBusy, setApprovalBusy] = useState(false);
  const [evidence, setEvidence] = useState<Evidence[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!identity.user) return;
    setLoading(true); setError(null);
    try {
      const token = await identity.accessToken();
      if (!token) throw new Error('Your session has expired. Sign in again.');
      if (mode === 'operations') {
        const [s, r, recovery] = await Promise.all([
          get<Summary>('/v1/operations/summary', token),
          get<{ runs: Run[] }>('/v1/operations/runs?limit=50', token),
          get<ReconciliationData>('/v1/operations/reconciliation', token),
        ]);
        setSummary(s); setRuns(r.runs); setReconciliation(recovery);
      } else if (mode === 'governance') {
        const [a, p] = await Promise.all([
          get<{ events: AuditEvent[] }>('/v1/governance/audit?limit=100', token),
          get<{ approvals: Approval[] }>('/v1/governance/approvals', token),
        ]);
        setAudit(a.events); setApprovals(p.approvals);
      } else {
        const e = await get<{ evidence: Evidence[] }>('/v1/evidence?limit=100', token);
        setEvidence(e.evidence);
      }
      setUpdatedAt(new Date().toISOString());
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not load control-plane data.'); }
    finally { setLoading(false); }
  }, [identity.accessToken, identity.user, mode]);

  useEffect(() => { void refresh(); }, [refresh]);

  async function createApproval(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setApprovalBusy(true); setError(null);
    try {
      const token = await identity.accessToken();
      if (!token) throw new Error('Your session has expired. Sign in again.');
      await post('/v1/governance/approvals', token, { action: approvalAction, resourceId: approvalResource, reason: approvalReason });
      setApprovalResource(''); setApprovalReason('');
      await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not create approval request.'); }
    finally { setApprovalBusy(false); }
  }

  async function decideApproval(id: string, decision: 'approved' | 'rejected') {
    setApprovalBusy(true); setError(null);
    try {
      const token = await identity.accessToken();
      if (!token) throw new Error('Your session has expired. Sign in again.');
      await post('/v1/governance/approvals/' + id + '/decision', token, { decision });
      await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not record approval decision.'); }
    finally { setApprovalBusy(false); }
  }

  if (!identity.configured) return <div className="connection-notice"><b>Identity provider not configured</b><p>Configure OIDC before accessing tenant operations and audit records.</p></div>;
  if (identity.loading) return <div className="projects-empty"><span className="loading-mark">◌</span><b>Checking identity session…</b></div>;
  if (!identity.user) return <div className="connection-notice"><b>Sign in to access {mode}</b><p>All results are fetched from tenant-scoped endpoints. No preview data is substituted.</p><button className="button-primary" onClick={() => void identity.signIn()}>Sign in securely →</button></div>;

  return <section className="control-panel">
    <div className="control-toolbar"><div><div className="overline">LIVE TENANT DATA</div><p>{updatedAt ? 'Last refreshed ' + new Date(updatedAt).toLocaleTimeString() : 'Waiting for first response'}</p></div><button className="button-secondary" disabled={loading} onClick={() => void refresh()}>{loading ? 'Refreshing…' : '↻ Refresh'}</button></div>
    {error && <div className="connection-notice error"><b>Could not load {mode}</b><p>{error}</p></div>}
    {mode === 'operations' && <>
      <div className="control-stat-grid">
        <article className="stat-card"><div className="stat-top"><span>Projects</span><span>▦</span></div><strong>{summary?.projects ?? '—'}</strong><small>Tenant projects</small></article>
        <article className="stat-card"><div className="stat-top"><span>Diagnostic runs</span><span>◉</span></div><strong>{summary?.runs.reduce((n, x) => n + x.count, 0) ?? '—'}</strong><small>All recorded statuses</small></article>
        <article className="stat-card"><div className="stat-top"><span>Queued work</span><span>⌁</span></div><strong>{summary?.queue.find(x => x.status === 'queued')?.count ?? 0}</strong><small>Waiting in durable queue</small></article>
      </div>
      <div className="surface control-table"><div className="surface-heading"><div><div className="overline">EXECUTION</div><h3>Recent diagnostic runs</h3></div><span className="read-only-tag">{runs.length} RECORDS</span></div>
        {runs.length === 0 ? <div className="project-empty-inline">No runs are recorded for this tenant.</div> : runs.map(run => <div className="control-row" key={run.id}><div><b>{run.project_name}</b><small>{run.source_revision.slice(0, 12)} · {new Date(run.created_at).toLocaleString()}</small></div><span className="run-state">{run.status.toUpperCase()}</span></div>)}
      </div>
      <div className="surface control-table">
        <div className="surface-heading"><div><div className="overline">EXECUTION RECOVERY</div><h3>Sandbox reconciliation</h3><p>Remote outcomes are checked without redispatching uncertain executions. Signed receipts are stored once.</p></div><span className="read-only-tag">{reconciliation?.unresolved.length ?? 0} UNRESOLVED</span></div>
        <div className="control-row"><div><b>Dispatch ledger</b><small>{(reconciliation?.counts ?? []).map(x => x.state + ': ' + x.count).join(' · ') || 'No sandbox dispatches recorded'}</small></div><span className="run-state">{reconciliation?.unresolved.length ? 'REVIEW' : 'CLEAR'}</span></div>
        {reconciliation?.unresolved.length ? reconciliation.unresolved.map(item => <article className="audit-row" key={item.execution_id}><div className="audit-marker">◈</div><div><b>{item.state.toUpperCase()} · {item.execution_id.slice(0, 8)}</b><small>Remote: {(item.last_remote_state ?? 'not checked').toUpperCase()} · Queue: {(item.work_status ?? 'missing').toUpperCase()}</small><small>Attempts: {item.dispatch_attempts} dispatch · {item.reconciliation_attempts} reconcile · Last checked {item.last_reconciled_at ? new Date(item.last_reconciled_at).toLocaleString() : 'never'}</small>{(item.reconciliation_error_code || item.last_error_code || item.work_error_code) && <small>Issue: {item.reconciliation_error_code || item.last_error_code || item.work_error_code}</small>}</div></article>) : <div className="project-empty-inline">No unresolved sandbox executions.</div>}
      </div>
      <div className="surface control-table"><div className="surface-heading"><div><div className="overline">QUEUE TELEMETRY</div><h3>Durable work queue</h3></div></div>
        {(summary?.queue ?? []).map(item => <div className="control-row" key={item.status}><div><b>{item.status}</b><small>{item.oldest_created_at ? 'Oldest ' + new Date(item.oldest_created_at).toLocaleString() : 'No pending timestamp'}</small></div><strong>{item.count}</strong></div>)}
        {!summary?.queue.length && <div className="project-empty-inline">No queue records.</div>}
      </div>
    </>}
    {mode === 'evidence' && <div className="surface control-table"><div className="surface-heading"><div><div className="overline">TENANT EVIDENCE INDEX</div><h3>Diagnostic evidence</h3><p>Metadata and SHA-256 digests only. Evidence payload storage and download are not enabled.</p></div><span className="read-only-tag">{evidence.length} RECORDS</span></div>
      {evidence.length === 0 ? <div className="project-empty-inline">No evidence objects are recorded for this tenant.</div> : evidence.map(item => <article className="audit-row" key={item.id}><div className="audit-marker">◈</div><div><b>{item.kind} · {item.project_name}</b><small>Run {item.run_id.slice(0, 8)} · {item.run_status.toUpperCase()} · {new Date(item.created_at).toLocaleString()}</small><small>{item.sha256}</small></div></article>)}
    </div>}
    {mode === 'governance' && <>
      <div className="surface control-table">
        <div className="surface-heading"><div><div className="overline">HUMAN APPROVAL GATE</div><h3>Approval requests</h3><p>Requests are tenant-scoped, expire after 24 hours and require a different owner or admin to decide. An approval record alone does not execute an action.</p></div><span className="read-only-tag">{approvals.filter(item => item.status === 'pending').length} PENDING</span></div>
        <form className="approval-form" onSubmit={createApproval}>
          <label>Action scope<select value={approvalAction} onChange={event => setApprovalAction(event.target.value)}><option value="repository_write">Repository write</option><option value="propose_patch">Propose patch</option><option value="sandbox_execute">Sandbox execution</option></select></label>
          <label>Resource identifier<input required minLength={1} maxLength={256} value={approvalResource} onChange={event => setApprovalResource(event.target.value)} placeholder="Repository, project or sandbox ID" /></label>
          <label>Reason<textarea required minLength={10} maxLength={1000} value={approvalReason} onChange={event => setApprovalReason(event.target.value)} placeholder="Explain the change and why approval is needed." /></label>
          <button className="button-primary" type="submit" disabled={approvalBusy || !approvalResource.trim() || approvalReason.trim().length < 10}>{approvalBusy ? 'Submitting…' : 'Request approval →'}</button>
        </form>
        {approvals.length === 0 ? <div className="project-empty-inline">No approval requests for this tenant.</div> : approvals.map(item => <article className="audit-row" key={item.id}><div className="audit-marker">⛨</div><div><b>{item.action.replaceAll('_', ' ')} · {item.resource_id}</b><small>{item.reason}</small><small>{item.requester_email || 'Requester'} · {new Date(item.created_at).toLocaleString()} · expires {new Date(item.expires_at).toLocaleString()}</small>{item.decider_email && <small>Decided by {item.decider_email}</small>}</div><div className="approval-actions"><span className="run-state">{item.status.toUpperCase()}</span>{item.status === 'pending' && <><button className="button-secondary" disabled={approvalBusy} onClick={() => void decideApproval(item.id, 'approved')}>Approve</button><button className="button-secondary" disabled={approvalBusy} onClick={() => void decideApproval(item.id, 'rejected')}>Reject</button></>}</div></article>)}
      </div>
      <div className="surface control-table"><div className="surface-heading"><div><div className="overline">AUDIT TRAIL</div><h3>Tenant audit events</h3><p>Read-only view of recorded platform actions. Retention and immutability depend on database and storage operations.</p></div><span className="read-only-tag">{audit.length} RECORDS</span></div>
        {audit.length === 0 ? <div className="project-empty-inline">No audit events are recorded for this tenant.</div> : audit.map(event => <article className="audit-row" key={event.id}><div className="audit-marker">◈</div><div><b>{event.action}</b><small>{event.resource_type} · {event.resource_id}</small><small>{new Date(event.created_at).toLocaleString()} · actor {event.actor_id.slice(0, 8)}</small></div><span className="run-state success">{event.decision.toUpperCase()}</span></article>)}
      </div>
    </>}
  </section>;
}
