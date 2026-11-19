// Spike S0: can the M5StickC Plus2 record from the microphone while the buzzer sounds,
// with Wi-Fi on? The answer informs the open decision about alarm beeps during a clip (see config.h).
//
// Throwaway code: it measures and prints, nothing else. Results appear on the screen and on the
// USB serial port (115200). Press button A to run the cases again.
//
// Cases (each records 2 s at 16 kHz and reports record() result, RMS, peak and the share of silent samples):
//   A  quiet baseline          no beep, no Wi-Fi
//   B  beep while recording    buzzer on, no Wi-Fi
//   C  beep + Wi-Fi            buzzer on, Wi-Fi connected (needs secrets.h next to this file)
//   D  mic after the buzzer    record again right after the beep ended
//   E  buzzer after the mic    beep right after recording (listen for it)
#include <M5Unified.h>
#include <WiFi.h>
#include <math.h>

#if __has_include("secrets.h")
#include "secrets.h"
#define HAVE_WIFI_SECRETS 1
#else
#define HAVE_WIFI_SECRETS 0
#endif

static const uint32_t kRate = 16000;
static const size_t kSamples = kRate * 2;
static int16_t buf[kSamples];

struct Result {
  bool started;
  bool finished;
  float rms;
  int peak;
  float silentShare;
};

static Result recordTwoSeconds(bool beepDuring) {
  Result r = {false, false, 0, 0, 1};
  memset(buf, 0, sizeof(buf));
  if (beepDuring) M5.Speaker.tone(2000, 1500);
  r.started = M5.Mic.record(buf, kSamples, kRate);
  uint32_t began = millis();
  while (M5.Mic.isRecording() && millis() - began < 4000) delay(1);
  r.finished = !M5.Mic.isRecording();
  double sum = 0;
  size_t silent = 0;
  for (size_t i = 0; i < kSamples; i++) {
    int v = buf[i];
    sum += (double)v * v;
    int a = v < 0 ? -v : v;
    if (a > r.peak) r.peak = a;
    if (a < 4) silent++;
  }
  r.rms = sqrtf(sum / kSamples);
  r.silentShare = (float)silent / kSamples;
  return r;
}

static void report(const char* name, const Result& r) {
  Serial.printf("CASE %s started=%d finished=%d rms=%.1f peak=%d silent=%.0f%%\n", name, r.started, r.finished, r.rms,
                r.peak, r.silentShare * 100);
  M5.Display.printf("%s st=%d fin=%d rms=%.0f pk=%d\n", name, r.started, r.finished, r.rms, r.peak);
}

static bool recordedSomething(const Result& r) { return r.started && r.finished && r.silentShare < 0.5f; }

static void runAll() {
  M5.Display.fillScreen(TFT_BLACK);
  M5.Display.setCursor(0, 0);
  Serial.println("--- spike S0 ---");

  Result a = recordTwoSeconds(false);
  report("A", a);
  delay(500);

  Result b = recordTwoSeconds(true);
  report("B", b);
  delay(500);

  bool wifiOk = false;
#if HAVE_WIFI_SECRETS
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  uint32_t began = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - began < 15000) delay(200);
  wifiOk = WiFi.status() == WL_CONNECTED;
#endif
  Serial.printf("wifi connected: %d\n", wifiOk);
  Result c = recordTwoSeconds(true);
  report(wifiOk ? "C" : "C(sem wifi)", c);
  delay(500);

  Result d = recordTwoSeconds(false);
  report("D", d);
  delay(300);

  M5.Speaker.tone(1200, 600);  // E: listen for this beep
  delay(800);
  Serial.println("CASE E beep played: did you hear it? (y/n)");

  bool ok = recordedSomething(a) && recordedSomething(b) && recordedSomething(c) && recordedSomething(d);
  Serial.printf("VERDICT: %s\n", ok ? "microphone and buzzer coexist (if you heard every beep): the wristband may keep the speaker on while a clip records"
                                    : "problem: the alarm must stay quiet while a clip records");
  M5.Display.setTextColor(ok ? TFT_GREEN : TFT_RED, TFT_BLACK);
  M5.Display.println(ok ? "VEREDITO: convivem" : "VEREDITO: problema");
  M5.Display.setTextColor(TFT_WHITE, TFT_BLACK);
  M5.Display.println("A: repetir");
}

void setup() {
  auto cfg = M5.config();
  M5.begin(cfg);
  Serial.begin(115200);
  M5.Display.setRotation(1);
  M5.Display.setTextSize(1);
  M5.Speaker.setVolume(200);
  delay(500);
  runAll();
}

void loop() {
  M5.update();
  if (M5.BtnA.wasPressed()) runAll();
  delay(10);
}
