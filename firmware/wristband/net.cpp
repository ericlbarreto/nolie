#include "net.h"

#include <Arduino.h>
#include <WebSocketsClient.h>
#include <WiFi.h>
#include <freertos/FreeRTOS.h>
#include <freertos/queue.h>
#include <freertos/semphr.h>
#include <freertos/task.h>

#include "config.h"
#include "outbox.h"
#include "protocol.h"

namespace nolie {

namespace {

constexpr size_t kMaxItem = 4096;
constexpr int kStreamDepth = 8;      // 8 x 4 KB of audio in flight
constexpr uint32_t kWifiRetryMs = 10000;

struct StreamItem {
  uint8_t is_text;
  uint16_t length;
  uint8_t data[kMaxItem];
};

// A server command, copied into fixed buffers so it can cross the FreeRTOS queue.
struct CommandItem {
  char id[48];
  char name[16];
  char text[64];
  int seconds;
};

WebSocketsClient ws;
Outbox outbox(32);
SemaphoreHandle_t outboxLock;
QueueHandle_t streamQueue;
QueueHandle_t commandQueue;
volatile bool connected = false;
volatile bool pauseReq = false;   // netPauseSocket(true): close the socket and keep it closed
volatile bool pausedNow = false;  // the net task has closed it
volatile uint32_t resumedAt = 0;   // when the last pause ended
volatile bool justConnected = false;  // set on every (re)connect; see netTakeJustConnected()
volatile uint32_t streamEpoch = 0;  // bumped on connect, disconnect and failed stream send; see netStreamEpoch()
char authHeader[160];

void onWsEvent(WStype_t type, uint8_t* payload, size_t length) {
  switch (type) {
    case WStype_CONNECTED:
      connected = true;
      justConnected = true;
      streamEpoch = streamEpoch + 1;
      xQueueReset(streamQueue);  // nothing queued before this connection may be sent on it
      xSemaphoreTake(outboxLock, portMAX_DELAY);
      outbox.resetSent();  // everything not acknowledged goes out again on the new connection
      xSemaphoreGive(outboxLock);
#ifdef DEVICE_ACCESS_CODE
      {
        // Evaluator mode (the deployed API): the socket's FIRST message names the evaluator's access code and wristband,
        // or the server closes it (4401). Sent before anything from the outbox.
        char auth[420];
        const int n = snprintf(auth, sizeof(auth), "{\"type\":\"auth\",\"access\":\"%s\",\"device_id\":\"%s\"}", DEVICE_ACCESS_CODE, DEVICE_ID);
        if (n > 0 && n < (int)sizeof(auth)) ws.sendTXT(auth, n);
      }
#endif
      Serial.println("ws: connected");
      break;
    case WStype_DISCONNECTED:
      connected = false;
      streamEpoch = streamEpoch + 1;
      xQueueReset(streamQueue);  // drop the whole clip: no orphan binary frames for a later connection
      Serial.println("ws: disconnected");
      break;
    case WStype_TEXT: {
      std::string message((const char*)payload, length);
      std::string id;
      if (parseAckId(message, &id)) {
        xSemaphoreTake(outboxLock, portMAX_DELAY);
        outbox.ack(id);
        xSemaphoreGive(outboxLock);
      } else {
        ServerCommand command;
        if (parseCommand(message, &command)) {
          const std::string ack = jsonCommandAck(DEVICE_ID, command.id);
          if (!ack.empty()) ws.sendTXT(ack.c_str(), ack.size());  // "received", before the main loop shows it
          CommandItem item = {};
          snprintf(item.id, sizeof(item.id), "%s", command.id.c_str());
          snprintf(item.name, sizeof(item.name), "%s", command.name.c_str());
          snprintf(item.text, sizeof(item.text), "%s", command.text.c_str());
          item.seconds = command.seconds;
          xQueueSend(commandQueue, &item, 0);  // a full queue drops it: it is only a message for the screen
        } else {
          Serial.printf("ws: server said %s\n", message.c_str());
        }
      }
      break;
    }
    default:
      break;
  }
}

void netTask(void*) {
  // Why the Wi-Fi refused us (201 = network not found, 15/204 = wrong password, 2/202 = auth refused): in the log.
  WiFi.onEvent([](WiFiEvent_t, WiFiEventInfo_t info) {
    Serial.printf("wifi: refused, reason %d\n", (int)info.wifi_sta_disconnected.reason);
  }, ARDUINO_EVENT_WIFI_STA_DISCONNECTED);
  WiFi.mode(WIFI_STA);
  WiFi.setSleep(true);  // save power between packets
  uint32_t lastWifiTry = 0;
  bool wsStarted = false;

  for (;;) {
    uint32_t now = millis();

    if (WiFi.status() != WL_CONNECTED) {
      connected = false;
      if (lastWifiTry == 0 || now - lastWifiTry >= kWifiRetryMs) {
        lastWifiTry = now;
        Serial.println("wifi: connecting");
        static int scans = 0;
        if (scans++ < 2) {  // what the wristband can see (2.4 GHz only)
          const int n = WiFi.scanNetworks();
          for (int i = 0; i < n; i++) Serial.printf("wifi: sees \"%s\" ch %d rssi %d\n", WiFi.SSID(i).c_str(), WiFi.channel(i), WiFi.RSSI(i));
          WiFi.scanDelete();
        }
        WiFi.disconnect();  // a try still running blocks a new one ("sta is connecting, cannot set config")
        WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
      }
      xQueueReset(streamQueue);  // nothing to stream to
      vTaskDelay(pdMS_TO_TICKS(200));
      continue;
    }

    if (pauseReq) {
      if (wsStarted) {
        ws.disconnect();
        wsStarted = false;
        connected = false;
        Serial.println("ws: paused for an upload");
      }
      pausedNow = true;
      xQueueReset(streamQueue);
      vTaskDelay(pdMS_TO_TICKS(20));
      continue;
    }
    pausedNow = false;

    if (!wsStarted) {
      snprintf(authHeader, sizeof(authHeader), "Authorization: Bearer %s", DEVICE_TOKEN);
#if SERVER_TLS
      ws.beginSSL(SERVER_HOST, SERVER_PORT, "/ws/device");  // no fingerprint and no CA: encrypted, certificate not checked
#else
      ws.begin(SERVER_HOST, SERVER_PORT, "/ws/device");
#endif
      ws.setExtraHeaders(authHeader);
      ws.onEvent(onWsEvent);
      ws.setReconnectInterval(2000);
      ws.enableHeartbeat(15000, 3000, 2);
      wsStarted = true;
    }

    ws.loop();

    if (connected) {
      // 1. One due event: copy it, then send without holding the lock.
      std::string json;
      xSemaphoreTake(outboxLock, portMAX_DELAY);
      OutboxEntry* due = outbox.nextDue(now, ACK_RETRY_MS);
      if (due) {
        json = due->json;
        outbox.markSent(due, now);
      }
      xSemaphoreGive(outboxLock);
      if (!json.empty()) ws.sendTXT(json.c_str(), json.size());

      // 2. One piece of the audio stream.
      static StreamItem item;
      if (xQueueReceive(streamQueue, &item, 0) == pdTRUE) {
        bool ok = item.is_text ? ws.sendTXT((const char*)item.data, item.length)
                               : ws.sendBIN(item.data, item.length);
        if (!ok) {  // the clip is now broken: cut the stream so the clip task aborts it (no audio_end)
          streamEpoch = streamEpoch + 1;
          xQueueReset(streamQueue);
          Serial.println("ws: stream send failed, clip dropped");
        }
      }
    } else {
      xQueueReset(streamQueue);  // a clip cannot be sent without a connection
    }

    vTaskDelay(pdMS_TO_TICKS(1));
  }
}

bool enqueueStream(bool isText, const uint8_t* data, size_t length) {
  if (length > kMaxItem) return false;
  static StreamItem item;  // only the producer task calls this, one at a time
  item.is_text = isText ? 1 : 0;
  item.length = (uint16_t)length;
  memcpy(item.data, data, length);
  return xQueueSend(streamQueue, &item, 0) == pdTRUE;
}

}  // namespace

void netBegin(const char*) {
  outboxLock = xSemaphoreCreateMutex();
  streamQueue = xQueueCreate(kStreamDepth, sizeof(StreamItem));
  commandQueue = xQueueCreate(4, sizeof(CommandItem));
  xTaskCreatePinnedToCore(netTask, "net", 10240, nullptr, 1, nullptr, 0);
}

bool netTakeJustConnected() {
  if (!justConnected) return false;
  justConnected = false;
  return true;
}

void netPauseSocket(bool pause) {
  pauseReq = pause;
  if (!pause) {
    resumedAt = millis();
    return;
  }
  const uint32_t start = millis();
  while (!pausedNow && millis() - start < 3000) vTaskDelay(pdMS_TO_TICKS(10));
}

bool netConnected() { return connected; }
bool netLooksOnline() { return connected || pauseReq || (resumedAt && millis() - resumedAt < 10000); }

bool netPopCommand(ServerCommand* out) {
  CommandItem item;
  if (!commandQueue || xQueueReceive(commandQueue, &item, 0) != pdTRUE) return false;
  out->id = item.id;
  out->name = item.name;
  out->text = item.text;
  out->seconds = item.seconds;
  return true;
}

uint32_t netStreamEpoch() { return streamEpoch; }

int netWifiRssi() { return WiFi.status() == WL_CONNECTED ? WiFi.RSSI() : 0; }

void netEnqueueEvent(const std::string& id, const std::string& json, bool heartbeat) {
  // Builders return an empty string when they refuse a message (invalid id, overflow): never queue it.
  if (json.empty()) {
    Serial.printf("net: empty message for %s dropped\n", id.c_str());
    return;
  }
  xSemaphoreTake(outboxLock, portMAX_DELAY);
  bool stored = outbox.push(id, json, heartbeat);
  xSemaphoreGive(outboxLock);
  if (!stored) Serial.printf("net: outbox dropped something while queueing %s\n", id.c_str());
}

bool netEnqueueStreamText(const std::string& json) {
  if (json.empty()) {  // builder refused the message: nothing to send
    Serial.println("net: empty stream message dropped");
    return false;
  }
  return enqueueStream(true, (const uint8_t*)json.c_str(), json.size());
}

bool netEnqueueStreamBytes(const uint8_t* data, size_t length) { return enqueueStream(false, data, length); }

}  // namespace nolie
