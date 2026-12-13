-- Tighten tenant-aware evidence relationships and membership visibility.
ALTER TABLE diagnostic_runs ADD CONSTRAINT diagnostic_runs_tenant_id_id_unique UNIQUE (tenant_id, id);
ALTER TABLE evidence_objects DROP CONSTRAINT evidence_objects_run_id_fkey;
ALTER TABLE evidence_objects ADD CONSTRAINT evidence_objects_tenant_run_fk
  FOREIGN KEY (tenant_id, run_id) REFERENCES diagnostic_runs(tenant_id, id) ON DELETE CASCADE;

ALTER TABLE memberships ENABLE ROW LEVEL SECURITY;
CREATE POLICY memberships_tenant_isolation ON memberships
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

-- Ensure evidence cannot be inserted under a tenant different from its run.
CREATE POLICY evidence_tenant_insert_guard ON evidence_objects
  FOR INSERT WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

-- Run and audit rows must be scoped at both read and write boundaries.
DROP POLICY IF EXISTS runs_tenant_isolation ON diagnostic_runs;
CREATE POLICY runs_tenant_isolation ON diagnostic_runs
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
DROP POLICY IF EXISTS audit_tenant_isolation ON audit_events;
CREATE POLICY audit_tenant_isolation ON audit_events
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
