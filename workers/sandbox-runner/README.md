# AgentHub remote sandbox runner contract

## Status

This directory defines the contract for an independently hosted runner. The repository contains the worker-side client and attestation verifier; it does **not** contain a production sandbox daemon or a configured runner endpoint. Dispatch is fail-closed when configuration is absent. Do not replace this boundary with `child_process`, shell execution, Docker socket access from the worker, or an in-process fallback.

## API

The worker sends `POST /v1/executions` over HTTPS with:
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

The runner must reject duplicate execution IDs with a different request digest. Repeated identical requests must return the original execution result and attestation. It must verify the downloaded bundle digest before extraction or execution.

The artifact download is performed by a trusted runner control-plane component using a strict host allowlist. The untrusted execution namespace must have no network egress, including DNS. Do not expose artifact credentials to the job container.

## Mandatory isolation profile

The runner must enforce all of the following before it reports success:
- dedicated disposable microVM or an equivalently hardened isolation boundary; do not treat a plain shared-host process as an acceptable sandbox;
- immutable, digest-pinned runtime image and read-only root filesystem;
- no host mounts, host PID/IPC/network namespaces, host devices, Docker/container runtime socket or host credentials;
- unprivileged UID/GID, no-new-privileges, all Linux capabilities dropped, seccomp and mandatory-access-control profile;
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
- `executionId`, `tenantId`, `sourceRevision`, `sourceBundleSha256`, `imageDigest`, `operation`;
- `startedAt`, `finishedAt`, `exitCode`, `stdoutSha256`, `stderrSha256`;
- `sandboxProfile = agenthub-untrusted-v1`;
- `networkEgress = false`, `readOnlyRootFilesystem = true`, `hostMounts = false`, `privileged = false`, `allCapabilitiesDropped = true`.

The worker verifies the HMAC in constant time, binds the attestation to the exact tenant, execution, source, image and operation, checks the isolation assertions, timestamps, exit code and output digests, and rejects malformed or oversized responses. HMAC provides shared-key integrity/authentication; it is not a public-key signature or non-repudiation.

## Approval and dispatch

The only worker-side dispatch entrypoint is `executeApprovedSandbox` in `services/worker/src/sandbox-executor.ts`. It:
1. validates immutable source, image, operation, endpoint, artifact host and resource limits;
2. calculates a canonical execution digest binding tenant, approval, resource, execution UUID, source bundle, revision, image, operation and limits;
3. atomically consumes a matching `sandbox_execute` approval using `consume_governance_approval`;
4. dispatches only after successful consumption;
5. verifies the signed attestation before returning it.

Approval consumption happens before the remote network call. If dispatch fails, the grant remains consumed. Do not retry with a new execution ID or silently recycle the grant; reconcile the original idempotency key with the runner, or obtain a new human approval. This is deliberately fail-closed, but a durable transactional outbox is still required before production-grade recovery.

## Configuration and acceptance

The worker adapter requires:
- `AGENTHUB_SANDBOX_URL` — HTTPS runner base URL;
- `AGENTHUB_SANDBOX_TOKEN` — bearer credential;
- `AGENTHUB_SANDBOX_ATTESTATION_KEY` — shared HMAC key;
- `AGENTHUB_SANDBOX_IMAGE_DIGEST` — immutable approved image digest;
- `AGENTHUB_SANDBOX_ARTIFACT_HOSTS` — comma-separated exact host allowlist.

These values are intentionally not read from user-controlled job payloads. They must be loaded from the worker's secret/configuration provider by the eventual execution service.

Before enabling the endpoint, prove from the runner itself: isolation profile enforcement, egress denial, resource exhaustion handling, process-tree termination, idempotency under duplicate requests, cleanup after crashes, digest mismatch rejection, attestation key rotation, host escape resistance, and cross-tenant request isolation. A worker-side attestation check cannot prove that the runner told the truth; production acceptance requires independent runner security review and live adversarial tests.
