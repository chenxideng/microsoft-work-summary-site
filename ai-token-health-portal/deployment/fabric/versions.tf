terraform {
  required_version = ">= 1.11, < 2.0"

  required_providers {
    fabric = {
      source  = "microsoft/fabric"
      version = "1.15.1"
    }
  }
}

provider "fabric" {
  tenant_id = var.tenant_id
  use_cli   = true
}
