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
// Deployed API in evaluator mode (ONBOARDING_REQUIRED=1): the wristband speaks for one evaluator's Seu José.
// Use that evaluator's ids and access code (POST /api/onboarding/session with the code gives the ids):
// #define DEVICE_ID "wristband-..."          (instead of the one below)
// #define LISTEN_PERSON_ID "person_..."
// #define LISTEN_API_TOKEN "<access code>"
// #define DEVICE_ACCESS_CODE "<access code>"
#define DEVICE_ID "wristband-001"
#define DEVICE_TOKEN "wristband-001-demo-token"
