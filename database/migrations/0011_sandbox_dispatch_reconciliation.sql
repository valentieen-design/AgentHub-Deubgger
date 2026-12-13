-- Durable local ledger for remote sandbox side effects.
-- The execution UUID and immutable intent survive worker retries and process crashes.
CREATE TABLE sandbox_execution_dispatches (
  execution_id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  run_id uuid NOT NULL,
  work_item_id uuid NOT NULL,
  approval_id uuid NOT NULL,
  resource_id text NOT NULL CHECK (length(resource_id) BETWEEN 1 AND 256),
  immutable_intent jsonb NOT NULL,
  state text NOT NULL DEFAULT 'prepared'
    CHECK (state IN ('prepared','dispatching','unknown','completed','failed')),
  dispatch_attempts integer NOT NULL DEFAULT 0 CHECK (dispatch_attempts >= 0),
  last_error_code text,
  attestation_digest text CHECK (attestation_digest IS NULL OR attestation_digest ~ '^[a-f0-9]{64}$'),
  last_transition_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, run_id) REFERENCES diagnostic_runs(tenant_id, id) ON DELETE CASCADE,
  UNIQUE (tenant_id, execution_id),
  UNIQUE (work_item_id)
);

CREATE INDEX sandbox_dispatch_reconcile_idx
  ON sandbox_execution_dispatches(state, last_transition_at)
  WHERE state IN ('dispatching','unknown');

CREATE TABLE sandbox_execution_dispatch_events (
  id bigserial PRIMARY KEY,
  execution_id uuid NOT NULL REFERENCES sandbox_execution_dispatches(execution_id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  from_state text,
  to_state text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sandbox_dispatch_events_execution_idx
  ON sandbox_execution_dispatch_events(execution_id, occurred_at, id);

ALTER TABLE sandbox_execution_dispatches ENABLE ROW LEVEL SECURITY;
ALTER TABLE sandbox_execution_dispatches FORCE ROW LEVEL SECURITY;
CREATE POLICY sandbox_dispatch_tenant_isolation ON sandbox_execution_dispatches
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

ALTER TABLE sandbox_execution_dispatch_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE sandbox_execution_dispatch_events FORCE ROW LEVEL SECURITY;
CREATE POLICY sandbox_dispatch_events_tenant_isolation ON sandbox_execution_dispatch_events
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

-- Identity and intent cannot be rewritten after the API has committed the outbox row.
CREATE FUNCTION public.prevent_sandbox_dispatch_intent_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.execution_id <> OLD.execution_id
    OR NEW.tenant_id <> OLD.tenant_id
    OR NEW.run_id <> OLD.run_id
    OR NEW.work_item_id <> OLD.work_item_id
    OR NEW.approval_id <> OLD.approval_id
    OR NEW.resource_id <> OLD.resource_id
    OR NEW.immutable_intent <> OLD.immutable_intent THEN
    RAISE EXCEPTION 'SANDBOX_DISPATCH_INTENT_IMMUTABLE';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sandbox_dispatch_intent_immutable
  BEFORE UPDATE ON sandbox_execution_dispatches
  FOR EACH ROW EXECUTE FUNCTION public.prevent_sandbox_dispatch_intent_mutation();

-- State transitions are conditional and append their audit row in the same transaction.
CREATE FUNCTION public.transition_sandbox_dispatch(
  p_execution_id uuid,
  p_tenant_id uuid,
  p_expected_states text[],
  p_next_state text,
  p_metadata jsonb DEFAULT '{}'::jsonb
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_previous_state text;
BEGIN
  IF p_next_state NOT IN ('dispatching','unknown','completed','failed')
    OR p_expected_states IS NULL OR cardinality(p_expected_states) = 0
    OR (p_next_state = 'dispatching' AND NOT (p_expected_states <@ ARRAY['prepared','dispatching','unknown']::text[]))
    OR (p_next_state = 'unknown' AND NOT (p_expected_states <@ ARRAY['dispatching','unknown']::text[]))
    OR (p_next_state = 'completed' AND (NOT (p_expected_states <@ ARRAY['dispatching']::text[])
      OR COALESCE(p_metadata->>'attestationDigest','') !~ '^[a-f0-9]{64}

  SELECT state INTO v_previous_state
  FROM sandbox_execution_dispatches
  WHERE execution_id = p_execution_id
    AND tenant_id = p_tenant_id
    AND state = ANY(p_expected_states)
  FOR UPDATE;

  IF NOT FOUND THEN RETURN FALSE; END IF;

  UPDATE sandbox_execution_dispatches
  SET state = p_next_state,
      dispatch_attempts = dispatch_attempts + CASE WHEN p_next_state = 'dispatching' THEN 1 ELSE 0 END,
      last_error_code = CASE WHEN p_next_state = 'unknown' OR p_next_state = 'failed'
        THEN left(COALESCE(p_metadata->>'errorCode','REMOTE_EXECUTION_UNCERTAIN'),100)
        WHEN p_next_state = 'completed' THEN NULL ELSE last_error_code END,
      attestation_digest = CASE WHEN p_next_state = 'completed'
        THEN p_metadata->>'attestationDigest' ELSE attestation_digest END,
      last_transition_at = clock_timestamp(),
      updated_at = clock_timestamp()
  WHERE execution_id = p_execution_id
    AND tenant_id = p_tenant_id
    AND state = v_previous_state;

  IF NOT FOUND THEN RETURN FALSE; END IF;

  INSERT INTO sandbox_execution_dispatch_events
    (execution_id, tenant_id, from_state, to_state, metadata)
  VALUES (p_execution_id, p_tenant_id, v_previous_state, p_next_state,
          COALESCE(p_metadata,'{}'::jsonb));
  RETURN TRUE;
END;
$$;
REVOKE ALL ON FUNCTION public.transition_sandbox_dispatch(uuid, uuid, text[], text, jsonb) FROM PUBLIC;
))
    OR (p_next_state = 'failed' AND NOT (p_expected_states <@ ARRAY['prepared','dispatching','unknown']::text[])) THEN
    RETURN FALSE;
  END IF;

  SELECT state INTO v_previous_state
  FROM sandbox_execution_dispatches
  WHERE execution_id = p_execution_id
    AND tenant_id = p_tenant_id
    AND state = ANY(p_expected_states)
  FOR UPDATE;

  IF NOT FOUND THEN RETURN FALSE; END IF;

  UPDATE sandbox_execution_dispatches
  SET state = p_next_state,
      dispatch_attempts = dispatch_attempts + CASE WHEN p_next_state = 'dispatching' THEN 1 ELSE 0 END,
      last_error_code = CASE WHEN p_next_state = 'unknown' OR p_next_state = 'failed'
        THEN left(COALESCE(p_metadata->>'errorCode','REMOTE_EXECUTION_UNCERTAIN'),100)
        WHEN p_next_state = 'completed' THEN NULL ELSE last_error_code END,
      attestation_digest = CASE WHEN p_next_state = 'completed'
        THEN p_metadata->>'attestationDigest' ELSE attestation_digest END,
      last_transition_at = clock_timestamp(),
      updated_at = clock_timestamp()
  WHERE execution_id = p_execution_id
    AND tenant_id = p_tenant_id
    AND state = v_previous_state;

  IF NOT FOUND THEN RETURN FALSE; END IF;

  INSERT INTO sandbox_execution_dispatch_events
    (execution_id, tenant_id, from_state, to_state, metadata)
  VALUES (p_execution_id, p_tenant_id, v_previous_state, p_next_state,
          COALESCE(p_metadata,'{}'::jsonb));
  RETURN TRUE;
END;
$$;
REVOKE ALL ON FUNCTION public.transition_sandbox_dispatch(uuid, uuid, text[], text, jsonb) FROM PUBLIC;
