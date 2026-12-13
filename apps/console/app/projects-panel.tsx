'use client';

import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { useIdentity } from './identity-provider';
import { ProjectOperations } from './project-operations';

type Project = { id: string; name: string; description: string | null; created_at: string };
const API_BASE = (process.env.NEXT_PUBLIC_API_BASE_URL || 'http://localhost:4000').replace(/\/$/, '');

async function apiRequest<T>(path: string, token: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...init?.headers,
    },
    cache: 'no-store',
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => null) as { message?: string | string[]; error?: string } | null;
    const message = Array.isArray(payload?.message) ? payload.message.join(', ') : payload?.message;
    throw new Error(message || payload?.error || `API_REQUEST_FAILED_${response.status}`);
  }
  return response.json() as Promise<T>;
}

export function ProjectsPanel() {
  const identity = useIdentity();
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [selectedProject, setSelectedProject] = useState<Project | null>(null);

  const loadProjects = useCallback(async () => {
    if (!identity.user) return;
    setLoading(true);
    setError(null);
    try {
      const token = await identity.accessToken();
      if (!token) throw new Error('Your session has expired. Sign in again.');
      const result = await apiRequest<{ projects: Project[] }>('/v1/projects', token);
      setProjects(result.projects);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load projects.');
    } finally {
      setLoading(false);
    }
  }, [identity.user, identity.accessToken]);

  useEffect(() => { void loadProjects(); }, [loadProjects]);

  async function createProject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCreating(true);
    setError(null);
    setNotice(null);
    try {
      const token = await identity.accessToken();
      if (!token) throw new Error('Your session has expired. Sign in again.');
      await apiRequest<{ project: Project }>('/v1/projects', token, {
        method: 'POST',
        body: JSON.stringify({ name: name.trim(), description: description.trim() || undefined }),
      });
      setName('');
      setDescription('');
      setShowForm(false);
      setNotice('Project created.');
      await loadProjects();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not create project.');
    } finally {
      setCreating(false);
    }
  }

  return <section className="projects-workspace">
    <div className="projects-toolbar">
      <div><div className="overline">TENANT WORKSPACE</div><h2>Your projects</h2><p>Projects are loaded from the authenticated AgentHub API. No sample records are shown.</p></div>
      <div className="projects-actions">
        <button className="button-secondary" onClick={() => void loadProjects()} disabled={!identity.user || loading}>↻ Refresh</button>
        <button className="button-primary" onClick={() => setShowForm((value) => !value)} disabled={!identity.user}>＋ New project</button>
      </div>
    </div>

    {!identity.configured && <div className="connection-notice"><b>Identity provider not configured</b><p>Set NEXT_PUBLIC_OIDC_AUTHORITY and NEXT_PUBLIC_OIDC_CLIENT_ID in the console environment before connecting a tenant.</p></div>}
    {identity.error && <div className="connection-notice error"><b>Sign-in could not be completed</b><p>{identity.error}</p></div>}
    {identity.configured && !identity.loading && !identity.user && <div className="connection-notice"><b>Sign in to view tenant projects</b><p>Project data is protected by OIDC access tokens and tenant membership checks.</p><button className="button-primary" onClick={() => void identity.signIn()}>Sign in securely <span>→</span></button></div>}
    {identity.loading && <div className="projects-empty"><span className="loading-mark">◌</span><b>Checking identity session…</b></div>}

    {identity.user && <>
      <div className="identity-strip"><span className="identity-dot" /><span>Authenticated session</span><small>{identity.user.profile.email || identity.user.profile.sub}</small></div>
      {showForm && <form className="project-form surface" onSubmit={createProject}>
        <div className="surface-heading"><div><div className="overline">NEW WORKSPACE RESOURCE</div><h3>Create project</h3></div><button type="button" className="dialog-close inline-close" onClick={() => setShowForm(false)}>×</button></div>
        <label>Project name<input required minLength={2} maxLength={120} value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. Customer platform" /></label>
        <label>Description <span>Optional</span><textarea maxLength={2000} rows={3} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="What is this project for?" /></label>
        <div className="form-actions"><button type="button" className="button-secondary" onClick={() => setShowForm(false)}>Cancel</button><button type="submit" className="button-primary" disabled={creating || name.trim().length < 2}>{creating ? 'Creating…' : 'Create project'}</button></div>
      </form>}
      {notice && <div className="inline-notice">{notice}</div>}
      {error && <div className="connection-notice error"><b>Request failed</b><p>{error}</p></div>}
      {loading ? <div className="projects-empty"><span className="loading-mark">◌</span><b>Loading projects…</b></div> : selectedProject ? <ProjectOperations project={selectedProject} onClose={() => setSelectedProject(null)} /> : projects.length === 0 ? <div className="projects-empty surface"><div className="empty-project-icon">▦</div><b>No projects in this tenant yet</b><p>Create a project to connect a repository and start an evidence-backed diagnostic run.</p><button className="button-primary" onClick={() => setShowForm(true)}>Create your first project <span>→</span></button></div> : <div className="project-list">{projects.map((project) => <article className="project-row surface" key={project.id}><div className="project-symbol">▦</div><div className="project-main"><b>{project.name}</b><p>{project.description || 'No description provided.'}</p><small>Created {new Date(project.created_at).toLocaleDateString()}</small></div><span className="project-id">{project.id.slice(0, 8)}</span><span className="project-status">ACTIVE</span><button className="project-open" onClick={() => setSelectedProject(project)}>Open →</button></article>)}</div>}
    </>}
  </section>;
}
