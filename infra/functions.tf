# Azure Functions (Flex Consumption, Node.js 22): фоновий розбір документів із черги, підписники topic, таймер.
# Масштаб — за довжиною черги (до functions_max_instances екземплярів); у простої — 0 екземплярів і $0.

resource "azurerm_service_plan" "functions" {
  name                = "asp-func-${local.name}"
  location            = azurerm_resource_group.main.location
  resource_group_name = azurerm_resource_group.main.name
  os_type             = "Linux"
  sku_name            = "FC1"
  tags                = local.tags
}

resource "azurerm_function_app_flex_consumption" "main" {
  name                = "func-${local.name}"
  location            = azurerm_resource_group.main.location
  resource_group_name = azurerm_resource_group.main.name
  service_plan_id     = azurerm_service_plan.functions.id

  # Пакет розгортання — у приватному контейнері Blob (infra/deploy.sh вивантажує zip).
  storage_container_type      = "blobContainer"
  storage_container_endpoint  = "${azurerm_storage_account.main.primary_blob_endpoint}${azurerm_storage_container.deployments.name}"
  storage_authentication_type = "StorageAccountConnectionString"
  storage_access_key          = azurerm_storage_account.main.primary_access_key

  runtime_name           = "node"
  runtime_version        = "22"
  maximum_instance_count = var.functions_max_instances
  instance_memory_in_mb  = 2048

  identity {
    type = "SystemAssigned"
  }

  site_config {
    application_insights_connection_string = azurerm_application_insights.main.connection_string
  }

  app_settings = {
    # Тригери Service Bus — через ідентичність Function App (SAS-ключі в просторі імен вимкнено).
    "ServiceBusConnection__fullyQualifiedNamespace" = local.servicebus_fqdn
    "AZURE_SERVICEBUS_NAMESPACE"                    = local.servicebus_fqdn
    "AZURE_STORAGE_BLOB_ENDPOINT"                   = local.blob_endpoint
    "DOCUMENTS_CONTAINER"                           = azurerm_storage_container.documents.name
    "AUDIT_CONTAINER"                               = azurerm_storage_container.audit.name
    "DOCUMENT_PARSE_QUEUE"                          = azurerm_servicebus_queue.document_parse.name
    "DOMAIN_EVENTS_TOPIC"                           = azurerm_servicebus_topic.domain_events.name
    # Секрети — посиланнями на Key Vault: значення бачить лише рантайм Functions (роль Key Vault Secrets User).
    "DATABASE_URL"       = "@Microsoft.KeyVault(VaultName=${azurerm_key_vault.main.name};SecretName=database-url-worker)"
    "OPENROUTER_API_KEY" = "@Microsoft.KeyVault(VaultName=${azurerm_key_vault.main.name};SecretName=openrouter-api-key)"
    "OPENROUTER_MODELS"  = var.openrouter_models
    # Пул на екземпляр: functions_max_instances × 2 з'єднань — у межах ліміту B1ms (≈50 на сервер).
    "PG_POOL_MAX" = "2"
  }

  tags = local.tags
}

# ── Права Function App ─────────────────────────────────────────────────────────────────────────────────────────
resource "azurerm_role_assignment" "func_servicebus_receive" {
  scope                = azurerm_servicebus_namespace.main.id
  role_definition_name = "Azure Service Bus Data Receiver"
  principal_id         = azurerm_function_app_flex_consumption.main.identity[0].principal_id
}

resource "azurerm_role_assignment" "func_servicebus_send" {
  scope                = azurerm_servicebus_topic.domain_events.id
  role_definition_name = "Azure Service Bus Data Sender"
  principal_id         = azurerm_function_app_flex_consumption.main.identity[0].principal_id
}

resource "azurerm_role_assignment" "func_kv_secrets" {
  scope                = azurerm_key_vault.main.id
  role_definition_name = "Key Vault Secrets User"
  principal_id         = azurerm_function_app_flex_consumption.main.identity[0].principal_id
}

# Читати й видаляти документи після розбору; дописувати аудит.
resource "azurerm_role_assignment" "func_blob_documents" {
  scope                = "${azurerm_storage_account.main.id}/blobServices/default/containers/${azurerm_storage_container.documents.name}"
  role_definition_name = "Storage Blob Data Contributor"
  principal_id         = azurerm_function_app_flex_consumption.main.identity[0].principal_id
}

resource "azurerm_role_assignment" "func_blob_audit" {
  scope                = "${azurerm_storage_account.main.id}/blobServices/default/containers/${azurerm_storage_container.audit.name}"
  role_definition_name = "Storage Blob Data Contributor"
  principal_id         = azurerm_function_app_flex_consumption.main.identity[0].principal_id
}
