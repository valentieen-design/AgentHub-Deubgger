resource "terraform_data" "paid_resource_gate" {
  input = "Hetzner provisioning is disabled unless explicitly approved."

  lifecycle {
    precondition {
      condition     = var.enable_paid_resources
      error_message = "Paid Hetzner resources are disabled. Set enable_paid_resources=true only after reviewing and approving the exact live quote and Terraform plan."
    }
  }
}

resource "hcloud_ssh_key" "operator" {
  name       = "${var.name}-operator"
  public_key = var.ssh_public_key
  depends_on = [terraform_data.paid_resource_gate]
}

resource "hcloud_network" "runner" {
  name       = "${var.name}-private"
  ip_range   = "10.88.0.0/16"
  depends_on = [terraform_data.paid_resource_gate]
}

resource "hcloud_network_subnet" "runner" {
  network_id   = hcloud_network.runner.id
  type         = "cloud"
  network_zone = "eu-central"
  ip_range     = "10.88.1.0/24"
}

resource "hcloud_firewall" "runner" {
  name = "${var.name}-ingress"

  rule {
    direction  = "in"
    protocol   = "tcp"
    port       = "22"
    source_ips = var.admin_ssh_cidrs
  }

  rule {
    direction  = "in"
    protocol   = "tcp"
    port       = "8443"
    source_ips = var.worker_vpn_cidrs
  }

  rule {
    direction       = "out"
    protocol        = "udp"
    port            = "53"
    destination_ips = ["0.0.0.0/0", "::/0"]
  }

  rule {
    direction       = "out"
    protocol        = "tcp"
    port            = "53"
    destination_ips = ["0.0.0.0/0", "::/0"]
  }

  rule {
    direction       = "out"
    protocol        = "tcp"
    port            = "443"
    destination_ips = ["0.0.0.0/0", "::/0"]
  }

  depends_on = [terraform_data.paid_resource_gate]
}

resource "hcloud_server" "runner" {
  name        = var.name
  server_type = var.server_type
  image       = "ubuntu-24.04"
  location    = var.location
  ssh_keys    = [hcloud_ssh_key.operator.id]
  labels = {
    application       = "agenthub"
    role              = "untrusted-execution-runner"
    "agenthub-runner" = "true"
    environment       = "production-candidate"
  }

  delete_protection  = true
  rebuild_protection = true
  firewall_ids       = [hcloud_firewall.runner.id]

  public_net {
    ipv4_enabled = true
    ipv6_enabled = false
  }

  user_data = <<-CLOUD_CONFIG
    #cloud-config
    timezone: UTC
    bootcmd:
      - sed -i 's|http://|https://|g' /etc/apt/sources.list.d/ubuntu.sources
    package_update: true
    package_upgrade: true
    packages:
      - apparmor
      - apparmor-utils
      - auditd
      - ca-certificates
      - curl
      - gnupg
      - unattended-upgrades
    ssh_pwauth: false
    disable_root: true
    runcmd:
      - [systemctl, enable, --now, apparmor]
      - [systemctl, enable, --now, auditd]
      - [systemctl, enable, --now, unattended-upgrades]
  CLOUD_CONFIG

  network {
    subnet_id = hcloud_network_subnet.runner.id
    ip        = "10.88.1.10"
    alias_ips = []
  }

  depends_on = [hcloud_network_subnet.runner, terraform_data.paid_resource_gate]
}
