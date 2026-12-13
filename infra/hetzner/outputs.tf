output "server_id" {
  description = "Hetzner server ID."
  value       = hcloud_server.runner.id
}

output "server_ipv4" {
  description = "Public IPv4 address; SSH remains source-CIDR restricted."
  value       = hcloud_server.runner.ipv4_address
}

output "server_private_ipv4" {
  description = "Private network address for the VPN-routed TLS gateway."
  value       = "10.88.1.10"
}

output "location" {
  value = hcloud_server.runner.location
}

output "server_type" {
  value = hcloud_server.runner.server_type
}
