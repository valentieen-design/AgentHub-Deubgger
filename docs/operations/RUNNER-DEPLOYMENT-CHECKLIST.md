# Dedicated sandbox runner deployment checklist

This checklist is deliberately separate from Render deployment. The runner is a privileged execution-plane service and must run on a dedicated Linux VM with gVisor; do not deploy it as a shared Render web service or alongside the API/console.

## 1. Build and provision

1. Build `workers/sandbox-runner` with the CI-pinned Go toolchain and retain the build provenance/SBOM.
2. Provision a dedicated Linux VM with cgroup v2, seccomp, kernel updates, encrypted state storage and a current supported gVisor release. Confirm `runsc --version`.
3. Provision the reviewed immutable OCI rootfs offline. Record the OCI image digest and write that exact value to `.agenthub-image-digest` at the rootfs.
4. Add fixed, reviewed executable entrypoints `/opt/agenthub/entrypoints/test`, `build` and `lint`. They must not read arbitrary command arguments or environment from the API. They may run tools baked into this image against `/workspace`.
5. Calculate `RUNNER_ROOTFS_TREE_SHA256` using `agenthub-runner hash-rootfs <rootfs-path>` after provisioning the image and marker. Set this value in the root-only environment file. Startup rejects any tree mismatch.
6. Ensure the rootfs fits the configured per-job tmpfs quota. The runner clones it for every execution; the image tree is sealed read-only by permissions and the workspace is guest-writable.
6. Install the compiled binary at `/opt/agenthub-runner/bin/agenthub-runner`, the unit at `/etc/systemd/system/agenthub-runner.service`, and create `/var/lib/agenthub-runner` root-owned mode 0700.

## 2. Secrets and network

Create `/etc/agenthub-runner/runner.env`, root-owned mode 0600, with:
- `RUNNER_BEARER_TOKEN`: at least 32 random bytes.
- `RUNNER_ATTESTATION_KEY`: independent random key of at least 32 bytes.
- `RUNNER_ARTIFACT_HOSTS`: exact artifact hostnames.
- `RUNNER_ROOTFS`: provisioned rootfs path.
- `RUNNER_IMAGE_DIGEST`: immutable image digest.
- `RUNNER_STATE_DIR=/var/lib/agenthub-runner`.
- `RUNNER_LISTEN_ADDR=127.0.0.1:8443`.

The daemon rejects non-loopback listeners. Put a TLS reverse proxy on the same host, expose only its TLS port on a private network, allow ingress only from the diagnostic worker, and use firewall/security-group rules. Do not expose the daemon or proxy publicly. Restrict artifact egress to the allowlisted HTTPS hosts; the execution guest has no network interface. Configure the worker with the proxy's HTTPS URL, bearer token, matching attestation key, image digest and exact artifact-host allowlist.

## 3. Start and verify

1. `systemctl daemon-reload && systemctl enable --now agenthub-runner`.
2. Confirm the service logs show no configuration/runtime errors and verify the TLS proxy is reachable only from the worker network.
3. Verify invalid bearer, non-allowlisted artifact host, private/reserved DNS result, redirect, digest mismatch, unknown operation, altered idempotency digest and wrong isolation profile are rejected.
4. Verify the same execution UUID and digest returns the exact stored attestation; a changed digest conflicts; an interrupted execution becomes `unknown` and is not replayed.
5. Verify the guest cannot reach DNS/Internet, host loopback, host files, host process namespace, devices beyond the explicit virtual device set, or the runner's credentials.
6. Verify cgroup CPU/memory/PID and tmpfs disk limits, wall-clock timeout, bounded output, process-tree termination and cleanup.
7. Perform cross-tenant and concurrent-request tests. The current daemon serializes execution to one job at a time.
8. Have an independent security assessor review the exact host kernel, gVisor release, rootfs, entrypoints, seccomp policy, service unit and network policy.

## 4. Enablement gate

Do not set the worker's `AGENTHUB_SANDBOX_URL` until all preceding steps pass and the runner is reachable through the private HTTPS proxy. CI compiles and unit-tests the daemon; it cannot prove VM isolation. Production execution remains disabled until live host acceptance is recorded.
