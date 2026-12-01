#include "listen.h"

#include <HTTPClient.h>
#include <WiFiClientSecure.h>
#if ENABLE_SERIAL_SIM
#include <mbedtls/base64.h>
#endif
#include <M5Unified.h>
#include <WiFi.h>
#include <esp_heap_caps.h>
#include <freertos/FreeRTOS.h>
#include <freertos/queue.h>
#include <freertos/semphr.h>
#include <freertos/task.h>

#include <atomic>
#include <string>

#include "clip.h"
#include "config.h"
#include "listen_logic.h"
#include "net.h"

namespace nolie {

namespace {

using namespace nolie::listen;

constexpr size_t kHeader = 44;
constexpr int kMicBuffers = 4;  // M5.Mic keeps two in flight; the others are being analysed
constexpr uint32_t kPollEveryMs = 400;
constexpr uint32_t kPollMaxMs = 25000;
constexpr uint32_t kResultShownMs = 8000;
constexpr uint32_t kAbortWaitMs = 900;

// ---- memory for the phrases ---------------------------------------------------------------------------------------
// Two buffers: one is being recorded while the other is uploaded. Each holds a WAV header and a whole phrase.
struct PhraseBuf {
  uint8_t* base = nullptr;  // header + samples
  size_t capSamples = 0;
};
PhraseBuf pool[2];
int poolCount = 0;
QueueHandle_t freeQ = nullptr;  // indexes of the buffers nobody is using

struct Job {
  enum Kind : uint8_t { Phrase, Decision } kind = Phrase;
  int buf = -1;          // Phrase: which buffer
  size_t samples = 0;    // Phrase: how many samples
  char eventId[40] = ""; // Decision: the event
  bool ok = true;        // Decision: Certo or Corrigir
};
QueueHandle_t sendQ = nullptr;

// ---- state shared with the main loop ----------------------------------------------------------------------------
SemaphoreHandle_t mu = nullptr;
ListenView view;
uint32_t resultShownUntil = 0;
uint32_t decisionUntil = 0;
uint32_t sessionStart = 0;
uint32_t lastActivity = 0;
std::string lastEventIds[6];
size_t lastEventCount = 0;
std::atomic<bool> active{false};
std::atomic<bool> stopReq{false};
std::atomic<bool> onePhraseSession{true};
std::atomic<bool> abortReq{false};
std::atomic<uint8_t> level{0};
std::atomic<int> inSending{0};  // phrases queued or being uploaded
#if ENABLE_SERIAL_SIM
std::atomic<uint32_t> benchFrames{0};  // bench: frames still to record as one phrase, bypassing the detector
#endif
std::atomic<int> micOversampling{LISTEN_MIC_OVERSAMPLING}, micMagnification{LISTEN_MIC_MAGNIFICATION}, micNoiseFilter{LISTEN_MIC_NOISE_FILTER};
TaskHandle_t recTaskHandle = nullptr;

struct Lock {
  Lock() { xSemaphoreTake(mu, portMAX_DELAY); }
  ~Lock() { xSemaphoreGive(mu); }
};

void setNote(const char* text) {
  Lock l;
  snprintf(view.note, sizeof(view.note), "%s", text);
}

void setState(ListenState s) {
  Lock l;
  view.state = s;
}

/// The recorder's own changes (someone speaks, the room goes quiet) never cover a phrase that is still with the
/// server, nor an answer still on screen: otherwise the screen jumps back to "Estou ouvindo" before the answer.
void setRecorderState(ListenState s) {
  Lock l;
  const bool busy = view.state == ListenState::Sending || view.state == ListenState::Waiting || view.state == ListenState::Composing ||
                    (view.state == ListenState::Result && (int32_t)(millis() - resultShownUntil) < 0);
  if (!busy) view.state = s;
}

bool allocPool() {
  if (poolCount > 0) return true;
  const size_t big = (size_t)kSampleRate * LISTEN_MAX_PHRASE_S;
  for (int i = 0; i < 2; i++) {
    uint8_t* p = (uint8_t*)heap_caps_malloc(kHeader + big * 2, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
    if (!p) break;
    pool[i].base = p;
    pool[i].capSamples = big;
    poolCount++;
  }
  if (poolCount == 0) {  // no PSRAM (or it is full): one smaller buffer in the normal heap
    const size_t small = (size_t)kSampleRate * 4;
    uint8_t* p = (uint8_t*)heap_caps_malloc(kHeader + small * 2, MALLOC_CAP_8BIT);
    if (p) {
      pool[0].base = p;
      pool[0].capSamples = small;
      poolCount = 1;
    }
  }
  if (poolCount == 0) return false;
  freeQ = xQueueCreate(2, sizeof(int));
  for (int i = 0; i < poolCount; i++) xQueueSend(freeQ, &i, 0);
  Serial.printf("listen: %d phrase buffer(s) of %u s, free PSRAM %u KB\n", poolCount,
                (unsigned)(pool[0].capSamples / kSampleRate), (unsigned)(heap_caps_get_free_size(MALLOC_CAP_SPIRAM) / 1024));
  return true;
}

int takeBuffer() {
  int idx = -1;
  if (freeQ && xQueueReceive(freeQ, &idx, 0) == pdTRUE) return idx;
  return -1;
}
void giveBuffer(int idx) {
  if (freeQ && idx >= 0) xQueueSend(freeQ, &idx, 0);
}

// ---- the recorder: microphone -> phrases ---------------------------------------------------------------------------

int16_t frames[kMicBuffers][kFrameSamples];

void queuePhrase(int bufIdx, size_t samples) {
  Job j;
  j.kind = Job::Phrase;
  j.buf = bufIdx;
  j.samples = samples;
  inSending++;
  if (xQueueSend(sendQ, &j, 0) != pdTRUE) {
    inSending--;
    giveBuffer(bufIdx);
    Serial.println("listen: send queue full, phrase dropped");
  }
}

void session() {
  VadConfig vc;
  vc.minThreshold = (float)LISTEN_MIN_RMS;
  vc.hangFrames = (int)(LISTEN_HANG_MS / 20);
  Segmenter seg(vc, LISTEN_PREROLL_MS / 20, LISTEN_TAIL_MS / 20, (size_t)kSampleRate * LISTEN_MIN_VOICE_MS / 1000);

  int cur = takeBuffer();
  if (cur >= 0) seg.setOutput((int16_t*)(pool[cur].base + kHeader), pool[cur].capSamples);

  M5.Speaker.end();  // the speaker and the microphone share the I2S peripheral
  {
    auto mc = M5.Mic.config();
    mc.over_sampling = (uint8_t)micOversampling.load();
    mc.magnification = (uint8_t)micMagnification.load();
    mc.noise_filter_level = (uint8_t)micNoiseFilter.load();
    M5.Mic.config(mc);
  }
  if (!M5.Mic.begin() || !M5.Mic.isEnabled()) {
    Serial.println("listen: microphone did not start");
    M5.Mic.end();
    M5.Speaker.begin();
    giveBuffer(cur);
    setNote("microfone falhou");
    return;
  }
  Serial.printf("listen: session started (min rms %d, hang %u ms, mic os=%d mag=%d nf=%d)\n", (int)LISTEN_MIN_RMS, (unsigned)LISTEN_HANG_MS,
                micOversampling.load(), micMagnification.load(), micNoiseFilter.load());
  setState(ListenState::Listening);
  setNote("");

  int next = 0, head = 0, inFlight = 0;
  uint32_t lastLog = 0;
#if ENABLE_SERIAL_SIM
  size_t benchLen = 0;
#endif
  float peak = 0;  // the loudest frame since the last log line: what a voice looks like next to the room's noise
  bool wasSpeaking = false;
  bool phraseDone = false;  // one-phrase session: the phrase is on its way, the session ends now

  while (!stopReq && !abortReq) {
    const uint32_t now = millis();
    if (now - lastActivity >= LISTEN_IDLE_MS || now - sessionStart >= LISTEN_SESSION_MAX_MS) {
      Serial.println("listen: session ended by inactivity");
      setNote("escuta encerrada");
      break;
    }

    if (inFlight < 2 && M5.Mic.record(frames[next], kFrameSamples, kSampleRate)) {
      next = (next + 1) % kMicBuffers;
      inFlight++;
    }
    while (inFlight > (int)M5.Mic.isRecording()) {
      const int16_t* f = frames[head];
      head = (head + 1) % kMicBuffers;
      inFlight--;

#if ENABLE_SERIAL_SIM
      if (benchFrames.load() > 0 && cur >= 0) {
        int16_t* dst = (int16_t*)(pool[cur].base + kHeader);
        if (benchLen + kFrameSamples <= pool[cur].capSamples) {
          memcpy(dst + benchLen, f, kFrameSamples * sizeof(int16_t));
          benchLen += kFrameSamples;
        }
        if (rms(f, kFrameSamples) > peak) peak = rms(f, kFrameSamples);
        if (--benchFrames == 0) {
          Serial.printf("listen: bench phrase of %u ms\n", (unsigned)(benchLen * 1000 / kSampleRate));
          queuePhrase(cur, benchLen);
          benchLen = 0;
          cur = takeBuffer();
          if (cur >= 0) seg.setOutput((int16_t*)(pool[cur].base + kHeader), pool[cur].capSamples);
          seg.restart();
          lastActivity = millis();
        }
        continue;
      }
#endif
      const SegmentResult r = seg.feed(f);
      if (seg.lastRms() > peak) peak = seg.lastRms();
      const float lv = (float)levelPercent(seg.lastRms());
      level = (uint8_t)(lv > level * 0.85f ? lv : level * 0.85f);  // a bar that falls smoothly

      if (r == SegmentResult::Started) {
        wasSpeaking = true;
        lastActivity = millis();
        setRecorderState(ListenState::Speaking);
        Serial.printf("listen: speech started (rms %.0f, floor %.0f)\n", seg.lastRms(), seg.noiseFloor());
      } else if (r == SegmentResult::Ended || r == SegmentResult::EndedFull) {
        wasSpeaking = false;
        lastActivity = millis();
        const size_t n = seg.length();
        Serial.printf("listen: phrase of %u ms%s\n", (unsigned)(n * 1000 / kSampleRate), r == SegmentResult::EndedFull ? " (cut: buffer full)" : "");
        queuePhrase(cur, n);
        if (onePhraseSession.load()) {  // the button flow: one phrase, then the answer
          cur = -1;  // the buffer belongs to the uploader now: no frame may touch it
          phraseDone = true;
          break;
        }
        cur = takeBuffer();  // -1 if the uploader still holds the other one: the next phrase is lost, not the session
        if (cur >= 0) seg.setOutput((int16_t*)(pool[cur].base + kHeader), pool[cur].capSamples);
        else {
          seg.setOutput(nullptr, 0);
          Serial.println("listen: uploader busy, next phrase would be dropped");
        }
        seg.restart();
        if (inSending.load() == 0) setRecorderState(ListenState::Listening);
      } else if (r == SegmentResult::EndedTooShort) {
        wasSpeaking = false;
        Serial.println("listen: too short, dropped (a cough or a bump)");
        seg.restart();
        if (inSending.load() == 0) setRecorderState(ListenState::Listening);
      }
      // A free buffer may have come back while we had none.
      if (cur < 0 && !phraseDone) {
        cur = takeBuffer();
        if (cur >= 0) seg.setOutput((int16_t*)(pool[cur].base + kHeader), pool[cur].capSamples);
      }
    }

    if (phraseDone) break;
    if (millis() - lastLog >= 1000) {
      lastLog = millis();
      Serial.printf("listen: rms=%.0f peak=%.0f floor=%.0f thr=%.0f %s\n", seg.lastRms(), peak, seg.noiseFloor(), seg.startThreshold(), seg.inSpeech() ? "SPEECH" : "");
      peak = 0;
    }
    {
      Lock l;
      view.level = level;
      view.idleLeftMs = (uint32_t)((LISTEN_IDLE_MS > millis() - lastActivity) ? LISTEN_IDLE_MS - (millis() - lastActivity) : 0);
      if (view.state == ListenState::Result && (int32_t)(millis() - resultShownUntil) >= 0) view.state = ListenState::Listening;
      view.decisionLeftMs = (int32_t)(decisionUntil - millis()) > 0 ? decisionUntil - millis() : 0;
    }
    vTaskDelay(pdMS_TO_TICKS(1));
  }

  // A phrase that was being spoken when the person stopped is still worth sending.
  if (wasSpeaking && stopReq && !abortReq && seg.length() > 0 && cur >= 0 && seg.length() >= (size_t)kSampleRate * LISTEN_MIN_VOICE_MS / 1000) {
    Serial.printf("listen: stopped mid-phrase, sending %u ms\n", (unsigned)(seg.length() * 1000 / kSampleRate));
    queuePhrase(cur, seg.length());
    cur = -1;
  }
  giveBuffer(cur);

  M5.Mic.end();
  M5.Speaker.begin();
  Serial.println("listen: session ended");
}

void recTask(void*) {
  for (;;) {
    ulTaskNotifyTake(pdTRUE, portMAX_DELAY);
    session();
    {
      Lock l;
      view.active = false;
      view.level = 0;
      if (inSending.load() == 0 && view.state != ListenState::Result) view.state = ListenState::Off;
    }
    level = 0;
    active = false;
  }
}

// ---- the uploader: phrases -> server -> answer -----------------------------------------------------------------------

bool wifiUp() { return WiFi.status() == WL_CONNECTED; }

// One HTTP request. Returns the status code, and the body in `body` (small answers only).
int httpCall(const char* method, const std::string& path, const uint8_t* data, size_t len, std::string* body) {
  HTTPClient http;
  http.setReuse(false);
  http.setTimeout(20000);
#if SERVER_TLS
  // One encrypted connection at a time fits in memory: the device socket steps aside during the request.
  struct SocketPause {
    SocketPause() { netPauseSocket(true); }
    ~SocketPause() { netPauseSocket(false); }
  } socketPause;
  WiFiClientSecure tls;
  tls.setInsecure();  // encrypted, certificate not checked (see SERVER_TLS in config.h)
  if (!http.begin(tls, SERVER_HOST, SERVER_PORT, path.c_str(), true)) return -1;
#else
  if (!http.begin(SERVER_HOST, SERVER_PORT, path.c_str())) return -1;
#endif
#ifdef LISTEN_API_TOKEN
  http.addHeader("Authorization", "Bearer " LISTEN_API_TOKEN);
#endif
  int code;
  if (data) {
    http.addHeader("Content-Type", "audio/wav");
    code = http.POST((uint8_t*)data, len);
  } else if (method[0] == 'P') {
    http.addHeader("Content-Type", "application/json");
    code = http.POST((uint8_t*)"{}", 2);
  } else {
    code = http.GET();
  }
  if (code > 0 && body) {
    String s = http.getString();
    if (s.length() < 8192) *body = std::string(s.c_str());
  }
  http.end();
  return code;
}

std::atomic<bool> urgentHeard{false};

void showResult(const UtteranceInfo& u) {
  if (u.urgent) urgentHeard = true;
  Lock l;
  utf8Copy(u.title.c_str(), view.title, sizeof(view.title));
  utf8Copy(u.subtitle.c_str(), view.subtitle, sizeof(view.subtitle));
  utf8Copy(u.transcript.c_str(), view.quote, sizeof(view.quote));
  view.heardNothing = u.eventIds.empty();
  view.note[0] = '\0';
  view.phrases++;
  view.state = ListenState::Result;
  view.needsCaregiver = u.needsConfirmation;
  lastEventCount = 0;
  for (const auto& id : u.eventIds) {
    if (lastEventCount < 6) lastEventIds[lastEventCount++] = id;
  }
  // The correction window: only if something will run on its own and no caregiver has to check it first.
  decisionUntil = (!u.needsConfirmation && lastEventCount > 0 && u.commitSeconds > 0) ? millis() + (uint32_t)u.commitSeconds * 1000 : 0;
  resultShownUntil = millis() + (decisionUntil ? (uint32_t)u.commitSeconds * 1000 : kResultShownMs);
  lastActivity = millis();  // reading the answer counts as being there
}

void uploadPhrase(const Job& j) {
  const uint32_t bytes = (uint32_t)(j.samples * sizeof(int16_t));
  uint8_t* base = pool[j.buf].base;
  wavHeader(base, bytes, kSampleRate);

  if (!wifiUp()) {
    Serial.println("listen: no Wi-Fi, phrase dropped");
    setNote("sem rede");
    return;
  }
  setState(ListenState::Sending);
  const uint32_t t0 = millis();
  const std::string path = std::string("/api/voice/v1/ingest/audio?elder_id=") + LISTEN_PERSON_ID + "&source=band&trigger=button&mode=async";
  std::string body;
  const int code = httpCall("POST", path, base, kHeader + bytes, &body);
  Serial.printf("listen: upload %u bytes -> HTTP %d in %u ms\n", (unsigned)(kHeader + bytes), code, (unsigned)(millis() - t0));
  if (code == 202 || code == 200) Serial.printf("listen: server heard: %.160s\n", body.c_str());  // the transcript is in the answer
#if ENABLE_SERIAL_SIM
  {  // bench: dump what was recorded as base64 lines, to listen to it on the Mac
    Serial.println("listen: WAVB64 BEGIN");
    unsigned char out[97];
    for (size_t off = 0; off < kHeader + bytes; off += 72) {
      size_t n = kHeader + bytes - off; if (n > 72) n = 72;
      size_t olen = 0;
      mbedtls_base64_encode(out, sizeof(out), &olen, base + off, n);
      out[olen] = 0;
      Serial.print("W:"); Serial.println((const char*)out);
    }
    Serial.println("listen: WAVB64 END");
  }
#endif
  const std::string id = (code == 202 || code == 200) ? parseUtteranceId(body) : std::string();
  if (id.empty()) {
    setNote(code == 502 ? "voz->texto falhou" : (code <= 0 ? "servidor fora" : "erro no envio"));
    Serial.printf("listen: server answered %d: %s\n", code, body.substr(0, 120).c_str());
    return;
  }

  setState(ListenState::Waiting);
  const std::string getPath = "/api/voice/v1/utterances/" + id;
  for (uint32_t waited = 0; waited < kPollMaxMs; waited += kPollEveryMs) {
    if (abortReq) return;
    std::string answer;
    const int c = httpCall("GET", getPath, nullptr, 0, &answer);
    UtteranceInfo u;
    if (c == 200 && parseUtterance(answer, &u)) {
      if (u.status == UtteranceInfo::Status::Done) {
        Serial.printf("listen: answer in %u ms: %s | %s | %u event(s)%s\n", (unsigned)(millis() - t0), u.title.c_str(), u.subtitle.c_str(),
                      (unsigned)u.eventIds.size(), u.needsConfirmation ? " | needs caregiver" : "");
        showResult(u);
        return;
      }
      if (u.status == UtteranceInfo::Status::Running) setState(ListenState::Composing);  // the third step: the agent is answering
      if (u.status == UtteranceInfo::Status::Failed) {
        setNote("analise falhou");
        return;
      }
    }
    vTaskDelay(pdMS_TO_TICKS(kPollEveryMs));
  }
  setNote("sem resposta");
}

void sendDecision(const Job& j) {
  const std::string path = std::string("/api/voice/v1/events/") + j.eventId + (j.ok ? "/confirm" : "/reject");
  const int code = httpCall("POST", path, nullptr, 0, nullptr);
  Serial.printf("listen: %s %s -> HTTP %d\n", j.ok ? "confirm" : "reject", j.eventId, code);
}

void sendTask(void*) {
  for (;;) {
    Job j;
    if (xQueueReceive(sendQ, &j, portMAX_DELAY) != pdTRUE) continue;
    if (j.kind == Job::Decision) {
      sendDecision(j);
      continue;
    }
    uploadPhrase(j);
    giveBuffer(j.buf);
    if (--inSending <= 0) {
      inSending = 0;
      Lock l;
      if (view.state == ListenState::Sending || view.state == ListenState::Waiting || view.state == ListenState::Composing) view.state = active ? ListenState::Listening : ListenState::Off;
    }
  }
}

}  // namespace

void listenBegin() {
  mu = xSemaphoreCreateMutex();
  sendQ = xQueueCreate(4, sizeof(Job));
  if (xTaskCreatePinnedToCore(recTask, "listen", 8192, nullptr, 2, &recTaskHandle, 0) != pdPASS) {
    recTaskHandle = nullptr;
    Serial.println("ERRO: listen task not created, listening disabled");
  }
  if (xTaskCreatePinnedToCore(sendTask, "listen-send", 12288, nullptr, 1, nullptr, 0) != pdPASS) {
    Serial.println("ERRO: listen send task not created, listening disabled");
    recTaskHandle = nullptr;
  }
}

bool listenStart(bool onePhrase) {
  onePhraseSession = onePhrase;
  if (!recTaskHandle || active.load()) return false;
  if (clipRecording()) return false;
  if (!wifiUp()) {
    Lock l;
    snprintf(view.note, sizeof(view.note), "sem Wi-Fi");
    return false;
  }
  if (!allocPool()) {
    Lock l;
    snprintf(view.note, sizeof(view.note), "sem memoria");
    return false;
  }
  stopReq = false;
  abortReq = false;
  {
    Lock l;
    view = ListenView();
    view.active = true;
    view.state = ListenState::Listening;
  }
  sessionStart = lastActivity = millis();
  decisionUntil = 0;
  active = true;
  xTaskNotifyGive(recTaskHandle);
  return true;
}

void listenStop() { stopReq = true; }

void listenAbort() {
  if (!active.load()) return;
  abortReq = true;
  const uint32_t t0 = millis();
  while (active.load() && millis() - t0 < kAbortWaitMs) delay(5);
}

bool listenActive() { return active.load(); }

bool listenTakeUrgent() { return urgentHeard.exchange(false); }

ListenView listenView() {
  Lock l;
  ListenView v = view;
  v.active = active.load();
  return v;
}

#if ENABLE_SERIAL_SIM
void listenBenchRecord(uint32_t ms) { benchFrames = ms / 20; }
void listenBenchMic(int os, int mag, int nf) {
  micOversampling = os < 1 ? 1 : (os > 8 ? 8 : os);
  micMagnification = mag < 1 ? 1 : (mag > 255 ? 255 : mag);
  micNoiseFilter = nf < 0 ? 0 : (nf > 255 ? 255 : nf);
}
#endif

bool listenDecide(bool ok) {
  Job j;
  j.kind = Job::Decision;
  j.ok = ok;
  {
    Lock l;
    if ((int32_t)(decisionUntil - millis()) <= 0 || lastEventCount == 0) return false;
    decisionUntil = 0;
    view.decisionLeftMs = 0;
    snprintf(view.note, sizeof(view.note), "%s", ok ? "Certo!" : "Corrigido");
    resultShownUntil = millis() + 2500;
  }
  // One request per event the phrase produced (usually one).
  for (size_t i = 0; i < 6; i++) {
    std::string id;
    {
      Lock l;
      if (i >= lastEventCount) break;
      id = lastEventIds[i];
    }
    snprintf(j.eventId, sizeof(j.eventId), "%s", id.c_str());
    xQueueSendToFront(sendQ, &j, 0);
  }
  return true;
}

}  // namespace nolie
