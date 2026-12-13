resource "hcloud_ssh_key" "operator" {
  name       = "${var.name}-operator"
  public_key = var.ssh_public_key
}

resource "hcloud_network" "runner" {
  name     = "${var.name}-private"
  ip_range = "10.88.0.0/16"
}

resource "hcloud_network_subnet" "runner" {
  network_id   = hcloud_network.runner.id
  type         = "cloud"
  network_zone = "eu-central"
  ip_range     = "10.88.1.0/24"
}

resource "hcloud_firewall" "runner" {
  name = "${var.name}-ingress"

  # SSH is restricted to the operator's explicitly supplied source ranges.
  rule {
    direction  = "in"
    protocol   = "tcp"
    port       = "22"
    source_ips = var.admin_ssh_cidrs
  }

  # The TLS gateway is reachable only through the trusted worker VPN.
  # The runner daemon itself remains bound to loopback.
  rule {
    direction  = "in"
    protocol   = "tcp"
    port       = "8443"
    source_ips = var.worker_vpn_cidrs
  }

  # Host egress is limited to DNS and HTTPS. Guest execution has no network.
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

  depends_on = [hcloud_network_subnet.runner]
}
