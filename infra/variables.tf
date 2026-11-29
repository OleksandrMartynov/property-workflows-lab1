variable "subscription_id" {
  description = "ID підписки Azure (az account show --query id -o tsv)."
  type        = string
}

variable "location" {
  description = "Регіон Azure. На Azure for Students — лише з політики «Allowed locations» підписки."
  type        = string
}

variable "name_prefix" {
  description = "Префікс імен ресурсів (латиниця й цифри)."
  type        = string
  default     = "pwlab2"
  validation {
    condition     = can(regex("^[a-z][a-z0-9]{2,11}$", var.name_prefix))
    error_message = "3–12 символів: малі латинські літери й цифри, першою — літера."
  }
}

variable "vm_size" {
  description = "Розмір VM вебзастосунку. B1s (1 vCPU, 1 ГБ) — безкоштовні 750 год/міс; B2s — запас під навантаження."
  type        = string
  default     = "Standard_B1s"
}

variable "postgres_sku" {
  description = "SKU PostgreSQL Flexible Server. B_Standard_B1ms — безкоштовні 750 год/міс на 12 місяців."
  type        = string
  default     = "B_Standard_B1ms"
}

variable "image_tag" {
  description = "Тег образу застосунку в ACR, який розгортає infra/deploy.sh (зазвичай — короткий SHA коміту)."
  type        = string
  default     = "latest"
}

variable "openrouter_models" {
  description = "Моделі OpenRouter для розбору документа (через кому, у порядку пріоритету). Порожньо — типовий список у коді."
  type        = string
  default     = ""
}

variable "admin_ip_cidr" {
  description = "Ваша IP-адреса (x.x.x.x/32) для SSH до VM і прямого доступу до PostgreSQL. Порожньо — SSH закритий, керування через az vm run-command."
  type        = string
  default     = ""
}

variable "functions_max_instances" {
  description = "Максимум екземплярів Azure Functions (Flex Consumption). Обмежує й кількість з'єднань до PostgreSQL: інстанси × PG_POOL_MAX."
  type        = number
  default     = 10
}

variable "enable_front_door" {
  description = "Azure Front Door (CDN) перед VM і статикою. На Azure for Students / Free trial заборонено — лише для pay-as-you-go."
  type        = bool
  default     = false
}

variable "budget_amount" {
  description = "Місячний бюджет групи ресурсів, USD (сповіщення на 50/80/100%)."
  type        = number
  default     = 30
}

variable "budget_emails" {
  description = "Адреси для сповіщень бюджету. Порожньо — бюджет не створюється."
  type        = list(string)
  default     = []
}
