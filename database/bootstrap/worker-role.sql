-- Run once as the Render Postgres owner/admin against the agenthub database.
-- This role is intentionally separate from the API and migration identities.
-- It bypasses tenant RLS only because the worker consumes cross-tenant queue rows.
-- Its SQL privileges are limited to the worker's documented table operations.
CREATE ROLE agenthub_worker LOGIN BYPASSRLS CONNECTION LIMIT 5;

-- Set the password interactively in psql. Do not put it in this file or shell history.
\password agenthub_worker

GRANT CONNECT ON DATABASE agenthub TO agenthub_worker;
GRANT USAGE ON SCHEMA public TO agenthub_worker;

-- Queue claiming, lease renewal, retries and completion.
GRANT SELECT, UPDATE ON TABLE work_items TO agenthub_worker;

-- Durable sandbox dispatch ledger and append-only transition history.
GRANT SELECT, UPDATE ON TABLE sandbox_execution_dispatches TO agenthub_worker;
GRANT INSERT ON TABLE sandbox_execution_dispatch_events TO agenthub_worker;
GRANT USAGE, SELECT ON SEQUENCE sandbox_execution_dispatch_events_id_seq TO agenthub_worker;
GRANT EXECUTE ON FUNCTION public.transition_sandbox_dispatch(uuid, uuid, text[], text, jsonb)
  TO agenthub_worker;

-- Approved repository patch proposal ledger. The worker can update only the
-- execution state and append transition events; it cannot mutate immutable intent.
GRANT SELECT, UPDATE ON TABLE repository_patch_executions TO agenthub_worker;
GRANT INSERT ON TABLE repository_patch_execution_events TO agenthub_worker;
GRANT USAGE, SELECT ON SEQUENCE repository_patch_execution_events_id_seq TO agenthub_worker;
GRANT EXECUTE ON FUNCTION public.transition_repository_patch_execution(uuid, uuid, text[], text, jsonb)
  TO agenthub_worker;

-- Read run state and repository linkage; update run lifecycle status.
GRANT SELECT, UPDATE ON TABLE diagnostic_runs TO agenthub_worker;
GRANT SELECT ON TABLE repository_connections TO agenthub_worker;

-- Append-only lifecycle and evidence records.
GRANT INSERT ON TABLE diagnostic_run_events TO agenthub_worker;
GRANT SELECT (id) ON TABLE diagnostic_run_events TO agenthub_worker;
GRANT INSERT ON TABLE evidence_objects TO agenthub_worker;

-- The worker may consume an approved execution grant only through this narrowly scoped function.
-- It receives no direct SELECT/UPDATE privileges on governance_approvals.
GRANT EXECUTE ON FUNCTION public.consume_governance_approval(uuid, uuid, text, text, uuid, text, text)
  TO agenthub_worker;

-- Explicitly do not grant access to users, memberships, audit_events,
-- governance_approvals, or repository secrets outside the existing linkage.

-- Worker claims are delegated to the row-locking fair-scheduler function.
GRANT EXECUTE ON FUNCTION public.claim_fair_work_item(text, integer) TO agenthub_worker;
GRANT SELECT ON TABLE tenant_plan_assignments, plan_catalog TO agenthub_worker;
