-- Permit the worker to claim explicit, approval-gated sandbox execution intents.
-- The queue remains tenant/run scoped and retains the existing single-item-per-kind uniqueness.
ALTER TABLE work_items DROP CONSTRAINT work_items_kind_check;
ALTER TABLE work_items
  ADD CONSTRAINT work_items_kind_check
  CHECK (kind IN ('diagnostic_run', 'sandbox_execute'));

ALTER TABLE work_items
  ADD CONSTRAINT sandbox_execution_payload_complete
  CHECK (
    kind <> 'sandbox_execute'
    OR (
      payload ?& ARRAY['approvalId', 'executionId', 'resourceId', 'sourceBundleUrl', 'sourceBundleSha256', 'operation']
      AND payload->>'operation' IN ('test', 'build', 'lint')
      AND payload->>'executionId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      AND payload->>'approvalId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      AND payload->>'sourceBundleSha256' IS NOT NULL
      AND payload->>'sourceBundleSha256' ~ '^[a-f0-9]{64}
    )
  );

      AND payload->>'resourceId' IS NOT NULL
      AND length(payload->>'resourceId') BETWEEN 1 AND 256
      AND payload->>'sourceBundleUrl' IS NOT NULL
      AND payload->>'sourceBundleUrl' <> ''
    )
  );
