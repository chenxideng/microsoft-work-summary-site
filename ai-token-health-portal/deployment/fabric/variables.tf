variable "tenant_id" {
  description = "Microsoft Entra tenant of the authorized Fabric account"
  type        = string
}

variable "capacity_id" {
  description = "Explicit ID of an existing active Fabric capacity"
  type        = string
}

variable "workspace_name" {
  description = "Unique dedicated Control Tower workspace name"
  type        = string
  default     = "AI-Consumption-Control-Tower"
}
