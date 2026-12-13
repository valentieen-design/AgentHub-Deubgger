# AgentHub dedicated runner host — Hetzner Cloud

## Status: prepared, not provisioned

This directory contains an infrastructure definition for review. It has **not** been applied. No Hetzner resources, paid services, network, IP address, volume or snapshot have been created.

The owner must approve the exact Hetzner Console quote and the reviewed Terraform plan before anyone runs `terraform apply`. A connected Hetzner provisioning integration is not available in this repository workflow, and no Hetzner credentials are stored here.

## Proposed first node

- Location: Nuremberg, Germany (`nbg1`, EU-Central).
- Image: Ubuntu 24.04 LTS, x86-64.
- Type: `ccx23`, dedicated AMD vCPU; 4 vCPU, 16 GB RAM, 160 GB NVMe.
- Scale-up: `ccx33`, 8 dedicated vCPU, 32 GB RAM, 240 GB NVMe.
- One daemon instance and one active execution slot initially. The Go daemon currently serializes execution.
- IPv4 only; IPv6 disabled in the initial configuration.
- Hetzner firewall: SSH only from explicit operator CIDRs; TLS gateway port 8443 only from trusted worker VPN CIDRs; outbound DNS and HTTPS only.
- Private Hetzner network: `10.88.0.0/16`; runner address `10.88.1.10`.
- Delete and rebuild protection enabled.

CCX23 is the initial capacity recommendation, not a performance guarantee. Reassess using measured CPU, memory, disk and queue wait time before raising concurrency. Do not put the control plane, database, general worker or unrelated workloads on this host.

## Network prerequisite

The Terraform configuration does not create a VPN gateway or expose the runner to the public internet. Before applying it, establish a private route from the trusted worker environment to the Hetzner private network. Set `worker_vpn_cidrs` to the real source ranges observed on that route. Do not use a public catch-all CIDR.

The runner daemon must remain on loopback (`127.0.0.1:8443`). A separately reviewed TLS reverse proxy may bind to the private interface after VPN routing and certificate issuance are ready. The Hetzner firewall's 8443 rule alone does not create that proxy or a route.

## Terraform review workflow

1. Obtain the live price and availability quote in Hetzner Console for CCX23 at nbg1. Include VAT, IPv4, backups if selected, traffic, and any other resources. Prices and availability can change.
2. Agree the operator public SSH key, fixed administrator CIDR and worker VPN source CIDRs. Never place a private key or API token in this directory.
3. Copy `terraform.tfvars.example` to a local `terraform.tfvars` and replace every placeholder.
4. Provide `HCLOUD_TOKEN` through a secure environment/secret manager. Do not put it in a file committed to Git.
5. Run `terraform init`, `terraform fmt -check -recursive`, `terraform validate`, then `terraform plan -out=runner.plan`.
6. Inspect the complete plan and live Hetzner quote. Stop if it proposes anything beyond the single server, firewall, private network/subnet and SSH public key.
7. Obtain explicit owner approval of that exact plan and cost. Only then run `terraform apply runner.plan`.

Terraform state contains infrastructure metadata and must be stored in an encrypted, access-controlled remote backend. Do not commit state, plan files, tokens, tfvars or secrets. The initial files intentionally do not configure a backend; select and secure one before applying.

## Host bootstrap and acceptance gates

Cloud-init only performs initial OS updates, installs AppArmor/audit packages and disables SSH password/root login. It does **not** install the runner daemon, runtime image, TLS proxy, VPN, AppArmor policy or secrets.

After a host is approved and provisioned:

1. Verify Ubuntu/kernel, cgroup v2 and AppArmor.
2. Install a specifically pinned `runsc` package using `bash ../../workers/sandbox-runner/scripts/install-gvisor.sh`; record the exact package and binary version.
3. Build and publish the approved runtime rootfs offline. Pin its OCI digest and the complete rootfs tree hash. The image must contain only reviewed fixed `test`, `build` and `lint` entrypoints.
4. Write the root-owned runner environment file with mode 0600 using a secrets manager. Use separate high-entropy bearer and HMAC keys. Never paste secrets into chat or Git.
5. Author and review a dedicated AppArmor profile for the exact daemon/runsc behavior. Load it in enforce mode. The profile is deliberately not fabricated here: it must be validated against the real kernel, runsc version, mount/cgroup behavior and service capabilities on the dedicated host.
6. Configure a private VPN route and TLS reverse proxy. Keep the Go daemon bound to loopback. The public firewall must not expose the runner API.
7. Install the systemd unit, then run `bash ../../workers/sandbox-runner/scripts/runner-host-preflight.sh`. The preflight must pass before enabling dispatch.
8. Run adversarial isolation, egress/DNS denial, resource exhaustion, process cleanup, crash recovery, archive traversal, SSRF and cross-tenant tests on this exact host image/kernel/runsc/profile.
9. Obtain independent security assessment. Do not self-certify host escape resistance.

A successful Terraform apply is infrastructure provisioning only. It is not evidence that the runner is safe or ready to execute untrusted workloads.
