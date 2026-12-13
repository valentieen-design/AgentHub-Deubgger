'use client';

import { useEffect, useMemo, useState } from 'react';
import { useIdentity } from './identity-provider';
import { ProjectsPanel } from './projects-panel';
import { ControlPanel } from './control-panel';
import { AgentWorkspacePanel } from './agent-workspace';

const modules = [
  { id: 'overview', label: 'Overview', group: 'WORKSPACE', icon: '◫', description: 'Your engineering command centre.' },
  { id: 'projects', label: 'Projects', group: 'WORKSPACE', icon: '▦', description: 'Repositories, environments and project health.' },
  { id: 'agents', label: 'Agent workspace', group: 'INTELLIGENCE', icon: '✳', description: 'Specialist agents and task conversations.' },
  { id: 'debugger', label: 'TITAN debugger', group: 'INTELLIGENCE', icon: '⌘', description: 'Evidence-led diagnostics and repair verification.' },
  { id: 'studio', label: 'Engineering studio', group: 'BUILD', icon: '⌁', description: 'Build, inspect and validate engineering work.' },
  { id: 'workflows', label: 'Workflow studio', group: 'BUILD', icon: '⌬', description: 'Compose governed automation workflows.' },
  { id: 'sandbox', label: 'Sandbox lab', group: 'BUILD', icon: '⬡', description: 'Isolated execution environments.' },
  { id: 'quality', label: 'Quality engine', group: 'BUILD', icon: '◈', description: 'APEX quality dimensions and test plans.' },
  { id: 'operations', label: 'Operations', group: 'CONTROL', icon: '◉', description: 'Runs, queues, events and service health.' },
  { id: 'evidence', label: 'Evidence vault', group: 'CONTROL', icon: '▤', description: 'Traceable diagnostic evidence and reports.' },
  { id: 'governance', label: 'Governance', group: 'CONTROL', icon: '⛨', description: 'Approvals, autonomy policies and audit trails.' },
  { id: 'settings', label: 'Settings', group: 'CONTROL', icon: '⚙', description: 'Identity, integrations and workspace configuration.' },
];

const readiness = [
  { name: 'Console', state: 'Available', detail: 'Next.js application shell', ok: true },
  { name: 'API', state: 'Configure', detail: 'API endpoint and OIDC identity required', ok: false },
  { name: 'Database', state: 'Not provisioned', detail: 'PostgreSQL migrations not yet applied', ok: false },
  { name: 'Worker', state: 'Configure', detail: 'Worker database identity and GitHub App required', ok: false },
  { name: 'AI providers', state: 'Not configured', detail: 'No model credentials supplied', ok: false },
  { name: 'Sandbox', state: 'Not deployed', detail: 'Isolated execution plane not available yet', ok: false },
];

function Icon({ children }: { children: React.ReactNode }) {
  return <span className="icon" aria-hidden="true">{children}</span>;
}

export default function Home() {
  const [active, setActive] = useState('overview');
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [showSetup, setShowSetup] = useState(false);
  const [clock, setClock] = useState('');
  const [expanded, setExpanded] = useState(true);
  const identity = useIdentity();

  useEffect(() => {
    const update = () => setClock(new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date()));
    update();
    const timer = window.setInterval(update, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setSearchOpen((value) => !value);
      }
      if (event.key === 'Escape') { setSearchOpen(false); setShowSetup(false); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const current = modules.find((item) => item.id === active) ?? modules[0]!;
  const filtered = useMemo(() => modules.filter((item) => item.label.toLowerCase().includes(query.toLowerCase()) || item.description.toLowerCase().includes(query.toLowerCase())), [query]);

  return (
    <main className="app-shell">
      <aside className={expanded ? 'sidebar' : 'sidebar collapsed'}>
        <div className="brand-row">
          <div className="brand-mark">A<span>Ω</span></div>
          {expanded && <div className="brand-copy">AGENTHUB<span>ENGINEERING CONTROL PLANE</span></div>}
          <button className="collapse-btn" aria-label="Toggle sidebar" onClick={() => setExpanded(!expanded)}>⇤</button>
        </div>
        {expanded && <button className="workspace-switch"><span className="workspace-avatar">W</span><span><b>Workspace</b><small>Local environment</small></span><span className="switch-caret">⌄</span></button>}
        <nav className="nav-list" aria-label="Main navigation">
          {['WORKSPACE','INTELLIGENCE','BUILD','CONTROL'].map((group) => (
            <div className="nav-group" key={group}>
              {expanded && <div className="nav-label">{group}</div>}
              {modules.filter((item) => item.group === group).map((item) => (
                <button key={item.id} className={active === item.id ? 'nav-item active' : 'nav-item'} title={item.label} onClick={() => setActive(item.id)}>
                  <Icon>{item.icon}</Icon>{expanded && <span>{item.label}</span>}{active === item.id && <i />}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="environment"><span className="environment-dot" /><span>{expanded ? 'LOCAL PREVIEW' : 'LOCAL'}</span></div>
          {expanded && <div className="profile"><div className="profile-avatar">AH</div><div><b>Workspace owner</b><small>Identity not connected</small></div><span className="profile-more">···</span></div>}
        </div>
      </aside>

      <section className="main-area">
        <header className="topbar">
          <div className="breadcrumbs"><span>AGENTHUB</span><b>/</b><strong>{current.label.toUpperCase()}</strong></div>
          <div className="topbar-actions">
            <span className="local-clock">{clock || '--:--'}</span>
            <button className="icon-button" aria-label="Search modules" onClick={() => setSearchOpen(true)}>⌕</button>
            <button className="search-trigger" onClick={() => setSearchOpen(true)}>Search anything <kbd>⌘ K</kbd></button>
            <button className="help-button" onClick={() => setActive('settings')}>Help & setup</button>
            {identity.configured && !identity.loading && (identity.user ? <button className="identity-button" onClick={() => void identity.signOut()}>Sign out</button> : <button className="identity-button" onClick={() => void identity.signIn()}>Sign in</button>)}
            <div className="top-avatar">AH</div>
          </div>
        </header>

        <div className="page-content">
          <div className="page-heading">
            <div><div className="overline">CONTROL PLANE <span>•</span> {current.group}</div><h1>{active === 'overview' ? 'Engineering, in focus.' : current.label}</h1><p>{active === 'overview' ? 'One place to coordinate agents, software quality and governed execution.' : current.description}</p></div>
            <div className="heading-actions"><button className="button-secondary" onClick={() => setActive('operations')}>View operations <span>↗</span></button><button className="button-primary" onClick={() => setShowSetup(true)}><span>＋</span> Start setup</button></div>
          </div>

          {active === 'projects' ? <ProjectsPanel /> : active === 'agents' ? <AgentWorkspacePanel /> : active === 'operations' || active === 'governance' || active === 'evidence' ? <ControlPanel mode={active} /> : active === 'overview' ? <>
            <section className="hero-card">
              <div className="hero-orbit orbit-one" /><div className="hero-orbit orbit-two" /><div className="hero-content">
                <div className="hero-tag"><span className="pulse-dot" /> PLATFORM FOUNDATION</div>
                <h2>Your command centre.<br/><em>Built for verified work.</em></h2>
                <p>Connect your identity, data plane and execution services. Then run diagnostics with evidence at every step.</p>
                <button className="hero-action" onClick={() => setActive('settings')}>Configure your environment <span>→</span></button>
              </div>
              <div className="hero-visual" aria-hidden="true"><div className="core-ring ring-a" /><div className="core-ring ring-b" /><div className="core-node">A<span>Ω</span></div><div className="orbit-node node-a">AI</div><div className="orbit-node node-b">D1</div><div className="orbit-node node-c">Q</div><div className="orbit-node node-d">12D</div></div>
              <div className="hero-foot"><span>GOVERNED AUTONOMY</span><span>·</span><span>EVIDENCE FIRST</span><span>·</span><span>HUMAN CONTROL</span></div>
            </section>

            <div className="section-row"><div><div className="overline">LIVE WORKSPACE</div><h2>Platform overview</h2></div><span className="read-only-tag">PREVIEW DATA · NO LIVE TENANT CONNECTED</span></div>
            <section className="stat-grid">
              <article className="stat-card"><div className="stat-top"><span>Projects</span><span className="stat-icon">▦</span></div><strong>—</strong><small>Awaiting workspace connection</small><div className="stat-line"><i style={{width:'12%'}} /></div></article>
              <article className="stat-card"><div className="stat-top"><span>Active runs</span><span className="stat-icon">◉</span></div><strong>—</strong><small>No live execution telemetry</small><div className="stat-line"><i style={{width:'0%'}} /></div></article>
              <article className="stat-card"><div className="stat-top"><span>Agent roles</span><span className="stat-icon">✳</span></div><strong>16</strong><small>Defined · model execution not connected</small><div className="stat-line"><i style={{width:'45%'}} /></div></article>
              <article className="stat-card"><div className="stat-top"><span>Verified repairs</span><span className="stat-icon">◈</span></div><strong>—</strong><small>Independent verification required</small><div className="stat-line"><i style={{width:'0%'}} /></div></article>
            </section>

            <section className="lower-grid">
              <article className="surface activity-panel">
                <div className="surface-heading"><div><div className="overline">EXECUTION STREAM</div><h3>Recent activity</h3></div><button className="text-action" onClick={() => setActive('operations')}>Open operations <span>→</span></button></div>
                <div className="empty-stream"><div className="stream-graphic"><span>⌁</span><i /><i /><i /></div><b>Nothing running yet</b><p>Workflow events, agent activity and diagnostic findings will appear here once the services are connected.</p><button className="button-secondary" onClick={() => setShowSetup(true)}>Connect your first service</button></div>
              </article>
              <article className="surface readiness-panel">
                <div className="surface-heading"><div><div className="overline">INFRASTRUCTURE</div><h3>Service readiness</h3></div><span className="readiness-count">1 / 6</span></div>
                <div className="readiness-list">{readiness.map((item) => <div className="readiness-item" key={item.name}><span className={item.ok ? 'service-state ok' : 'service-state'}>{item.ok ? '✓' : '·'}</span><div><b>{item.name}</b><small>{item.detail}</small></div><span className={item.ok ? 'state-label ok' : 'state-label'}>{item.state}</span></div>)}</div>
                <button className="text-action readiness-link" onClick={() => setActive('settings')}>Review configuration <span>→</span></button>
              </article>
            </section>
          </> : <section className="module-workspace">
            <div className="module-intro surface"><div className="module-icon">{current.icon}</div><div><div className="overline">{current.group} MODULE</div><h2>{current.label}</h2><p>{current.description}</p></div></div>
            <div className="module-grid">
              <article className="surface module-card"><div className="overline">CURRENT STATE</div><h3>Service not connected</h3><p>This module is part of the platform navigation. Its live workflows will be enabled when the API, tenant identity and required services are configured.</p><span className="module-state">CONFIGURATION REQUIRED</span></article>
              <article className="surface module-card"><div className="overline">NEXT STEP</div><h3>Configure the platform</h3><p>Set up identity, PostgreSQL, the worker execution plane and external integrations before enabling production actions.</p><button className="button-primary" onClick={() => setActive('settings')}>Open setup <span>→</span></button></article>
            </div>
          </section>}
          <footer className="footer"><span>AGENTHUB Ω <b>·</b> TITAN DIAGNOSTICS</span><span>Evidence first. Verified changes only.</span><span>LOCAL PREVIEW</span></footer>
        </div>
      </section>

      {searchOpen && <div className="overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) setSearchOpen(false); }}><div className="command-dialog"><div className="command-input"><span>⌕</span><input autoFocus placeholder="Search modules and capabilities..." value={query} onChange={(event) => setQuery(event.target.value)} /><kbd>ESC</kbd></div><div className="command-label">NAVIGATION</div>{filtered.map((item) => <button className="command-result" key={item.id} onClick={() => { setActive(item.id); setSearchOpen(false); setQuery(''); }}><span>{item.icon}</span><div><b>{item.label}</b><small>{item.description}</small></div><kbd>↵</kbd></button>)}{filtered.length === 0 && <div className="no-results">No matching modules.</div>}<div className="command-footer">Use ↑ ↓ to navigate · ESC to close</div></div></div>}

      {showSetup && <div className="overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowSetup(false); }}><div className="setup-dialog"><button className="dialog-close" onClick={() => setShowSetup(false)}>×</button><div className="overline">PLATFORM ONBOARDING</div><h2>Prepare your workspace</h2><p>These services must be configured before AgentHub can run tenant-scoped diagnostics or agent workflows.</p><div className="setup-steps">{['Configure OIDC identity provider','Provision PostgreSQL and apply migrations','Install GitHub App and connect a repository','Deploy the dedicated diagnostic worker','Configure model provider credentials','Deploy isolated sandbox execution'].map((step,index) => <div className="setup-step" key={step}><span>{String(index+1).padStart(2,'0')}</span><b>{step}</b><i>Not configured</i></div>)}</div><button className="button-primary full-width" onClick={() => { setShowSetup(false); setActive('settings'); }}>Open configuration <span>→</span></button><small className="dialog-note">No external changes are made from this preview.</small></div></div>}
    </main>
  );
}
