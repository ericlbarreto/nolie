# S0: Spike, microphone and buzzer together Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Find out whether the M5StickC Plus2 can record from its microphone while the buzzer sounds (and with Wi-Fi on), so the alarm and the 30 s clip can be designed correctly.

**Architecture:** A small throwaway sketch records two seconds under five conditions and prints measurements and a verdict; a person listens for the beeps. The result informs how the stage 1 firmware handles the alarm while a clip records.

**Tech Stack:** Arduino C++, M5Unified (`M5.Mic`, `M5.Speaker`), Arduino CLI.

**Spec:** `docs/superpowers/specs/2026-11-19-fall-incident-system-design.md` (read it first; this plan implements part of it)

## Prerequisites

- The wristband and a USB data cable. Arduino CLI with the ESP32 core and `M5Unified` installed (docs/02-wristband-hardware.md).
- Nothing from the API is needed: this can be done first, in parallel with P1 and P2.

## Global Constraints

- This is a throwaway experiment: it measures and prints, and its only output that matters is a decision about the alarm during a clip. (The firmware currently turns the speaker off whenever a clip records, so `PAUSE_BEEPS_WHILE_RECORDING` alone does not decide it; S0 informs the open choice: screen-only alarm, clip after the cancel window, or gating `Speaker.end()`.)
- Flashing the spike replaces the program on the wristband. The older sketches stay in `pulseira-queda/` (for example `fall_detector/`) and can be flashed again.
- Do not commit `secrets.h`. The spike works without Wi-Fi (case C is then reported as `C(sem wifi)`); add a `secrets.h` next to the sketch only if you want case C with Wi-Fi on.
- Use a USB cable that carries data. Wi-Fi must be 2.4 GHz.
- Spec decision to settle: whether the alarm beeps may sound while the 30 s clip is being recorded (spec section 9.2 and risk 1).

## Notes for the executor

- Task 1 was compiled on a clean copy of the repository. **Tasks 2 and 3 need the real wristband and were not run.**
- This spike is deliberately small. Do not turn it into the clip code: that is P3.

---

### Task 1: Create and compile the spike sketch

**Files:**
- Create: `firmware/spikes/mic-buzzer/mic-buzzer.ino`

**Interfaces:**
Produces: a sketch that runs five cases (quiet baseline, beep while recording, beep + Wi-Fi, microphone after the buzzer, buzzer after the microphone) and prints one line per case with `started`, `finished`, `rms`, `peak` and the share of silent samples, then a verdict.

- [ ] **Step 1: Create `firmware/spikes/mic-buzzer/mic-buzzer.ino`**

```cpp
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
```

- [ ] **Step 2: Run**

```bash
arduino-cli compile --fqbn esp32:esp32:m5stack_stickc_plus2 firmware/spikes/mic-buzzer
```

Expected: ends with `Sketch uses ... bytes (17%)` and no error.

- [ ] **Step 3: Commit**

```bash
git add firmware/spikes
git commit -m "spike(firmware): microphone and buzzer coexistence test"
```


### Task 2: Run it on the wristband and read the verdict

**Files:**
- Create: `docs/superpowers/spikes/2026-11-19-s0-mic-buzzer-result.md` (your results)

**Interfaces:**
Consumes: the wristband connected by USB. Produces: the measured result and the decision.

- [ ] **Step 1: Flash and run**

```bash
ls /dev/cu.usbserial-*
```

```bash
arduino-cli upload -p /dev/cu.usbserial-XXXX --fqbn esp32:esp32:m5stack_stickc_plus2 firmware/spikes/mic-buzzer
```

```bash
arduino-cli monitor -p /dev/cu.usbserial-XXXX -c baudrate=115200
```

The sketch starts by itself (press button A to run it again). **Listen** to the buzzer during the test: case B and C beep for 1.5 s while recording, case E beeps once at the end. The monitor prints lines like:

```
CASE A started=1 finished=1 rms=35.2 peak=210 silent=4%
CASE B started=1 finished=1 rms=900.4 peak=9000 silent=1%
...
VERDICT: ...
```

(The numbers above are only an example of the format.) With a `secrets.h` next to the sketch, case C also connects to Wi-Fi.

- [ ] **Step 2: How to read the result**

| Observation | Meaning |
|---|---|
| Every case has `started=1 finished=1` and a small `silent` share, and you heard **every** beep | The microphone and buzzer coexist: the firmware may stop turning the speaker off while a clip records (the flag `PAUSE_BEEPS_WHILE_RECORDING` alone does not do this today) |
| A beep was missing, or a case shows `started=0`, `finished=0` or `silent` near 100%, or the wristband restarted | They conflict: the alarm must stay quiet while the clip records, so choose a screen-only alarm or start the clip after the cancel window |
| Case D (microphone after the buzzer) fails while B worked | The buzzer leaves the audio hardware in a state the microphone cannot use: keep `1`, and say so in the result |

Note that the buzzer is loud next to the microphone, so `rms` in cases B and C is expected to be **higher** than in A. That is not a failure: what matters is that recording works, that the data is not silent, and that nothing crashes.

- [ ] **Step 3: Write the result down**

Create `docs/superpowers/spikes/2026-11-19-s0-mic-buzzer-result.md` with: the date, the five `CASE` lines exactly as printed, whether you heard every beep, whether Wi-Fi was on in case C, and the decision (`PAUSE_BEEPS_WHILE_RECORDING` = 0 or 1, with the reason).

- [ ] **Step 4: Commit**

```bash
git add docs/superpowers/spikes/2026-11-19-s0-mic-buzzer-result.md
git commit -m "docs(firmware): result of spike S0 (microphone and buzzer)"
```


### Task 3: Apply the decision

**Files:**
- Modify (when it exists): `firmware/wristband/config.h`, `docs/11-decisions.md`

**Interfaces:**
Consumes: the decision from Task 2. Produces: the decision logged. Note: the clip code always turns the speaker off while recording, so changing `PAUSE_BEEPS_WHILE_RECORDING` alone does not make the alarm audible during a clip; making it audible also needs `clip.cpp` changed (gate `Speaker.end()`).

- [ ] **Step 1: If they coexist (set the switch to 0 and stop the clip from turning the speaker off)**

In `firmware/wristband/config.h` (created in P3 Task 4; if P3 is not done yet, do this when it is), change:

```cpp
#ifndef PAUSE_BEEPS_WHILE_RECORDING
#define PAUSE_BEEPS_WHILE_RECORDING 1
#endif
```

to:

```cpp
#ifndef PAUSE_BEEPS_WHILE_RECORDING
#define PAUSE_BEEPS_WHILE_RECORDING 0
#endif
```

Also gate or remove `M5.Speaker.end()` in `firmware/wristband/clip.cpp`; without that the beeps stay silent. If they conflict, leave the file as it is and choose between a screen-only alarm and starting the clip after the cancel window.

- [ ] **Step 2: Log it**

Add one row to the *Decided* table of `docs/11-decisions.md`, using the number after the last `D` row. Pick the row that matches your result.

If they coexist:

```
| D12 | **S0 result: the microphone and the buzzer coexist** on the M5StickC Plus2. Recording worked in every case and every beep was heard (numbers in `docs/superpowers/spikes/2026-11-19-s0-mic-buzzer-result.md`). `PAUSE_BEEPS_WHILE_RECORDING` is 0 and the speaker is no longer turned off while a clip records. | Spike S0. |
```

If they conflict:

```
| D12 | **S0 result: the microphone and the buzzer conflict** on the M5StickC Plus2 (what failed is in `docs/superpowers/spikes/2026-11-19-s0-mic-buzzer-result.md`). The alarm is quiet while the clip records (screen-only alarm, or clip after the cancel window: decide). | Spike S0. |
```

Then close risk 1 in the spec, `docs/superpowers/specs/2026-11-19-fall-incident-system-design.md`, section 14 (the first row of the risks table): append `Resolved by S0: they coexist.` or `Resolved by S0: they conflict; the alarm is quiet while the clip records.`

- [ ] **Step 3: Commit**

```bash
git add firmware docs/11-decisions.md docs/superpowers/specs
git commit -m "docs: apply the S0 result"
```
