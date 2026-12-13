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
