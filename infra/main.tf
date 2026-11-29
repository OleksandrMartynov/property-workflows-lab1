# Спільне: група ресурсів, імена, моніторинг (Log Analytics + Application Insights), бюджет.

data "azurerm_client_config" "current" {}

resource "random_string" "suffix" {
  length  = 5
  upper   = false
  special = false
}

locals {
  # Глобально унікальні імена (Storage, Key Vault, ACR, Service Bus, PostgreSQL, Function App, DNS VM).
  suffix = random_string.suffix.result
  name   = "${var.name_prefix}${local.suffix}"
  tags = {
    project = "property-workflows"
    lab     = "2"
    managed = "terraform"
  }
}

resource "azurerm_resource_group" "main" {
  name     = "rg-${var.name_prefix}"
  location = var.location
  tags     = local.tags
}

# ── Моніторинг: журнали й телеметрія VM-застосунку, Functions і Service Bus в одному місці ─────────────────────────
resource "azurerm_log_analytics_workspace" "main" {
  name                = "log-${local.name}"
  location            = azurerm_resource_group.main.location
  resource_group_name = azurerm_resource_group.main.name
  sku                 = "PerGB2018"
  retention_in_days   = 30
  # Запобіжник вартості: 5 ГБ/міс безкоштовно; понад 1 ГБ на день — зупинка збору до наступної доби.
  daily_quota_gb = 1
  tags           = local.tags
}

resource "azurerm_application_insights" "main" {
  name                = "appi-${local.name}"
  location            = azurerm_resource_group.main.location
  resource_group_name = azurerm_resource_group.main.name
  workspace_id        = azurerm_log_analytics_workspace.main.id
  application_type    = "Node.JS"
  tags                = local.tags
}

# Діагностика Service Bus (активні повідомлення, dead-letter, помилки) — у той самий Log Analytics.
resource "azurerm_monitor_diagnostic_setting" "servicebus" {
  name                       = "to-log-analytics"
  target_resource_id         = azurerm_servicebus_namespace.main.id
  log_analytics_workspace_id = azurerm_log_analytics_workspace.main.id
  enabled_log {
    category_group = "allLogs"
  }
  enabled_metric {
    category = "AllMetrics"
  }
}

# ── Вартість (Cost Awareness): бюджет групи ресурсів зі сповіщеннями ─────────────────────────────────────────────
resource "azurerm_consumption_budget_resource_group" "main" {
  count             = length(var.budget_emails) > 0 ? 1 : 0
  name              = "budget-${local.name}"
  resource_group_id = azurerm_resource_group.main.id
  amount            = var.budget_amount
  time_grain        = "Monthly"
  time_period {
    start_date = formatdate("YYYY-MM-01'T'00:00:00Z", timestamp())
  }
  dynamic "notification" {
    for_each = [50, 80, 100]
    content {
      enabled        = true
      threshold      = notification.value
      operator       = "GreaterThanOrEqualTo"
      threshold_type = "Actual"
      contact_emails = var.budget_emails
    }
  }
  lifecycle {
    ignore_changes = [time_period]
  }
}
