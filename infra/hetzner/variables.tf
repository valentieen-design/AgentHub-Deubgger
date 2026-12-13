variable "enable_paid_resources" {
  description = "Explicit cost gate. Keep false; set true only after approving the exact provider quote and Terraform plan."
  type        = bool
  default     = false
}

variable "location" {
  description = "Hetzner Cloud location. nbg1 is the proposed initial European location."
  type        = string
  default     = "nbg1"

  validation {
    condition     = contains(["nbg1", "hel1"], var.location)
    error_message = "Choose a supported Hetzner European location."
  }
}

variable "server_type" {
  description = "Dedicated-vCPU server type. CCX23 is the initial recommendation."
  type        = string
  default     = "ccx23"

  validation {
    condition     = contains(["ccx23", "ccx33"], var.server_type)
    error_message = "Use CCX23 for the initial node or CCX33 for higher capacity."
  }
}

variable "ssh_public_key" {
  description = "Public SSH key for named operator access. Never provide a private key."
  type        = string
  sensitive   = true

  validation {
    condition     = can(regex("^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp[0-9]+) ", var.ssh_public_key))
    error_message = "Provide a valid OpenSSH public key."
  }
}

variable "admin_ssh_cidrs" {
  description = "Narrow public source CIDRs permitted to SSH to the host."
  type        = list(string)

  validation {
    condition     = length(var.admin_ssh_cidrs) > 0 && alltrue([for cidr in var.admin_ssh_cidrs : cidr != "0.0.0.0/0" && cidr != "::/0"])
    error_message = "At least one restricted administrator CIDR is required; unrestricted SSH is forbidden."
  }
}

variable "worker_vpn_cidrs" {
  description = "Source CIDRs of trusted workers routed over the private VPN; never use 0.0.0.0/0."
  type        = list(string)

  validation {
    condition     = length(var.worker_vpn_cidrs) > 0 && alltrue([for cidr in var.worker_vpn_cidrs : cidr != "0.0.0.0/0" && cidr != "::/0"])
    error_message = "At least one restricted worker VPN CIDR is required; public runner ingress is forbidden."
  }
}

variable "name" {
  description = "Stable Hetzner server name."
  type        = string
  default     = "agenthub-runner-eu-1"
}
