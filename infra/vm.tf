# Вебзастосунок: віртуальна машина (обов'язковий компонент Лаб. 2, Lift-and-Shift) — Docker Compose з образом
# застосунку (Next.js + custom server) і Caddy (HTTPS від Let's Encrypt для домену *.cloudapp.azure.com).

resource "azurerm_virtual_network" "main" {
  name                = "vnet-${local.name}"
  location            = azurerm_resource_group.main.location
  resource_group_name = azurerm_resource_group.main.name
  address_space       = ["10.20.0.0/16"]
  tags                = local.tags
}

resource "azurerm_subnet" "vm" {
  name                 = "snet-vm"
  resource_group_name  = azurerm_resource_group.main.name
  virtual_network_name = azurerm_virtual_network.main.name
  address_prefixes     = ["10.20.1.0/24"]
}

resource "azurerm_network_security_group" "vm" {
  name                = "nsg-vm-${local.name}"
  location            = azurerm_resource_group.main.location
  resource_group_name = azurerm_resource_group.main.name
  tags                = local.tags

  security_rule {
    name                       = "allow-http"
    priority                   = 100
    direction                  = "Inbound"
    access                     = "Allow"
    protocol                   = "Tcp"
    source_port_range          = "*"
    destination_port_ranges    = ["80", "443"]
    source_address_prefix      = "Internet"
    destination_address_prefix = "*"
  }

  # SSH — лише з адреси адміністратора, якщо її задано; інакше керування тільки через az vm run-command.
  dynamic "security_rule" {
    for_each = var.admin_ip_cidr == "" ? [] : [var.admin_ip_cidr]
    content {
      name                       = "allow-ssh-admin"
      priority                   = 110
      direction                  = "Inbound"
      access                     = "Allow"
      protocol                   = "Tcp"
      source_port_range          = "*"
      destination_port_range     = "22"
      source_address_prefix      = security_rule.value
      destination_address_prefix = "*"
    }
  }
}

resource "azurerm_subnet_network_security_group_association" "vm" {
  subnet_id                 = azurerm_subnet.vm.id
  network_security_group_id = azurerm_network_security_group.vm.id
}

resource "azurerm_public_ip" "vm" {
  name                = "pip-vm-${local.name}"
  location            = azurerm_resource_group.main.location
  resource_group_name = azurerm_resource_group.main.name
  allocation_method   = "Static"
  sku                 = "Standard"
  # https://<name>.<регіон>.cloudapp.azure.com — домен для сертифіката Let's Encrypt (Caddy).
  domain_name_label = local.name
  tags              = local.tags
}

resource "azurerm_network_interface" "vm" {
  name                = "nic-vm-${local.name}"
  location            = azurerm_resource_group.main.location
  resource_group_name = azurerm_resource_group.main.name
  ip_configuration {
    name                          = "primary"
    subnet_id                     = azurerm_subnet.vm.id
    private_ip_address_allocation = "Dynamic"
    public_ip_address_id          = azurerm_public_ip.vm.id
  }
  tags = local.tags
}

resource "tls_private_key" "vm" {
  algorithm = "ED25519"
}

locals {
  app_domain      = azurerm_public_ip.vm.fqdn
  blob_endpoint   = trimsuffix(azurerm_storage_account.main.primary_blob_endpoint, "/")
  asset_prefix    = var.enable_front_door ? "https://${azurerm_cdn_frontdoor_endpoint.main[0].host_name}/assets" : "${local.blob_endpoint}/assets"
  servicebus_fqdn = "${azurerm_servicebus_namespace.main.name}.servicebus.windows.net"
}

resource "azurerm_linux_virtual_machine" "app" {
  name                  = "vm-${local.name}"
  location              = azurerm_resource_group.main.location
  resource_group_name   = azurerm_resource_group.main.name
  size                  = var.vm_size
  admin_username        = "azureuser"
  network_interface_ids = [azurerm_network_interface.vm.id]
  # Паролів немає: вхід — лише SSH-ключем (і лише з admin_ip_cidr) або az vm run-command.
  disable_password_authentication = true
  admin_ssh_key {
    username   = "azureuser"
    public_key = tls_private_key.vm.public_key_openssh
  }
  os_disk {
    caching              = "ReadWrite"
    storage_account_type = "Standard_LRS"
    disk_size_gb         = 30
  }
  source_image_reference {
    publisher = "Canonical"
    offer     = "ubuntu-24_04-lts"
    sku       = "server"
    version   = "latest"
  }
  # Ідентичність VM: тягне образ з ACR, читає секрети з Key Vault, пише в Blob і Service Bus — без жодного ключа.
  identity {
    type = "SystemAssigned"
  }
  boot_diagnostics {}
  # Секретів тут немає: їх читає з Key Vault /opt/pw/deploy.sh під час кожного розгортання.
  custom_data = base64encode(templatefile("${path.module}/cloud-init.yaml.tftpl", {
    key_vault     = azurerm_key_vault.main.name
    acr_name      = azurerm_container_registry.main.name
    acr_server    = azurerm_container_registry.main.login_server
    domain        = local.app_domain
    blob_endpoint = local.blob_endpoint
    servicebus    = local.servicebus_fqdn
  }))
  tags = local.tags
}

# ── Права VM (принцип найменших прав: лише потрібні ролі й на конкретні ресурси) ──────────────────────────────────
resource "azurerm_role_assignment" "vm_acr_pull" {
  scope                = azurerm_container_registry.main.id
  role_definition_name = "AcrPull"
  principal_id         = azurerm_linux_virtual_machine.app.identity[0].principal_id
}

resource "azurerm_role_assignment" "vm_kv_secrets" {
  scope                = azurerm_key_vault.main.id
  role_definition_name = "Key Vault Secrets User"
  principal_id         = azurerm_linux_virtual_machine.app.identity[0].principal_id
}

# Документи на розбір (documents) і статика (assets).
resource "azurerm_role_assignment" "vm_blob_documents" {
  scope                = "${azurerm_storage_account.main.id}/blobServices/default/containers/${azurerm_storage_container.documents.name}"
  role_definition_name = "Storage Blob Data Contributor"
  principal_id         = azurerm_linux_virtual_machine.app.identity[0].principal_id
}

resource "azurerm_role_assignment" "vm_blob_assets" {
  scope                = "${azurerm_storage_account.main.id}/blobServices/default/containers/${azurerm_storage_container.assets.name}"
  role_definition_name = "Storage Blob Data Contributor"
  principal_id         = azurerm_linux_virtual_machine.app.identity[0].principal_id
}

resource "azurerm_role_assignment" "vm_servicebus_send" {
  scope                = azurerm_servicebus_namespace.main.id
  role_definition_name = "Azure Service Bus Data Sender"
  principal_id         = azurerm_linux_virtual_machine.app.identity[0].principal_id
}
