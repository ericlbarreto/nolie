#include "clip.h"

#include <M5Unified.h>

#include <atomic>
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
// atomic: clipStart() (sketch task) and the clip task both touch it; compare_exchange closes the race
// between two near-simultaneous clipStart() calls.
std::atomic<bool> recording{false};
TaskHandle_t clipTaskHandle = nullptr;

constexpr uint32_t kDeadlineSlackMs = 5000;  // the loop gives up after CLIP_SECONDS + this

// Records and streams one clip. Returns normally on every path (success or abort): the caller
// (clipTask) is the single place that clears `recording`. The speaker is ended before the mic
// starts and restored on every path (M5Unified: they share the I2S peripheral).
void record(const std::string& incidentRef) {
  const std::string clipId = std::string("clp_") + bootId + "_" + std::to_string(++clipCounter);
  const size_t total = (size_t)CLIP_SAMPLE_RATE * CLIP_SECONDS;
  uint32_t bytesSent = 0;  // bytes the stream queue accepted
  uint32_t dropped = 0;

  const std::string startJson =
      jsonAudioStart(DEVICE_ID, clipId, incidentRef, CLIP_SAMPLE_RATE, CLIP_SECONDS * 1000);
  // Empty = the builder refused the message (invalid id, overflow): without audio_start the server
  // would not accept the audio, so do not record or stream.
  if (startJson.empty()) {
    Serial.printf("clip %s: audio_start refused by protocol, clip cancelled\n", clipId.c_str());
    return;
  }

  M5.Speaker.end();
  if (!M5.Mic.begin() || !M5.Mic.isEnabled()) {
    Serial.printf("clip %s: microphone did not start, clip cancelled\n", clipId.c_str());
    M5.Mic.end();
    M5.Speaker.begin();
    return;
  }

  const uint32_t epoch = netStreamEpoch();
  bool aborted = false;
  if (!netEnqueueStreamText(startJson)) {
    Serial.printf("clip %s: audio_start not queued, clip cancelled\n", clipId.c_str());
    aborted = true;
  }

  const uint32_t deadline = millis() + CLIP_SECONDS * 1000 + kDeadlineSlackMs;
  size_t remaining = total;
  int next = 0;       // buffer to fill next
  int head = 0;       // oldest buffer in flight
  int inFlight = 0;

  while (!aborted && (remaining > 0 || inFlight > 0)) {
    if ((int32_t)(millis() - deadline) >= 0) {
      Serial.printf("clip %s: timeout, microphone not delivering, clip aborted\n", clipId.c_str());
      aborted = true;
      break;
    }
    // A disconnect (or a failed send) changes the epoch: the net task has dropped this clip's frames.
    if (!netConnected() || netStreamEpoch() != epoch) {
      Serial.printf("clip %s: connection lost, clip aborted\n", clipId.c_str());
      aborted = true;
      break;
    }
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

  M5.Mic.end();
  M5.Speaker.begin();  // restore the buzzer on every path

  if (aborted) {
    // No audio_end: the server treats a clip without audio_end as incomplete.
    Serial.printf("clip %s: aborted after %u bytes, no audio_end sent\n", clipId.c_str(), (unsigned)bytesSent);
    return;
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
    record(ref);
    recording = false;  // the only place that clears the flag: every path of record() returns here
  }
}

}  // namespace

void clipBegin(const char* boot) {
  snprintf(bootId, sizeof(bootId), "%s", boot);
  if (xTaskCreatePinnedToCore(clipTask, "clip", 6144, nullptr, 2, &clipTaskHandle, 0) != pdPASS) {
    clipTaskHandle = nullptr;  // clipStart() checks this: the clip feature is off, alarm and events still work
    Serial.println("ERRO: clip task not created, clips disabled");
  }
}

// A clip is best-effort. Not started: while another clip records (a second fall inside the 30 s
// window gets no clip of its own), or when the socket is down at impact (it is not retried on
// reconnect). The alarm and the events never depend on it.
void clipStart(const std::string& incidentRef) {
  if (!clipTaskHandle) return;
  if (!netConnected()) {
    Serial.println("clip: no connection, not recording");
    return;
  }
  bool expected = false;
  if (!recording.compare_exchange_strong(expected, true)) return;  // already recording
  pendingRef = incidentRef;
  xTaskNotifyGive(clipTaskHandle);
}

bool clipRecording() { return recording; }

}  // namespace nolie
