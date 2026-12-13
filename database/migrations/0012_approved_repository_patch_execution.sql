-- Approval-gated repository patch execution. This creates a proposal branch only;
-- it never merges into the target branch or executes repository content.
ALTER TABLE work_items
  DROP CONSTRAINT work_items_kind_check,
  ADD CONSTRAINT work_items_kind_check
    CHECK (kind IN ('diagnostic_run','sandbox_execute','repository_patch'));

ALTER TABLE repository_connections ADD CONSTRAINT repository_connections_tenant_id_unique UNIQUE (tenant_id,id);

CREATE TABLE repository_patch_executions (
  execution_id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  run_id uuid NOT NULL,
  work_item_id uuid NOT NULL UNIQUE,
  repository_connection_id uuid NOT NULL,
  approval_id uuid NOT NULL,
  resource_id text NOT NULL CHECK (length(resource_id) BETWEEN 1 AND 256),
  repository_id text NOT NULL CHECK (repository_id ~ '^[0-9]{1,20}$'),
  installation_id text NOT NULL CHECK (installation_id ~ '^[0-9]{1,20}$'),
  base_commit_sha char(40) NOT NULL CHECK (base_commit_sha ~ '^[a-f0-9]{40}$'),
  branch_name text NOT NULL CHECK (branch_name ~ '^agenthub/[0-9a-f-]{36}$'),
  patch_digest char(64) NOT NULL CHECK (patch_digest ~ '^[a-f0-9]{64}$'),
  immutable_intent jsonb NOT NULL,
  state text NOT NULL DEFAULT 'prepared'
    CHECK (state IN ('prepared','applying','unknown','completed','failed')),
  resulting_commit_sha char(40) CHECK (resulting_commit_sha IS NULL OR resulting_commit_sha ~ '^[a-f0-9]{40}$'),
  last_error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, run_id) REFERENCES diagnostic_runs(tenant_id,id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, repository_connection_id) REFERENCES repository_connections(tenant_id,id) ON DELETE CASCADE,
  UNIQUE (tenant_id, execution_id),
  UNIQUE (tenant_id, branch_name)
);
CREATE INDEX repository_patch_execution_state_idx
  ON repository_patch_executions(state,updated_at)
  WHERE state IN ('prepared','applying');

CREATE FUNCTION public.prevent_repository_patch_intent_mutation()
RETURNS trigger LANGUAGE plpgsql AS $patch$
BEGIN
  IF NEW.execution_id <> OLD.execution_id
    OR NEW.tenant_id <> OLD.tenant_id
    OR NEW.run_id <> OLD.run_id
    OR NEW.work_item_id <> OLD.work_item_id
    OR NEW.repository_connection_id <> OLD.repository_connection_id
    OR NEW.approval_id <> OLD.approval_id
    OR NEW.resource_id <> OLD.resource_id
    OR NEW.repository_id <> OLD.repository_id
    OR NEW.installation_id <> OLD.installation_id
    OR NEW.base_commit_sha <> OLD.base_commit_sha
    OR NEW.branch_name <> OLD.branch_name
    OR NEW.patch_digest <> OLD.patch_digest
    OR NEW.immutable_intent <> OLD.immutable_intent THEN
    RAISE EXCEPTION 'REPOSITORY_PATCH_INTENT_IMMUTABLE';
  END IF;
  RETURN NEW;
END;
$patch$;
CREATE TRIGGER repository_patch_intent_immutable
  BEFORE UPDATE ON repository_patch_executions
  FOR EACH ROW EXECUTE FUNCTION public.prevent_repository_patch_intent_mutation();

ALTER TABLE repository_patch_executions ENABLE ROW LEVEL SECURITY;
ALTER TABLE repository_patch_executions FORCE ROW LEVEL SECURITY;
CREATE POLICY repository_patch_execution_tenant_isolation
  ON repository_patch_executions
  USING (tenant_id = current_setting('app.tenant_id',true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id',true)::uuid);

CREATE TABLE repository_patch_execution_events (
  id bigserial PRIMARY KEY,
  execution_id uuid NOT NULL,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, execution_id) REFERENCES repository_patch_executions(tenant_id, execution_id) ON DELETE CASCADE,
  from_state text,
  to_state text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  occurred_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE repository_patch_execution_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE repository_patch_execution_events FORCE ROW LEVEL SECURITY;
CREATE POLICY repository_patch_execution_events_tenant_isolation
  ON repository_patch_execution_events
  USING (tenant_id = current_setting('app.tenant_id',true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id',true)::uuid);

CREATE FUNCTION public.transition_repository_patch_execution(
  p_execution_id uuid,p_tenant_id uuid,p_expected_states text[],
  p_next_state text,p_metadata jsonb DEFAULT '{}'::jsonb
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_previous text;
BEGIN
  IF p_next_state NOT IN ('applying','unknown','completed','failed')
    OR p_expected_states IS NULL OR cardinality(p_expected_states)=0
    OR (p_next_state='applying' AND NOT (p_expected_states <@ ARRAY['prepared','applying','unknown']::text[]))
    OR (p_next_state='unknown' AND NOT (p_expected_states <@ ARRAY['applying','unknown']::text[]))
    OR (p_next_state='completed' AND (NOT (p_expected_states <@ ARRAY['applying']::text[])
      OR COALESCE(p_metadata->>'commitSha','') !~ '^[a-f0-9]{40}$'))
    OR (p_next_state='failed' AND NOT (p_expected_states <@ ARRAY['prepared','applying']::text[]))
  THEN RETURN FALSE; END IF;
  SELECT state INTO v_previous FROM repository_patch_executions
   WHERE execution_id=p_execution_id AND tenant_id=p_tenant_id AND state=ANY(p_expected_states)
   FOR UPDATE;
  IF NOT FOUND THEN RETURN FALSE; END IF;
  UPDATE repository_patch_executions
    SET state=p_next_state,
        resulting_commit_sha=CASE WHEN p_next_state='completed' THEN p_metadata->>'commitSha' ELSE resulting_commit_sha END,
        last_error_code=CASE WHEN p_next_state IN ('unknown','failed') THEN left(COALESCE(p_metadata->>'errorCode','PATCH_FAILED'),100) WHEN p_next_state='completed' THEN NULL ELSE last_error_code END,
        updated_at=clock_timestamp()
    WHERE execution_id=p_execution_id AND tenant_id=p_tenant_id AND state=v_previous;
  IF NOT FOUND THEN RETURN FALSE; END IF;
  INSERT INTO repository_patch_execution_events(execution_id,tenant_id,from_state,to_state,metadata)
    VALUES(p_execution_id,p_tenant_id,v_previous,p_next_state,COALESCE(p_metadata,'{}'::jsonb));
  RETURN TRUE;
END $$;
REVOKE ALL ON FUNCTION public.transition_repository_patch_execution(uuid,uuid,text[],text,jsonb) FROM PUBLIC;
