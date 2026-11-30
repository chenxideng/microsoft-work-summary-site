output "deployment" {
  description = "Non-secret identifiers and SQL endpoint for explicit post-provision initialization"
  value = {
    tenant_id       = var.tenant_id
    capacity_id     = data.fabric_capacity.main.id
    capacity_sku    = data.fabric_capacity.main.sku
    workspace_id    = fabric_workspace.main.id
    workspace_name  = fabric_workspace.main.display_name
    sql_database_id = fabric_sql_database.main.id
    sql_server      = trimsuffix(fabric_sql_database.main.properties.server_fqdn, ",1433")
    sql_port        = 1433
    sql_database    = fabric_sql_database.main.properties.database_name
    lakehouse_id    = fabric_lakehouse.main.id
  }
}
