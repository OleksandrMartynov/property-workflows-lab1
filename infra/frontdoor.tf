# Azure Front Door Standard (CDN): статика з Blob і HTTPS-вхід до VM з кешуванням на краю мережі Microsoft.
# Вимкнено за замовчуванням (enable_front_door = false): на Azure for Students / Free trial створення Front Door
# заборонене політикою підписки. На pay-as-you-go — enable_front_door = true; базова плата ≈ $35/міс.

resource "azurerm_cdn_frontdoor_profile" "main" {
  count               = var.enable_front_door ? 1 : 0
  name                = "afd-${local.name}"
  resource_group_name = azurerm_resource_group.main.name
  sku_name            = "Standard_AzureFrontDoor"
  tags                = local.tags
}

resource "azurerm_cdn_frontdoor_endpoint" "main" {
  count                    = var.enable_front_door ? 1 : 0
  name                     = "pw-${local.name}"
  cdn_frontdoor_profile_id = azurerm_cdn_frontdoor_profile.main[0].id
}

resource "azurerm_cdn_frontdoor_origin_group" "assets" {
  count                    = var.enable_front_door ? 1 : 0
  name                     = "assets"
  cdn_frontdoor_profile_id = azurerm_cdn_frontdoor_profile.main[0].id
  load_balancing {}
}

resource "azurerm_cdn_frontdoor_origin" "assets" {
  count                          = var.enable_front_door ? 1 : 0
  name                           = "blob"
  cdn_frontdoor_origin_group_id  = azurerm_cdn_frontdoor_origin_group.assets[0].id
  enabled                        = true
  host_name                      = azurerm_storage_account.main.primary_blob_host
  origin_host_header             = azurerm_storage_account.main.primary_blob_host
  certificate_name_check_enabled = true
}

resource "azurerm_cdn_frontdoor_origin_group" "app" {
  count                    = var.enable_front_door ? 1 : 0
  name                     = "app"
  cdn_frontdoor_profile_id = azurerm_cdn_frontdoor_profile.main[0].id
  load_balancing {}
  health_probe {
    path                = "/api/health"
    protocol            = "Https"
    request_type        = "GET"
    interval_in_seconds = 60
  }
}

resource "azurerm_cdn_frontdoor_origin" "app" {
  count                          = var.enable_front_door ? 1 : 0
  name                           = "vm"
  cdn_frontdoor_origin_group_id  = azurerm_cdn_frontdoor_origin_group.app[0].id
  enabled                        = true
  host_name                      = azurerm_public_ip.vm.fqdn
  origin_host_header             = azurerm_public_ip.vm.fqdn
  certificate_name_check_enabled = true
}

resource "azurerm_cdn_frontdoor_route" "assets" {
  count                         = var.enable_front_door ? 1 : 0
  name                          = "assets"
  cdn_frontdoor_endpoint_id     = azurerm_cdn_frontdoor_endpoint.main[0].id
  cdn_frontdoor_origin_group_id = azurerm_cdn_frontdoor_origin_group.assets[0].id
  cdn_frontdoor_origin_ids      = [azurerm_cdn_frontdoor_origin.assets[0].id]
  patterns_to_match             = ["/assets/*"]
  supported_protocols           = ["Https"]
  https_redirect_enabled        = false
  forwarding_protocol           = "HttpsOnly"
  cache {
    query_string_caching_behavior = "IgnoreQueryString"
    compression_enabled           = true
    content_types_to_compress     = ["application/javascript", "text/css", "image/svg+xml"]
  }
}

resource "azurerm_cdn_frontdoor_route" "app" {
  count                         = var.enable_front_door ? 1 : 0
  name                          = "app"
  cdn_frontdoor_endpoint_id     = azurerm_cdn_frontdoor_endpoint.main[0].id
  cdn_frontdoor_origin_group_id = azurerm_cdn_frontdoor_origin_group.app[0].id
  cdn_frontdoor_origin_ids      = [azurerm_cdn_frontdoor_origin.app[0].id]
  patterns_to_match             = ["/*"]
  supported_protocols           = ["Http", "Https"]
  https_redirect_enabled        = true
  forwarding_protocol           = "HttpsOnly"
}
