# AgentHub remote sandbox runner contract

## Status

This directory contains the authenticated runner contract and a Go gVisor daemon implementation. The daemon is not deployed to a dedicated host and no production runner endpoint is configured. Dispatch is fail-closed when configuration is absent. Do not replace this boundary with `child_process`, shell execution, Docker socket access from the worker, or an in-process fallback.

## API

The worker sends `GET /v1/executions/:executionId?tenantId=:tenantId` over HTTPS to reconcile an existing execution, then sends `POST /v1/executions` for a new immutable execution with:
- bearer authentication held only by the worker secret provider;
- `Idempotency-Key` equal to the immutable execution UUID;
- tenant, approval, resource, execution and worker identities;
- a pinned 40–64 character Git commit SHA;
- an HTTPS source bundle URL whose hostname is explicitly allowlisted by worker configuration;
- the expected SHA-256 of the downloaded source bundle;
- a pinned OCI image digest (`sha256:<64 lowercase hex>`);
- one enumerated operation: `test`, `build` or `lint`;
- bounded CPU, memory, PID, disk and wall-clock limits;
- the required isolation profile.

The runner must reject duplicate execution IDs with a different request digest. Repeated identical requests must return the original execution result and attestation. It must verify the downloaded bundle digest before extraction or execution. The authenticated `GET /v1/executions/:executionId?tenantId=:tenantId` endpoint returns tenant-scoped `running`, `unknown` or `completed` state; the worker checks it before retrying and reuses a completed attestation without redispatch.

The artifact download is performed by a trusted runner control-plane component using a strict host allowlist. The untrusted execution namespace must have no network egress, including DNS. The daemon invokes gVisor with the explicit `--network=none` runtime flag for every execution; do not rely only on an OCI network namespace. Do not expose artifact credentials to the job container.

## Mandatory isolation profile

The runner must enforce all of the following before it reports success:
- dedicated disposable microVM or an equivalently hardened isolation boundary; do not treat a plain shared-host process as an acceptable sandbox;
- immutable, digest-pinned runtime image copied into a per-job tmpfs root filesystem; image paths are sealed read-only and only the guest-owned workspace is writable;
- no host mounts, host PID/IPC/network namespaces, host devices, Docker/container runtime socket or host credentials;
- unprivileged UID/GID, no-new-privileges, all guest Linux capabilities dropped and a seccomp allow-list; the dedicated host must additionally enforce an AppArmor or SELinux policy for the runner service;
- no network egress from the execution namespace;
- CPU, memory, process-count, disk, file-size, output-size and wall-clock quotas;
- bounded stdout/stderr capture with secret redaction and no environment inheritance;
- kill the complete process tree on timeout/cancellation;
- destroy the execution VM/container and ephemeral writable storage after result capture;
- record runtime image digest, policy/profile version, resource limits and termination reason.

The runner must not accept arbitrary shell strings. Operations map to fixed, reviewed entrypoints in the pinned image. The repository is data, not trusted instructions to the runner control plane.

## Response and attestation

The response is JSON with `attestation` and `signature`. The signature is lowercase hex HMAC-SHA256 over canonical JSON (recursively sorted object keys, arrays preserved) of the exact attestation object. The HMAC key is provisioned out-of-band and must be distinct from the bearer token. Rotate keys through a coordinated versioned deployment; never log them.

Required attestation fields:
- `approvalId`, `resourceId`, `executionDigest`, `workerId`;
- `executionId`, `tenantId`, `sourceRevision`, `sourceBundleSha256`, `imageDigest`, `operation`;
- `startedAt`, `finishedAt`, `exitCode`, `stdoutSha256`, `stderrSha256`;
- `sandboxProfile = agenthub-untrusted-v1`;
- `networkEgress = false`, `readOnlyRootFilesystem = false`, `hostMounts = false`, `privileged = false`, `allCapabilitiesDropped = true`.

The worker verifies the HMAC in constant time, binds the attestation to the exact approval, resource, execution digest, tenant, source, image and operation, checks the isolation assertions, timestamps, exit code and output digests, and rejects malformed or oversized responses. HMAC provides shared-key integrity/authentication; it is not a public-key signature or non-repudiation.

## Approval and dispatch

The only worker-side dispatch entrypoint is `executeApprovedSandbox` in `services/worker/src/sandbox-executor.ts`. It:
1. validates immutable source, image, operation, endpoint, artifact host and resource limits;
2. calculates a canonical execution digest binding tenant, approval, resource, execution UUID, source bundle, revision, image, operation and limits;
3. atomically consumes a matching `sandbox_execute` approval using `consume_governance_approval`;
4. dispatches only after successful consumption;
5. verifies the signed attestation before returning it.

Approval consumption happens before the remote network call. Migration `0010_approval_execution_idempotency.sql` permits a retry only when the tenant, approval, action, resource, execution UUID and canonical digest exactly match the already-consumed grant. This allows the worker to retry with the same immutable execution ID while the runner deduplicates by `Idempotency-Key`; changed inputs or a new execution ID are denied. The runner must retain idempotency results long enough to cover the queue retry/recovery window. The runner exposes `GET /v1/executions/:executionId?tenantId=...` for tenant-scoped status. The worker queries this endpoint before retrying a consumed approval and accepts an already-completed signed receipt without redispatch. A durable transactional outbox and scheduled background reconciliation loop are still required before production-grade recovery.

## Configuration and acceptance

The API accepts `POST /projects/:projectId/runs/:runId/sandbox-execution` only for an authenticated tenant owner/admin/engineer, a successful diagnostic run, and an unexpired approved `sandbox_execute` grant bound to `run:<runId>:bundle:<sha256>:operation:<operation>`. It inserts one durable `sandbox_execute` queue item per run. The worker rechecks the run revision, consumes the approval immediately before dispatch, and persists the verified signed attestation as tenant-scoped evidence.

The worker adapter requires:
- `AGENTHUB_SANDBOX_URL` — HTTPS runner base URL;
- `AGENTHUB_SANDBOX_TOKEN` — bearer credential;
- `AGENTHUB_SANDBOX_ATTESTATION_KEY` — shared HMAC key;
- `AGENTHUB_SANDBOX_IMAGE_DIGEST` — immutable approved image digest;
- `AGENTHUB_SANDBOX_ARTIFACT_HOSTS` — comma-separated exact host allowlist.

These values are intentionally not read from user-controlled job payloads. They are loaded from the worker process environment, which must be populated only by its secret/configuration provider.

Before enabling the endpoint, prove from the runner itself: isolation profile enforcement, egress denial, resource exhaustion handling, process-tree termination, idempotency under duplicate requests, cleanup after crashes, digest mismatch rejection, attestation key rotation, host escape resistance, and cross-tenant request isolation. A worker-side attestation check cannot prove that the runner told the truth; production acceptance requires independent runner security review and live adversarial tests.


## Runner daemon implementation status

The daemon implementation is present under this directory. The required runtime is gVisor `runsc`; it must be installed and independently verified on a dedicated Linux host. The daemon must never fall back to host execution. The rootfs is provisioned offline, digest-pinned, and contains fixed entrypoints at `/opt/agenthub/entrypoints/{test,build,lint}`. Requests cannot choose an executable, shell command, arguments, image, environment or mounts.

Before production enablement, test network/DNS denial, namespaces, seccomp, privilege escalation, host filesystem visibility, process-tree kill, cgroup quotas, disk/output exhaustion, archive traversal and links, SSRF/redirects, concurrent idempotency, crash recovery, key rotation and cross-tenant isolation on the exact host/kernel/runsc/rootfs build. Obtain an independent security review. HMAC attestation authenticates the daemon's statement; it does not prove the kernel or hypervisor is vulnerability-free.


## Implemented daemon and service manager

`main.go` is the Go HTTP daemon. It requires root on a dedicated Linux runner VM, gVisor `runsc`, cgroup v2 and kernel seccomp. It provisions a size-limited per-job tmpfs, copies the pre-provisioned image into it, seals the image paths, stages the verified archive into a guest-owned writable workspace, and runs only the image's fixed operation entrypoint with gVisor `--network=none`. The disposable rootfs is writable at the OCI layer to support build/test tools; the image paths are read-only by permissions and only the workspace is guest-writable. Attestation accurately reports `readOnlyRootFilesystem=false`. No host bind mounts are configured.

A systemd unit is provided at `agenthub-runner.service`. Install the binary at `/opt/agenthub-runner/bin/agenthub-runner`, install the unit under `/etc/systemd/system/`, provision `/etc/agenthub-runner/runner.env` with root-only permissions, and create the state directory owned by root. The default listener is loopback; expose it only through a private TLS reverse proxy and firewall rules. The unit grants a bounded set of host capabilities because tmpfs mounts and gVisor namespace/cgroup setup require a privileged dedicated host. Do not deploy this unit on a shared application host.

CI compiles the daemon and runs Go tests with the race detector. CI cannot validate actual gVisor isolation: that requires the provisioned host and independent adversarial testing described above.
