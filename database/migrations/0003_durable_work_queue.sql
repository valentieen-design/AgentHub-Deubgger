-- Durable, tenant-scoped work queue. Jobs are created in the same transaction as their diagnostic run.
CREATE TABLE work_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  run_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('diagnostic_run')),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','leased','completed','dead_letter','cancelled')),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts integer NOT NULL DEFAULT 5 CHECK (max_attempts BETWEEN 1 AND 20),
  available_at timestamptz NOT NULL DEFAULT now(),
  lease_owner text,
  lease_token uuid,
  lease_expires_at timestamptz,
  last_error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, run_id) REFERENCES diagnostic_runs(tenant_id, id) ON DELETE CASCADE,
  UNIQUE (tenant_id, run_id, kind),
  CHECK ((status = 'leased') = (lease_token IS NOT NULL AND lease_expires_at IS NOT NULL AND lease_owner IS NOT NULL))
);
CREATE INDEX work_items_claim_idx ON work_items(status, available_at, created_at) WHERE status IN ('queued','leased');
ALTER TABLE work_items ENABLE ROW LEVEL SECURITY;
CREATE POLICY work_items_tenant_isolation ON work_items
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
