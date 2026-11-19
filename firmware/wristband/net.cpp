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

WebSocketsClient ws;
Outbox outbox(32);
SemaphoreHandle_t outboxLock;
QueueHandle_t streamQueue;
volatile bool connected = false;
volatile uint32_t streamEpoch = 0;  // bumped on connect, disconnect and failed stream send; see netStreamEpoch()
char authHeader[160];

void onWsEvent(WStype_t type, uint8_t* payload, size_t length) {
  switch (type) {
    case WStype_CONNECTED:
      connected = true;
      streamEpoch = streamEpoch + 1;
      xQueueReset(streamQueue);  // nothing queued before this connection may be sent on it
      xSemaphoreTake(outboxLock, portMAX_DELAY);
      outbox.resetSent();  // everything not acknowledged goes out again on the new connection
      xSemaphoreGive(outboxLock);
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
        Serial.printf("ws: server said %s\n", message.c_str());
      }
      break;
    }
    default:
      break;
  }
}

void netTask(void*) {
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
        WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
      }
      xQueueReset(streamQueue);  // nothing to stream to
      vTaskDelay(pdMS_TO_TICKS(200));
      continue;
    }

    if (!wsStarted) {
      snprintf(authHeader, sizeof(authHeader), "Authorization: Bearer %s", DEVICE_TOKEN);
      ws.begin(SERVER_HOST, SERVER_PORT, "/ws/device");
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
  xTaskCreatePinnedToCore(netTask, "net", 10240, nullptr, 1, nullptr, 0);
}

bool netConnected() { return connected; }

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
