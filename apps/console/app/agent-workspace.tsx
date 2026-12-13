'use client';

import { useEffect, useState } from 'react';
import { useIdentity } from './identity-provider';

const API = (process.env.NEXT_PUBLIC_API_BASE_URL || 'http://localhost:4000').replace(/\/$/, '');
type Agent = { id: string; name: string; responsibility: string; availability: string; execution: string };
type Catalog = { agents: Agent[]; runtime: { status: string; modelProvider: string; executionEnabled: boolean; limitation: string } };

export function AgentWorkspacePanel() {
  const identity = useIdentity();
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    async function load() {
      if (!identity.user) return;
      setLoading(true); setError(null);
      try {
        const token = await identity.accessToken();
        if (!token) throw new Error('Your session has expired. Sign in again.');
        const response = await fetch(API + '/v1/agents/catalog', { headers: { Authorization: 'Bearer ' + token }, cache: 'no-store' });
        if (!response.ok) throw new Error('AGENT_CATALOG_REQUEST_FAILED_' + response.status);
        const result = await response.json() as Catalog;
        if (active) setCatalog(result);
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : 'Could not load the agent catalog.');
      } finally { if (active) setLoading(false); }
    }
    void load();
    return () => { active = false; };
  }, [identity.accessToken, identity.user, reload]);

  if (!identity.configured) return <div className="connection-notice"><b>Identity provider not configured</b><p>Configure OIDC before accessing the tenant agent catalog.</p></div>;
  if (identity.loading) return <div className="projects-empty"><span className="loading-mark">◌</span><b>Checking identity session…</b></div>;
  if (!identity.user) return <div className="connection-notice"><b>Sign in to view specialist roles</b><p>The catalog is tenant-authenticated. Agent execution is not yet enabled.</p><button className="button-primary" onClick={() => void identity.signIn()}>Sign in securely →</button></div>;

  return <section className="agent-workspace">
    <div className="surface agent-runtime-banner">
      <div><div className="overline">AGENT RUNTIME</div><h3>{catalog?.runtime.status === 'not_configured' ? 'Execution plane not connected' : 'Runtime status unavailable'}</h3><p>{catalog?.runtime.limitation || 'Loading runtime status…'}</p></div>
      <span className="module-state">CATALOG ONLY</span>
    </div>
    {error && <div className="connection-notice error"><b>Agent catalog unavailable</b><p>{error}</p></div>}
    <div className="agent-catalog-head"><div><div className="overline">SPECIALIST DIRECTORY</div><h2>16 defined roles</h2><p>Role definitions are available. No model-backed agents are currently executing.</p></div><button className="button-secondary" disabled={loading} onClick={() => setReload(value => value + 1)}>↻ Refresh</button></div>
    {loading && !catalog ? <div className="projects-empty"><span className="loading-mark">◌</span><b>Loading specialist directory…</b></div> : <div className="agent-catalog-grid">{(catalog?.agents ?? []).map(agent => <article className="surface agent-card" key={agent.id}><div className="agent-card-top"><span className="agent-avatar">✳</span><span className="module-state">DEFINED</span></div><h3>{agent.name}</h3><p>{agent.responsibility}</p><small>{agent.id}</small><div className="agent-card-foot"><span>Execution</span><b>Not connected</b></div></article>)}</div>}
  </section>;
}
