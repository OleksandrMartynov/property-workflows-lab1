# Лаб. 2: інфраструктура Property Workflows в Azure як код (Terraform).
# Стан — локальний (infra/terraform.tfstate, у .gitignore): лабораторна, один розробник. Для команди — бекенд azurerm
# (стан у Blob Storage з блокуванням), див. звіт «майбутні оптимізації».
terraform {
  required_version = ">= 1.9"
  required_providers {
    azurerm = {
      source  = "hashicorp/azurerm"
      version = "~> 4.81"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.9"
    }
    time = {
      source  = "hashicorp/time"
      version = "~> 0.14"
    }
    tls = {
      source  = "hashicorp/tls"
      version = "~> 4.4"
    }
  }
}

provider "azurerm" {
  subscription_id = var.subscription_id
  features {
    key_vault {
      # Лаба: після terraform destroy сховище секретів видаляється остаточно, щоб ім'я можна було взяти знову.
      purge_soft_delete_on_destroy = true
    }
    resource_group {
      prevent_deletion_if_contains_resources = false
    }
  }
}
