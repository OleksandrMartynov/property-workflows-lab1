# Дані й інтеграція: PostgreSQL, Blob Storage, Service Bus, Key Vault, Container Registry.

# ── PostgreSQL Flexible Server ──────────────────────────────────────────────────────────────────────────────────
resource "random_password" "pg_admin" {
  length           = 32
  special          = true
  override_special = "-_"
}

resource "random_password" "pg_app" {
  length  = 32
  special = false
}

resource "random_password" "pg_worker" {
  length  = 32
  special = false
}

resource "random_password" "session_secret" {
  length  = 48
  special = false
}

resource "azurerm_postgresql_flexible_server" "main" {
  name                          = "psql-${local.name}"
  location                      = azurerm_resource_group.main.location
  resource_group_name           = azurerm_resource_group.main.name
  version                       = "16"
  sku_name                      = var.postgres_sku
  storage_mb                    = 32768
  storage_tier                  = "P4"
  backup_retention_days         = 7
  administrator_login           = "pwadmin"
  administrator_password        = random_password.pg_admin.result
  public_network_access_enabled = true
  authentication {
    password_auth_enabled         = true
    active_directory_auth_enabled = false
  }
  tags = local.tags
  lifecycle {
    # Azure сам обирає зону доступності — не перестворювати сервер через неї.
    ignore_changes = [zone]
  }
}

resource "azurerm_postgresql_flexible_server_database" "app" {
  name      = "property_workflows"
  server_id = azurerm_postgresql_flexible_server.main.id
  charset   = "UTF8"
  collation = "en_US.utf8"
}

# Доступ до сервера: VM (її публічна IP) і сервіси Azure (Functions на Flex Consumption не мають сталої IP).
resource "azurerm_postgresql_flexible_server_firewall_rule" "vm" {
  name             = "vm"
  server_id        = azurerm_postgresql_flexible_server.main.id
  start_ip_address = azurerm_public_ip.vm.ip_address
  end_ip_address   = azurerm_public_ip.vm.ip_address
}

resource "azurerm_postgresql_flexible_server_firewall_rule" "azure_services" {
  name             = "allow-azure-services"
  server_id        = azurerm_postgresql_flexible_server.main.id
  start_ip_address = "0.0.0.0"
  end_ip_address   = "0.0.0.0"
}

resource "azurerm_postgresql_flexible_server_firewall_rule" "admin" {
  count            = var.admin_ip_cidr == "" ? 0 : 1
  name             = "admin"
  server_id        = azurerm_postgresql_flexible_server.main.id
  start_ip_address = cidrhost(var.admin_ip_cidr, 0)
  end_ip_address   = cidrhost(var.admin_ip_cidr, -1)
}

locals {
  pg_host = azurerm_postgresql_flexible_server.main.fqdn
  pg_db   = azurerm_postgresql_flexible_server_database.app.name
  # Рядки підключення — лише в Key Vault (не в app settings і не в коді). pw_app / pw_worker створює db/migrate-cli.mjs.
  database_admin_url  = "postgres://pwadmin:${random_password.pg_admin.result}@${local.pg_host}:5432/${local.pg_db}?sslmode=require"
  database_app_url    = "postgres://pw_app:${random_password.pg_app.result}@${local.pg_host}:5432/${local.pg_db}?sslmode=require"
  database_worker_url = "postgres://pw_worker:${random_password.pg_worker.result}@${local.pg_host}:5432/${local.pg_db}?sslmode=require"
}

# ── Blob Storage ────────────────────────────────────────────────────────────────────────────────────────────────
resource "azurerm_storage_account" "main" {
  name                     = "st${local.name}"
  location                 = azurerm_resource_group.main.location
  resource_group_name      = azurerm_resource_group.main.name
  account_tier             = "Standard"
  account_replication_type = "LRS"
  min_tls_version          = "TLS1_2"
  # Публічне читання дозволяємо лише контейнеру assets (статика сайту); решта контейнерів — приватні.
  allow_nested_items_to_be_public = true
  blob_properties {
    # Шрифти зі статики браузер вантажить з іншого origin — потрібен CORS.
    cors_rule {
      allowed_origins    = ["https://${azurerm_public_ip.vm.fqdn}"]
      allowed_methods    = ["GET", "HEAD"]
      allowed_headers    = ["*"]
      exposed_headers    = ["*"]
      max_age_in_seconds = 86400
    }
    delete_retention_policy {
      days = 7
    }
  }
  tags = local.tags
}

resource "azurerm_storage_container" "assets" {
  name                  = "assets"
  storage_account_id    = azurerm_storage_account.main.id
  container_access_type = "blob"
}

resource "azurerm_storage_container" "documents" {
  name                  = "documents"
  storage_account_id    = azurerm_storage_account.main.id
  container_access_type = "private"
}

resource "azurerm_storage_container" "audit" {
  name                  = "audit"
  storage_account_id    = azurerm_storage_account.main.id
  container_access_type = "private"
}

resource "azurerm_storage_container" "deployments" {
  name                  = "function-deployments"
  storage_account_id    = azurerm_storage_account.main.id
  container_access_type = "private"
}

resource "azurerm_storage_management_policy" "main" {
  storage_account_id = azurerm_storage_account.main.id
  # Текст документа — лише на час фонового розбору (Function видаляє одразу); що лишилось — через добу.
  rule {
    name    = "documents-expire"
    enabled = true
    filters {
      prefix_match = ["documents/"]
      blob_types   = ["blockBlob"]
    }
    actions {
      base_blob {
        delete_after_days_since_creation_greater_than = 1
      }
    }
  }
  # Аудит подій: append blob не підтримує рівні зберігання (cool/archive) — лише видалення через рік.
  rule {
    name    = "audit-tiering"
    enabled = true
    filters {
      prefix_match = ["audit/"]
      blob_types   = ["appendBlob"]
    }
    actions {
      base_blob {
        delete_after_days_since_modification_greater_than = 365
      }
    }
  }
}

# ── Service Bus: черга (Queue-Based Load Leveling) і topic (Publisher/Subscriber) ─────────────────────────────────
resource "azurerm_servicebus_namespace" "main" {
  name                = "sb-${local.name}"
  location            = azurerm_resource_group.main.location
  resource_group_name = azurerm_resource_group.main.name
  sku                 = "Standard" # topics/підписки — лише з Standard
  # SAS-ключі вимкнено: доступ лише через Microsoft Entra ID (Managed Identity + RBAC).
  local_auth_enabled  = false
  minimum_tls_version = "1.2"
  tags                = local.tags
}

resource "azurerm_servicebus_queue" "document_parse" {
  name                                 = "document-parse"
  namespace_id                         = azurerm_servicebus_namespace.main.id
  max_delivery_count                   = 5
  lock_duration                        = "PT2M"
  default_message_ttl                  = "P1D"
  dead_lettering_on_message_expiration = true
  # Повторна відправка того самого документа (messageId = id чернетки) відкидається протягом 10 хвилин.
  requires_duplicate_detection            = true
  duplicate_detection_history_time_window = "PT10M"
}

resource "azurerm_servicebus_topic" "domain_events" {
  name                                    = "domain-events"
  namespace_id                            = azurerm_servicebus_namespace.main.id
  default_message_ttl                     = "P7D"
  requires_duplicate_detection            = true
  duplicate_detection_history_time_window = "PT10M"
}

resource "azurerm_servicebus_subscription" "notifications" {
  name                                 = "notifications"
  topic_id                             = azurerm_servicebus_topic.domain_events.id
  max_delivery_count                   = 5
  dead_lettering_on_message_expiration = true
}

resource "azurerm_servicebus_subscription" "audit" {
  name                                 = "audit"
  topic_id                             = azurerm_servicebus_topic.domain_events.id
  max_delivery_count                   = 10
  dead_lettering_on_message_expiration = true
}

# ── Key Vault: усі секрети; доступ — RBAC (Key Vault Secrets User) для VM і Functions ──────────────────────────────
resource "azurerm_key_vault" "main" {
  name                       = "kv-${local.name}"
  location                   = azurerm_resource_group.main.location
  resource_group_name        = azurerm_resource_group.main.name
  tenant_id                  = data.azurerm_client_config.current.tenant_id
  sku_name                   = "standard"
  rbac_authorization_enabled = true
  purge_protection_enabled   = false
  soft_delete_retention_days = 7
  tags                       = local.tags
}

# Той, хто запускає Terraform, пише секрети.
resource "azurerm_role_assignment" "kv_deployer" {
  scope                = azurerm_key_vault.main.id
  role_definition_name = "Key Vault Secrets Officer"
  principal_id         = data.azurerm_client_config.current.object_id
}

# Призначення ролей RBAC поширюються до кількох хвилин — чекаємо, перш ніж писати секрети.
resource "time_sleep" "kv_rbac" {
  depends_on      = [azurerm_role_assignment.kv_deployer]
  create_duration = "60s"
}

locals {
  secrets = {
    "database-admin-url"            = local.database_admin_url
    "database-url-app"              = local.database_app_url
    "database-url-worker"           = local.database_worker_url
    "pw-app-db-password"            = random_password.pg_app.result
    "pw-worker-db-password"         = random_password.pg_worker.result
    "session-secret"                = random_password.session_secret.result
    "appinsights-connection-string" = azurerm_application_insights.main.connection_string
  }
}

resource "azurerm_key_vault_secret" "managed" {
  for_each     = local.secrets
  name         = each.key
  value        = each.value
  key_vault_id = azurerm_key_vault.main.id
  depends_on   = [time_sleep.kv_rbac]
}

# Ключ OpenRouter задає людина (az keyvault secret set …): Terraform створює заглушку й надалі значення не чіпає.
resource "azurerm_key_vault_secret" "openrouter" {
  name         = "openrouter-api-key"
  value        = "unset"
  key_vault_id = azurerm_key_vault.main.id
  depends_on   = [time_sleep.kv_rbac]
  lifecycle {
    ignore_changes = [value]
  }
}

# ── Container Registry: образ застосунку для VM ───────────────────────────────────────────────────────────────────
resource "azurerm_container_registry" "main" {
  name                = "acr${local.name}"
  location            = azurerm_resource_group.main.location
  resource_group_name = azurerm_resource_group.main.name
  sku                 = "Basic"
  admin_enabled       = false # лише Entra ID: VM тягне образ своєю Managed Identity (AcrPull)
  tags                = local.tags
}
