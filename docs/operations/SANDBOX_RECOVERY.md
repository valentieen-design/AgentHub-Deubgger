# Sandbox execution recovery

## Runtime behavior

The diagnostic worker runs a reconciliation pass every 15 seconds between queue claims. Each pass examines at most 20 sandbox dispatches in `dispatching` or `unknown` state that have not been checked in the previous 15 seconds.

Reconciliation is read-only against the runner. It calls the authenticated execution status endpoint and never submits a new execution. A missing runner record is recorded as `not_found`; it is not treated as proof that execution never happened.

## Receipt acceptance

A remote result is accepted only when the runner reports `completed` and the signed attestation passes the existing HMAC, tenant, execution, approval, resource, source revision, source bundle, image, operation, timing, digest and isolation checks.

The receipt is persisted in the same PostgreSQL transaction as the dispatch transition. A partial unique index allows one `sandbox_attestation` evidence row per tenant and execution URI. Concurrent reconcilers converge on the same row and the dispatch transition locks the ledger row. A replay with a different receipt digest is rejected.

When a verified receipt is recovered, the worker closes a queued or dead-lettered work item. It only closes an expired lease; it does not revoke a live worker lease. The queue closure, evidence insert, dispatch transition and recovery event are committed atomically.

## Operator visibility

Authenticated tenant members can read `GET /v1/operations/reconciliation`. The endpoint returns counts by dispatch state and up to 100 unresolved executions. It does not expose attestation payloads, credentials or source bundles.

The Operations panel displays unresolved execution IDs, remote state, queue state, dispatch/reconciliation attempt counts, last check time and error codes. Refresh the panel to request current database state.

## Operator response

- `running`: leave unresolved; the next pass checks again.
- `unknown`: leave unresolved until a signed completion receipt is available.
- `not_found`: inspect runner availability and its persistent state directory. Do not manually replay the execution.
- `reconciliation_error_code`: resolve the runner connection/configuration or receipt verification issue, then allow the next scheduled pass.
- A dispatch marked `completed` with a completed work item has converged. The evidence index contains the single accepted receipt.

Do not manually change dispatch state or delete runner state files to force recovery.

## Limits

The reconciler requires the existing worker process, PostgreSQL connection and configured runner endpoint/token/attestation key/image digest/artifact host allowlist. It does not provision a runner, repair a damaged runner state directory, or recover a receipt that the runner never durably stored. It deliberately does not redispatch an unknown execution.

The dedicated gVisor host remains disabled until a zero-cost host is available and the host security checks can be performed. CI validates repository code and migration behavior; it does not prove isolation on a production Linux host.
