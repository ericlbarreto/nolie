// Copy this file to secrets.h (git-ignored) and fill it in. Never commit secrets.h.
#pragma once
#define WIFI_SSID "your-wifi-name"          // must be a 2.4 GHz network
#define WIFI_PASSWORD "your-wifi-password"
// Local API on a Mac in the same Wi-Fi:
#define SERVER_HOST "192.168.0.10"
#define SERVER_PORT 4000
// Deployed API instead (only the host name, no https:// and no slash), and build with SERVER_TLS 1:
// #define SERVER_HOST "your-api.up.railway.app"
// #define SERVER_PORT 443
// #define SERVER_TLS 1
// If the API has DEMO_TOKEN set, the phrases need it too:
// #define LISTEN_API_TOKEN "the-demo-token"
#define DEVICE_ID "wristband-001"
#define DEVICE_TOKEN "wristband-001-demo-token"
