-- Allow safe retries of the exact same already-consumed execution intent.
-- This is idempotent replay, not a second grant: all immutable bindings must match.
CREATE OR REPLACE FUNCTION public.consume_governance_approval(
  p_tenant_id uuid,
  p_approval_id uuid,
  p_action text,
  p_resource_id text,
  p_execution_id uuid,
  p_execution_digest text,
  p_worker_id text
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_consumed_approval_id uuid;
  v_same_execution boolean;
BEGIN
  IF p_action IS NULL OR p_action NOT IN ('repository_write', 'propose_patch', 'sandbox_execute')
    OR p_resource_id IS NULL OR btrim(p_resource_id) = '' OR length(p_resource_id) NOT BETWEEN 1 AND 256
    OR p_execution_id IS NULL
    OR p_execution_digest IS NULL OR p_execution_digest !~ '^[a-f0-9]{64}$'
    OR p_worker_id IS NULL OR btrim(p_worker_id) = '' OR length(p_worker_id) NOT BETWEEN 1 AND 128 THEN
    RETURN FALSE;
  END IF;

  UPDATE public.governance_approvals
  SET consumed_at = clock_timestamp(),
      consumed_by = p_worker_id,
      execution_id = p_execution_id,
      execution_digest = p_execution_digest,
      updated_at = clock_timestamp()
  WHERE tenant_id = p_tenant_id
    AND id = p_approval_id
    AND action = p_action
    AND resource_id = p_resource_id
    AND status = 'approved'
    AND expires_at > clock_timestamp()
    AND consumed_at IS NULL
    AND decided_by IS NOT NULL
    AND decided_by <> requested_by
  RETURNING id INTO v_consumed_approval_id;

  IF v_consumed_approval_id IS NOT NULL THEN
    INSERT INTO public.audit_events
      (tenant_id, actor_id, action, resource_type, resource_id, decision, details)
    VALUES
      (p_tenant_id, NULL, 'governance.approval.consumed', 'governance_approval',
       v_consumed_approval_id, 'consumed',
       jsonb_build_object(
         'approvedAction', p_action,
         'resourceId', p_resource_id,
         'executionId', p_execution_id,
         'executionDigest', p_execution_digest,
         'workerId', p_worker_id
       ));
    RETURN TRUE;
  END IF;

  -- A retry may resume only the exact same approved execution. No second
  -- execution ID, altered payload digest, tenant, action or resource can pass.
  SELECT EXISTS (
    SELECT 1
    FROM public.governance_approvals
    WHERE tenant_id = p_tenant_id
      AND id = p_approval_id
      AND action = p_action
      AND resource_id = p_resource_id
      AND status = 'approved'
      AND consumed_at IS NOT NULL
      AND execution_id = p_execution_id
      AND execution_digest = p_execution_digest
  ) INTO v_same_execution;

  RETURN v_same_execution;
END;
$$;

REVOKE ALL ON FUNCTION public.consume_governance_approval(uuid, uuid, text, text, uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.consume_governance_approval(uuid, uuid, text, text, uuid, text, text) TO agenthub_worker;
