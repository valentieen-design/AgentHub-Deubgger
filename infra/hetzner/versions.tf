terraform {
  required_version = ">= 1.8.0, < 2.0.0"

  required_providers {
    hcloud = {
      source  = "hetznercloud/hcloud"
      version = "~> 1.67.0"
    }
  }
}

provider "hcloud" {
  # Supply HCLOUD_TOKEN through the environment or a secret manager.
  # Never put provider credentials in Terraform variables or state files.
}
