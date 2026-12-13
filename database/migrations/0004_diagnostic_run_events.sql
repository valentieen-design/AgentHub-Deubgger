-- Durable, tenant-scoped lifecycle events emitted by control-plane and execution-plane services.
CREATE TABLE diagnostic_run_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  run_id uuid NOT NULL,
  event_type text NOT NULL,
  schema_version integer NOT NULL DEFAULT 1 CHECK (schema_version > 0),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, run_id) REFERENCES diagnostic_runs(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX diagnostic_run_events_timeline_idx
  ON diagnostic_run_events(tenant_id, run_id, occurred_at, id);
ALTER TABLE diagnostic_run_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY diagnostic_run_events_tenant_isolation ON diagnostic_run_events
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

-- Worker database role is provisioned out-of-band. It must be a dedicated BYPASSRLS
-- principal with grants limited to work_items, diagnostic_runs, diagnostic_run_events,
-- and evidence_objects. Never reuse the API or migration credentials.
