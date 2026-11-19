#include "clip.h"

#include <M5Unified.h>
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>

#include "config.h"
#include "net.h"
#include "protocol.h"

namespace nolie {

namespace {

constexpr size_t kChunkSamples = 1600;  // 100 ms at 16 kHz: 3200 bytes, fits one stream item
constexpr int kBuffers = 3;             // M5.Mic keeps two in flight; the third is being sent

int16_t buffers[kBuffers][kChunkSamples];
size_t sizes[kBuffers];

char bootId[16];
uint32_t clipCounter = 0;
std::string pendingRef;
volatile bool recording = false;
TaskHandle_t clipTaskHandle = nullptr;

void record(const std::string& incidentRef) {
  const std::string clipId = std::string("clp_") + bootId + "_" + std::to_string(++clipCounter);
  const size_t total = (size_t)CLIP_SAMPLE_RATE * CLIP_SECONDS;
  uint32_t bytesSent = 0;
  uint32_t dropped = 0;

  const std::string startJson =
      jsonAudioStart(DEVICE_ID, clipId, incidentRef, CLIP_SAMPLE_RATE, CLIP_SECONDS * 1000);
  // Empty = the builder refused the message (invalid id, overflow): without audio_start the server
  // would not accept the audio, so do not record or stream.
  if (startJson.empty() || !netEnqueueStreamText(startJson)) {
    Serial.printf("clip %s: audio_start not sent, clip cancelled\n", clipId.c_str());
    return;
  }

  size_t remaining = total;
  int next = 0;       // buffer to fill next
  int head = 0;       // oldest buffer in flight
  int inFlight = 0;

  while (remaining > 0 || inFlight > 0) {
    if (remaining > 0 && inFlight < 2) {
      size_t n = remaining < kChunkSamples ? remaining : kChunkSamples;
      if (M5.Mic.record(buffers[next], n, CLIP_SAMPLE_RATE)) {
        sizes[next] = n;
        next = (next + 1) % kBuffers;
        inFlight++;
        remaining -= n;
      }
    }
    // Buffers that the microphone has finished: send them in order.
    while (inFlight > (int)M5.Mic.isRecording()) {
      size_t bytes = sizes[head] * sizeof(int16_t);
      if (netEnqueueStreamBytes((const uint8_t*)buffers[head], bytes)) bytesSent += bytes;
      else dropped++;
      head = (head + 1) % kBuffers;
      inFlight--;
    }
    vTaskDelay(pdMS_TO_TICKS(1));
  }

  if (!netEnqueueStreamText(jsonAudioEnd(clipId, bytesSent))) {  // empty or queue full: logged, nothing else to do
    Serial.printf("clip %s: audio_end not sent\n", clipId.c_str());
  }
  Serial.printf("clip %s: %u bytes sent, %u chunks dropped\n", clipId.c_str(), (unsigned)bytesSent, (unsigned)dropped);
}

void clipTask(void*) {
  for (;;) {
    ulTaskNotifyTake(pdTRUE, portMAX_DELAY);
    std::string ref = pendingRef;
    recording = true;
    record(ref);
    recording = false;
  }
}

}  // namespace

void clipBegin(const char* boot) {
  snprintf(bootId, sizeof(bootId), "%s", boot);
  xTaskCreatePinnedToCore(clipTask, "clip", 6144, nullptr, 2, &clipTaskHandle, 0);
}

void clipStart(const std::string& incidentRef) {
  if (recording) return;
  if (!netConnected()) {
    Serial.println("clip: no connection, not recording");
    return;
  }
  pendingRef = incidentRef;
  recording = true;  // set now so the alarm sees it at once
  xTaskNotifyGive(clipTaskHandle);
}

bool clipRecording() { return recording; }

}  // namespace nolie
