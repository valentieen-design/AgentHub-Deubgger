-- Tenant-scoped, human-reviewed approval requests. Approval records are not
-- execution credentials: workers must still bind and consume a grant at action time.
CREATE TABLE governance_approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  requested_by uuid NOT NULL REFERENCES users(id),
  decided_by uuid REFERENCES users(id),
  action text NOT NULL CHECK (action IN ('repository_write','propose_patch','sandbox_execute')),
  resource_id text NOT NULL CHECK (length(resource_id) BETWEEN 1 AND 256),
  reason text NOT NULL CHECK (length(reason) BETWEEN 10 AND 1000),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','expired')),
  expires_at timestamptz NOT NULL,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (decided_by IS NULL OR decided_by <> requested_by),
  CHECK ((status = 'pending' AND decided_by IS NULL AND decided_at IS NULL)
      OR (status <> 'pending' AND decided_by IS NOT NULL AND decided_at IS NOT NULL))
);
CREATE INDEX governance_approvals_tenant_status_created_idx
  ON governance_approvals(tenant_id, status, created_at DESC);
ALTER TABLE governance_approvals ENABLE ROW LEVEL SECURITY;
CREATE POLICY governance_approvals_tenant_select ON governance_approvals
  FOR SELECT USING (tenant_id = current_setting('app.tenant_id', true)::uuid);
CREATE POLICY governance_approvals_tenant_insert ON governance_approvals
  FOR INSERT WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
CREATE POLICY governance_approvals_tenant_update ON governance_approvals
  FOR UPDATE USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
