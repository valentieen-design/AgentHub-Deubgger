CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE tenants (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE users (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), external_subject text NOT NULL UNIQUE, email text, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE memberships (tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE, role text NOT NULL CHECK (role IN ('owner','admin','engineer','viewer')), created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (tenant_id,user_id));
CREATE TABLE projects (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, name text NOT NULL, description text, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (tenant_id,id));
CREATE TABLE repository_connections (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, project_id uuid NOT NULL, provider text NOT NULL CHECK (provider IN ('github','gitlab')), external_repo_id text NOT NULL, display_name text NOT NULL, default_branch text, credential_reference text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), FOREIGN KEY (tenant_id,project_id) REFERENCES projects(tenant_id,id), UNIQUE (tenant_id,provider,external_repo_id));
CREATE TABLE diagnostic_runs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, project_id uuid NOT NULL, source_revision text NOT NULL, status text NOT NULL CHECK (status IN ('queued','planning','running','verifying','awaiting_approval','succeeded','failed','cancelled')), attempt integer NOT NULL DEFAULT 1 CHECK (attempt > 0), policy_version text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), FOREIGN KEY (tenant_id,project_id) REFERENCES projects(tenant_id,id));
CREATE INDEX diagnostic_runs_tenant_created_idx ON diagnostic_runs(tenant_id,created_at DESC);
CREATE TABLE evidence_objects (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, run_id uuid NOT NULL REFERENCES diagnostic_runs(id) ON DELETE CASCADE, kind text NOT NULL, object_uri text NOT NULL, sha256 text NOT NULL, metadata jsonb NOT NULL DEFAULT '{}'::jsonb, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE audit_events (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, actor_id uuid, action text NOT NULL, resource_type text NOT NULL, resource_id uuid, decision text NOT NULL, details jsonb NOT NULL DEFAULT '{}'::jsonb, created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX audit_events_tenant_created_idx ON audit_events(tenant_id,created_at DESC);

-- Tenant row-level security is enabled as a defence-in-depth boundary. The API must set app.tenant_id per transaction.
ALTER TABLE projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE repository_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE diagnostic_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE evidence_objects ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY projects_tenant_isolation ON projects USING (tenant_id = current_setting('app.tenant_id', true)::uuid);
CREATE POLICY repositories_tenant_isolation ON repository_connections USING (tenant_id = current_setting('app.tenant_id', true)::uuid);
CREATE POLICY runs_tenant_isolation ON diagnostic_runs USING (tenant_id = current_setting('app.tenant_id', true)::uuid);
CREATE POLICY evidence_tenant_isolation ON evidence_objects USING (tenant_id = current_setting('app.tenant_id', true)::uuid);
CREATE POLICY audit_tenant_isolation ON audit_events USING (tenant_id = current_setting('app.tenant_id', true)::uuid);
