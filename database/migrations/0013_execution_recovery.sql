-- Recovery telemetry and exactly-once evidence identity for sandbox executions.
ALTER TABLE sandbox_execution_dispatches
  ADD COLUMN reconciliation_attempts integer NOT NULL DEFAULT 0 CHECK (reconciliation_attempts >= 0),
  ADD COLUMN last_reconciled_at timestamptz,
  ADD COLUMN last_remote_state text CHECK (last_remote_state IS NULL OR last_remote_state IN ('not_found','running','unknown','completed')),
  ADD COLUMN reconciliation_error_code text;

CREATE INDEX sandbox_dispatch_reconciliation_due_idx
  ON sandbox_execution_dispatches(last_reconciled_at, last_transition_at)
  WHERE state IN ('dispatching','unknown');

-- One durable evidence object per execution. Replays can safely converge on it.
CREATE UNIQUE INDEX evidence_sandbox_attestation_once_idx
  ON evidence_objects(tenant_id, kind, object_uri)
  WHERE kind = 'sandbox_attestation';

CREATE OR REPLACE FUNCTION public.transition_sandbox_dispatch(
  p_execution_id uuid,
  p_tenant_id uuid,
  p_expected_states text[],
  p_next_state text,
  p_metadata jsonb DEFAULT '{}'::jsonb
) RETURNS boolean
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE v_previous_state text;
BEGIN
  IF p_next_state NOT IN ('dispatching','unknown','completed','failed')
    OR p_expected_states IS NULL OR cardinality(p_expected_states) = 0
    OR (p_next_state = 'dispatching' AND NOT (p_expected_states <@ ARRAY['prepared','dispatching','unknown']::text[]))
    OR (p_next_state = 'unknown' AND NOT (p_expected_states <@ ARRAY['dispatching','unknown']::text[]))
    OR (p_next_state = 'completed' AND (
      NOT (p_expected_states <@ ARRAY['dispatching','unknown']::text[])
      OR COALESCE(p_metadata->>'attestationDigest','') !~ '^[a-f0-9]{64}$'))
    OR (p_next_state = 'failed' AND NOT (p_expected_states <@ ARRAY['prepared','dispatching','unknown']::text[]))
  THEN RETURN FALSE; END IF;

  SELECT state INTO v_previous_state FROM sandbox_execution_dispatches
   WHERE execution_id=p_execution_id AND tenant_id=p_tenant_id AND state=ANY(p_expected_states)
   FOR UPDATE;
  IF NOT FOUND THEN RETURN FALSE; END IF;

  UPDATE sandbox_execution_dispatches
   SET state=p_next_state,
       dispatch_attempts=dispatch_attempts + CASE WHEN p_next_state='dispatching' THEN 1 ELSE 0 END,
       last_error_code=CASE WHEN p_next_state IN ('unknown','failed')
         THEN left(COALESCE(p_metadata->>'errorCode','REMOTE_EXECUTION_UNCERTAIN'),100)
         WHEN p_next_state='completed' THEN NULL ELSE last_error_code END,
       attestation_digest=CASE WHEN p_next_state='completed' THEN p_metadata->>'attestationDigest' ELSE attestation_digest END,
       last_transition_at=clock_timestamp(), updated_at=clock_timestamp()
   WHERE execution_id=p_execution_id AND tenant_id=p_tenant_id AND state=v_previous_state;
  IF NOT FOUND THEN RETURN FALSE; END IF;

  INSERT INTO sandbox_execution_dispatch_events(execution_id,tenant_id,from_state,to_state,metadata)
   VALUES(p_execution_id,p_tenant_id,v_previous_state,p_next_state,COALESCE(p_metadata,'{}'::jsonb));
  RETURN TRUE;
END;
$$;
REVOKE ALL ON FUNCTION public.transition_sandbox_dispatch(uuid,uuid,text[],text,jsonb) FROM PUBLIC;
