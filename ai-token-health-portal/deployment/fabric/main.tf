data "fabric_capacity" "main" {
  id = var.capacity_id

  lifecycle {
    postcondition {
      condition     = self.state == "Active"
      error_message = "The explicitly selected Fabric capacity is not active. No capacity will be purchased or resumed."
    }
  }
}

resource "fabric_workspace" "main" {
  display_name = var.workspace_name
  description  = "Dedicated AI Consumption Control Tower platform"
  capacity_id  = data.fabric_capacity.main.id
}

resource "fabric_sql_database" "main" {
  display_name = "AIControlTower"
  description  = "Control Tower alert policy, audit and evaluation storage"
  workspace_id = fabric_workspace.main.id

  lifecycle {
    postcondition {
      condition     = can(regex("^[A-Za-z0-9.-]+(,1433)?$", self.properties.server_fqdn))
      error_message = "Fabric returned an unsupported SQL endpoint. Inspect the endpoint before configuring the service."
    }
  }
}

resource "fabric_lakehouse" "main" {
  display_name = "ai_consumption_history"
  description  = "Control Tower analysis and archive data"
  workspace_id = fabric_workspace.main.id
}
