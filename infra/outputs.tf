output "app_url" {
  description = "Адреса вебзастосунку (HTTPS через Caddy на VM, або Front Door, якщо ввімкнено)."
  value       = var.enable_front_door ? "https://${azurerm_cdn_frontdoor_endpoint.main[0].host_name}" : "https://${azurerm_public_ip.vm.fqdn}"
}

output "resource_group" {
  value = azurerm_resource_group.main.name
}

output "vm_name" {
  value = azurerm_linux_virtual_machine.app.name
}

output "vm_public_ip" {
  value = azurerm_public_ip.vm.ip_address
}

output "acr_name" {
  value = azurerm_container_registry.main.name
}

output "acr_login_server" {
  value = azurerm_container_registry.main.login_server
}

output "asset_prefix" {
  description = "ASSET_PREFIX для збірки образу (адреса статики)."
  value       = local.asset_prefix
}

output "function_app_name" {
  value = azurerm_function_app_flex_consumption.main.name
}

output "key_vault_name" {
  value = azurerm_key_vault.main.name
}

output "storage_account_name" {
  value = azurerm_storage_account.main.name
}

output "servicebus_namespace" {
  value = local.servicebus_fqdn
}

output "postgres_fqdn" {
  value = azurerm_postgresql_flexible_server.main.fqdn
}

output "app_insights_name" {
  value = azurerm_application_insights.main.name
}

output "ssh_private_key" {
  description = "SSH-ключ VM (діє лише з admin_ip_cidr): terraform output -raw ssh_private_key > ~/.ssh/pwlab2 && chmod 600 ~/.ssh/pwlab2"
  value       = tls_private_key.vm.private_key_openssh
  sensitive   = true
}
