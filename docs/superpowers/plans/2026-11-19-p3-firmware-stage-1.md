# P3: Firmware stage 1 (detector class, network, outbox, 30 s clip) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the real wristband send what the detector measures, with resend, a heartbeat and the 30 s clip, while the local alarm keeps working without Wi-Fi.

**Architecture:** The calibrated detector becomes a pure class with host tests. A pure message builder and outbox (host-tested, with a golden file the server also checks) feed a network task on core 0 that owns the WebSocket, resends until acknowledged and streams the audio; the main loop on core 1 keeps reading the sensor and driving the alarm. A bench script triggers a fall over USB and checks the server.

**Tech Stack:** Arduino C++ (ESP32 core 3.x), M5Unified, WebSockets (Markus Sattler) 2.x, FreeRTOS tasks, host tests with `c++` and a tiny check header, Python 3 (stdlib) for the bench script.

**Spec:** `docs/superpowers/specs/2026-11-19-fall-incident-system-design.md` (read it first; this plan implements part of it)

## Prerequisites

- P1, P2 and P4 are complete (Task 2 needs the shared schemas, Task 5 needs the server and the fake wristband). Tasks 1, 3 and 4 do not need the server.
- Arduino CLI 1.6 with the ESP32 core 3.3.x and `M5Unified` 0.3.x installed (docs/02-wristband-hardware.md); on Apple Silicon, Rosetta 2.
- Task 6 needs the wristband, a USB data cable, a 2.4 GHz Wi-Fi network the Mac is also on, and a soft surface for the drop test.

## Global Constraints

- The calibrated detector v2 keeps its behaviour exactly: strong impact >= 7.5 g, or >= 5.0 g after >= 150 ms below 0.6 g within the previous 600 ms; settle 1 s; check 2 s; calm = mean(|a| - 1 g) < 0.30 g and median gyro < 250 deg/s. Do not tune thresholds to make a test pass (decision D9).
- Stage 1 flow on the wristband stays: 20 s to cancel with button A, hold A 1.5 s for SOS, button B simulates a fall. New: every step is also sent to the server. The triage screen ("Você está bem?") is stage 2 (P6), not this plan.
- Event ids are `<boot_id>-<seq>`; `boot_id` is random per boot; later events of a fall carry `incident_ref` = the `fall_detected` event id; the same id is the clip's `incident_ref`.
- The clip is 30 s, 16 kHz, 16-bit mono (about 960 KB), streamed while recording in pieces of at most 4096 bytes (`audio_start`, binary frames, `audio_end`). No Wi-Fi at the impact means no clip.
- Sensor reading must never wait for the network: the network and the clip run in FreeRTOS tasks on core 0, the loop on core 1.
- An event stays in the outbox until the server answers `{"type":"ack","id":...}`; it is resent on a new connection or after 3 s without an ack.
- `secrets.h` (Wi-Fi, server, device id and token) is git-ignored and never committed or pasted in chat. Wi-Fi must be 2.4 GHz.
- `PAUSE_BEEPS_WHILE_RECORDING` defaults to 1. Note (final review): the clip code always turns the speaker off while recording, so alarm beeps are silent whenever Wi-Fi is up and a clip records; the flag only skips the `tone()` call and is cosmetic for now. The real decision (screen-only alarm, clip after the cancel window, or gating `Speaker.end()` by spike S0) is open.
- Host tests build with `c++ -std=c++17 -Wall -Wextra -Werror`; the sketch builds with Arduino CLI for `esp32:esp32:m5stack_stickc_plus2`.
- Test with team voices and on soft surfaces only; flashing replaces the program on the wristband (the old firmware stays in `pulseira-queda/`).

## Notes for the executor

- Tasks 1 to 5 were run end to end on a clean copy of the repository: the host tests pass, the sketch compiles (both ways) and the bench script finds the incident. **Task 6 was not run: it needs the real wristband.** Its table is the first real test of the network code, the clip streaming and the memory use.
- The firmware logic that decides things (detector, messages, outbox) is tested on the Mac. The parts that touch the hardware (`net.cpp`, `clip.cpp`, `wristband.ino`) are compile-checked only until Task 6.
- Known risks to watch in Task 6: the microphone and buzzer together (spike S0), the clip dropping frames when Wi-Fi is slow, and the 200 mAh battery draining quickly with Wi-Fi and the microphone.

---

### Task 1: Host test harness and the detector (calibrated v2)

**Files:**
- Create: `firmware/wristband/detector.h`, `firmware/wristband/detector.cpp`
- Create: `firmware/wristband/test/check.h`, `firmware/wristband/test/run.sh`, `firmware/wristband/test/detector_test.cpp`

**Interfaces:**
Produces (namespace `nolie`): `DetectorConfig` (defaults = the calibrated v2 values), `DetectorEventKind { None, Impact, Checked }`, `DetectorEvent { kind, t_ms, impact_g, free_fall_ms, strong, mad_g, gyro_median_dps, calm }`, `class Detector { Detector(cfg); DetectorEvent feed(t_ms, mag_g, gyro_dps); bool monitoring() const; void reset(); }`. `feed` returns `Impact` when an impact starts a check and `Checked` when the 1 s + 2 s check ends. Also the test helper `check.h` (`CHECK`, `CHECK_EQ`, `CHECK_NEAR`, `report(name)`) and `test/run.sh`, which builds and runs every `test/*_test.cpp`.

- [ ] **Step 1: Why a new copy of the detector**

The detector that was calibrated lives inside `pulseira-queda/fall_detector/fall_detector.ino`, mixed with the screen and the buttons. This task moves the same logic into a class with no hardware calls so it can be tested on the Mac. `pulseira-queda/` stays untouched as the fallback firmware.

- [ ] **Step 2: Create `firmware/wristband/test/check.h`**

```cpp
// A tiny test helper (no framework): CHECK macros and a report at the end.
#pragma once
#include <math.h>
#include <stdio.h>

static int g_failures = 0;
static int g_checks = 0;

#define CHECK(cond)                                                          \
  do {                                                                       \
    g_checks++;                                                              \
    if (!(cond)) {                                                           \
      g_failures++;                                                          \
      printf("FAIL %s:%d: %s\n", __FILE__, __LINE__, #cond);                 \
    }                                                                        \
  } while (0)

#define CHECK_EQ(a, b)                                                       \
  do {                                                                       \
    g_checks++;                                                              \
    if (!((a) == (b))) {                                                     \
      g_failures++;                                                          \
      printf("FAIL %s:%d: %s == %s\n", __FILE__, __LINE__, #a, #b);          \
    }                                                                        \
  } while (0)

#define CHECK_NEAR(a, b, eps)                                                \
  do {                                                                       \
    g_checks++;                                                              \
    if (fabs((double)(a) - (double)(b)) > (eps)) {                           \
      g_failures++;                                                          \
      printf("FAIL %s:%d: %s ~ %s\n", __FILE__, __LINE__, #a, #b);           \
    }                                                                        \
  } while (0)

static int report(const char* name) {
  printf("%s: %d checks, %d failed\n", name, g_checks, g_failures);
  return g_failures == 0 ? 0 : 1;
}
```

- [ ] **Step 3: Create `firmware/wristband/test/run.sh`**

```bash
#!/bin/sh
# Builds and runs the host tests (no hardware): ./test/run.sh
set -e
cd "$(dirname "$0")"
OUT="${TMPDIR:-/tmp}/nolie-fw-tests"
mkdir -p "$OUT"
CXX="${CXX:-c++}"
FLAGS="-std=c++17 -Wall -Wextra -Werror -I.."

for t in $(ls *_test.cpp); do
  name="${t%.cpp}"
  src="../$(echo "$name" | sed 's/_test$//').cpp"
  extra=""
  [ -f "$src" ] && extra="$src"
  "$CXX" $FLAGS "$t" $extra -o "$OUT/$name"
  "$OUT/$name"
done
echo "all host tests passed"
```

- [ ] **Step 4: Create `firmware/wristband/test/detector_test.cpp`**

```cpp
// Host tests for the detector (no hardware). Run with test/run.sh.
#include <stdio.h>
#include <vector>

#include "../detector.h"
#include "check.h"

using namespace nolie;

// Feeds `count` samples at 100 Hz starting at t0. Returns the events that are not None.
struct Feed {
  Detector& d;
  uint32_t t;
  std::vector<DetectorEvent> events;
  explicit Feed(Detector& det, uint32_t start = 1000) : d(det), t(start) {}

  void rest(int ms, float mag = 1.0f, float gyro = 3.0f) {
    for (int i = 0; i < ms / 10; i++) sample(mag, gyro);
  }
  void sample(float mag, float gyro = 3.0f) {
    DetectorEvent e = d.feed(t, mag, gyro);
    if (e.kind != DetectorEventKind::None) events.push_back(e);
    t += 10;
  }
  // Alternates between two values: vigorous movement.
  void shake(int ms, float lo, float hi, float gyro) {
    for (int i = 0; i < ms / 10; i++) sample((i % 2) ? hi : lo, gyro);
  }
  int count(DetectorEventKind k) const {
    int n = 0;
    for (const auto& e : events) n += (e.kind == k);
    return n;
  }
  const DetectorEvent* first(DetectorEventKind k) const {
    for (const auto& e : events) if (e.kind == k) return &e;
    return nullptr;
  }
};

static void test_rest_does_nothing() {
  Detector d;
  Feed f(d);
  f.rest(5000);
  CHECK_EQ(f.events.size(), 0u);
}

static void test_strong_impact_then_calm() {
  Detector d;
  Feed f(d);
  f.rest(1000);
  uint32_t spike_t = f.t;
  f.sample(8.0f);
  f.rest(4000);
  CHECK_EQ(f.count(DetectorEventKind::Impact), 1);
  const DetectorEvent* impact = f.first(DetectorEventKind::Impact);
  CHECK(impact->strong);
  CHECK_NEAR(impact->impact_g, 8.0f, 0.001f);
  CHECK_EQ(impact->t_ms, spike_t);
  CHECK_EQ(f.count(DetectorEventKind::Checked), 1);
  const DetectorEvent* checked = f.first(DetectorEventKind::Checked);
  CHECK(checked->calm);
  CHECK(checked->mad_g < 0.01f);
  // The check ends 1 s (settle) + 2 s (window) after the impact.
  CHECK(checked->t_ms >= spike_t + 3000 && checked->t_ms <= spike_t + 3020);
  CHECK(d.monitoring());
}

static void test_free_fall_then_medium_impact() {
  Detector d;
  Feed f(d);
  f.rest(1000);
  f.rest(200, 0.2f, 10.0f);  // 200 ms of free fall
  f.sample(5.5f);
  f.rest(4000);
  CHECK_EQ(f.count(DetectorEventKind::Impact), 1);
  const DetectorEvent* impact = f.first(DetectorEventKind::Impact);
  CHECK(!impact->strong);
  CHECK(impact->free_fall_ms >= 150);
}

static void test_medium_impact_without_free_fall_is_ignored() {
  Detector d;
  Feed f(d);
  f.rest(1000);
  f.sample(5.5f);
  f.rest(4000);
  CHECK_EQ(f.events.size(), 0u);
}

static void test_a_tap_of_6_9_g_is_ignored() {
  // Taps reached 6.9 g in the calibration recording and must not trigger.
  Detector d;
  Feed f(d);
  f.rest(1000);
  f.sample(6.9f);
  f.rest(4000);
  CHECK_EQ(f.events.size(), 0u);
}

static void test_short_free_fall_is_not_enough() {
  Detector d;
  Feed f(d);
  f.rest(1000);
  f.rest(100, 0.2f, 10.0f);  // only 100 ms
  f.sample(5.5f);
  f.rest(4000);
  CHECK_EQ(f.events.size(), 0u);
}

static void test_threshold_edges() {
  {
    Detector d;
    Feed f(d);
    f.rest(1000);
    f.sample(7.5f);  // exactly the limit triggers
    f.rest(4000);
    CHECK_EQ(f.count(DetectorEventKind::Impact), 1);
  }
  {
    Detector d;
    Feed f(d);
    f.rest(1000);
    f.sample(7.49f);  // just under does not
    f.rest(4000);
    CHECK_EQ(f.events.size(), 0u);
  }
}

static void test_vigorous_movement_after_the_impact_is_not_calm() {
  Detector d;
  Feed f(d);
  f.rest(1000);
  f.sample(8.0f);
  f.rest(1000);                    // settle
  f.shake(2100, 0.3f, 2.2f, 400);  // vigorous
  CHECK_EQ(f.count(DetectorEventKind::Checked), 1);
  const DetectorEvent* checked = f.first(DetectorEventKind::Checked);
  CHECK(!checked->calm);
  CHECK(checked->mad_g > 0.30f);
  CHECK(checked->gyro_median_dps >= 250.0f);
}

static void test_gentle_movement_after_the_impact_is_still_calm() {
  Detector d;
  Feed f(d);
  f.rest(1000);
  f.sample(8.0f);
  f.rest(1000);
  f.shake(2100, 0.9f, 1.15f, 60);  // breathing, adjusting: small movements
  const DetectorEvent* checked = f.first(DetectorEventKind::Checked);
  CHECK(checked != nullptr);
  CHECK(checked->calm);
}

static void test_a_second_impact_while_checking_is_ignored() {
  Detector d;
  Feed f(d);
  f.rest(1000);
  f.sample(8.0f);
  f.rest(500);
  f.sample(9.0f);  // 0.5 s later, still settling
  f.rest(3500);
  CHECK_EQ(f.count(DetectorEventKind::Impact), 1);
}

static void test_it_monitors_again_after_a_check() {
  Detector d;
  Feed f(d);
  f.rest(1000);
  f.sample(8.0f);
  f.rest(3500);
  CHECK_EQ(f.count(DetectorEventKind::Checked), 1);
  f.sample(8.5f);
  f.rest(3500);
  CHECK_EQ(f.count(DetectorEventKind::Impact), 2);
  CHECK_EQ(f.count(DetectorEventKind::Checked), 2);
}

int main() {
  test_rest_does_nothing();
  test_strong_impact_then_calm();
  test_free_fall_then_medium_impact();
  test_medium_impact_without_free_fall_is_ignored();
  test_a_tap_of_6_9_g_is_ignored();
  test_short_free_fall_is_not_enough();
  test_threshold_edges();
  test_vigorous_movement_after_the_impact_is_not_calm();
  test_gentle_movement_after_the_impact_is_still_calm();
  test_a_second_impact_while_checking_is_ignored();
  test_it_monitors_again_after_a_check();
  return report("detector");
}
```

- [ ] **Step 5: Run (it must FAIL)**

```bash
sh firmware/wristband/test/run.sh
```

Expected: FAIL to compile: `detector.h` does not exist yet.

- [ ] **Step 6: Create `firmware/wristband/detector.h`**

```cpp
// Fall detector v2: the logic calibrated in docs/03-fall-detection.md, with no hardware calls,
// so it compiles and is tested on the Mac (test/run.sh) as well as on the wristband.
//
//   1. MONITOR: look for an impact. Strong: |a| >= 7.5 g on its own. Medium: |a| >= 5 g after
//      free fall (|a| < 0.6 g for at least 150 ms within the previous 600 ms).
//   2. SETTLE (1 s), then CHECK (2 s): measure how much the person moves. Calm = mean(|a| - 1 g)
//      below 0.30 g AND median gyro below 250 deg/s. Small movements are tolerated.
#pragma once
#include <stdint.h>

namespace nolie {

struct DetectorConfig {
  float impact_hard_g = 7.5f;
  float impact_soft_g = 5.0f;
  float freefall_g = 0.60f;
  uint32_t freefall_min_ms = 150;
  uint32_t freefall_lookback_ms = 600;
  uint32_t settle_ms = 1000;
  uint32_t still_window_ms = 2000;
  float active_mad_g = 0.30f;
  float active_gyro_dps = 250.0f;
};

enum class DetectorEventKind : uint8_t { None, Impact, Checked };

struct DetectorEvent {
  DetectorEventKind kind = DetectorEventKind::None;
  uint32_t t_ms = 0;
  // Impact
  float impact_g = 0;
  uint32_t free_fall_ms = 0;
  bool strong = false;  // true: "strong"; false: "free_fall_impact"
  // Checked
  float mad_g = 0;
  float gyro_median_dps = 0;
  bool calm = false;
};

class Detector {
 public:
  explicit Detector(const DetectorConfig& config = DetectorConfig());

  /// Feed one sample: time in ms (any steady clock), total acceleration in g, total gyro in deg/s.
  /// Returns Impact when an impact starts a check, Checked when the check ends, otherwise None.
  DetectorEvent feed(uint32_t t_ms, float mag_g, float gyro_dps);

  /// True while it is looking for an impact (not settling or checking).
  bool monitoring() const { return state_ == State::Monitor; }

  void reset();

 private:
  enum class State : uint8_t { Monitor, Settle, Check };
  static const int kRing = 128;
  static const int kMaxGyro = 400;

  DetectorConfig cfg_;
  State state_ = State::Monitor;
  uint32_t ring_t_[kRing];
  bool ring_low_[kRing];
  int ring_head_ = 0;
  int ring_count_ = 0;
  uint32_t state_since_ = 0;
  float dev_sum_ = 0;
  int n_samples_ = 0;
  float gyro_[kMaxGyro];

  uint32_t freeFallMs(uint32_t now) const;
};

}  // namespace nolie
```

- [ ] **Step 7: Create `firmware/wristband/detector.cpp`**

```cpp
#include "detector.h"

#include <math.h>

namespace nolie {

Detector::Detector(const DetectorConfig& config) : cfg_(config) { reset(); }

void Detector::reset() {
  state_ = State::Monitor;
  ring_head_ = 0;
  ring_count_ = 0;
  state_since_ = 0;
  dev_sum_ = 0;
  n_samples_ = 0;
}

// Total time spent below the free-fall limit in the lookback window.
uint32_t Detector::freeFallMs(uint32_t now) const {
  uint32_t total = 0;
  int start = (ring_head_ - ring_count_ + kRing) % kRing;
  for (int i = 1; i < ring_count_; i++) {
    int a = (start + i - 1) % kRing;
    int b = (start + i) % kRing;
    if ((uint32_t)(now - ring_t_[b]) <= cfg_.freefall_lookback_ms && ring_low_[b]) {
      total += ring_t_[b] - ring_t_[a];
    }
  }
  return total;
}

DetectorEvent Detector::feed(uint32_t t_ms, float mag_g, float gyro_dps) {
  DetectorEvent event;

  ring_t_[ring_head_] = t_ms;
  ring_low_[ring_head_] = mag_g < cfg_.freefall_g;
  ring_head_ = (ring_head_ + 1) % kRing;
  if (ring_count_ < kRing) ring_count_++;

  switch (state_) {
    case State::Monitor: {
      uint32_t ff = freeFallMs(t_ms);
      bool strong = mag_g >= cfg_.impact_hard_g;
      bool medium = !strong && mag_g >= cfg_.impact_soft_g && ff >= cfg_.freefall_min_ms;
      if (strong || medium) {
        state_ = State::Settle;
        state_since_ = t_ms;
        event.kind = DetectorEventKind::Impact;
        event.t_ms = t_ms;
        event.impact_g = mag_g;
        event.free_fall_ms = ff;
        event.strong = strong;
      }
      break;
    }

    case State::Settle:
      if ((uint32_t)(t_ms - state_since_) >= cfg_.settle_ms) {
        state_ = State::Check;
        state_since_ = t_ms;
        dev_sum_ = 0;
        n_samples_ = 0;
      }
      break;

    case State::Check: {
      dev_sum_ += fabsf(mag_g - 1.0f);
      if (n_samples_ < kMaxGyro) gyro_[n_samples_] = gyro_dps;
      n_samples_++;
      if ((uint32_t)(t_ms - state_since_) >= cfg_.still_window_ms) {
        int n = n_samples_ < kMaxGyro ? n_samples_ : kMaxGyro;
        // Insertion sort: n is at most 400 and this runs once per check.
        for (int i = 1; i < n; i++) {
          float key = gyro_[i];
          int j = i - 1;
          while (j >= 0 && gyro_[j] > key) {
            gyro_[j + 1] = gyro_[j];
            j--;
          }
          gyro_[j + 1] = key;
        }
        event.kind = DetectorEventKind::Checked;
        event.t_ms = t_ms;
        event.mad_g = n_samples_ > 0 ? dev_sum_ / n_samples_ : 0;
        event.gyro_median_dps = n > 0 ? gyro_[n / 2] : 0;
        event.calm = event.mad_g < cfg_.active_mad_g && event.gyro_median_dps < cfg_.active_gyro_dps;
        state_ = State::Monitor;
      }
      break;
    }
  }
  return event;
}

}  // namespace nolie
```

- [ ] **Step 8: Run**

```bash
sh firmware/wristband/test/run.sh
```

Expected: prints `detector: 28 checks, 0 failed` and `all host tests passed`.

- [ ] **Step 9: Commit**

```bash
git add firmware/wristband
git commit -m "feat(firmware): calibrated detector v2 as a testable class"
```


### Task 2: Message builder and the golden file shared with the server

**Files:**
- Create: `firmware/wristband/protocol.h`, `firmware/wristband/test/protocol_test.cpp`, `firmware/wristband/test/golden/events.jsonl`
- Create: `api/test/firmware-golden.test.ts`

**Interfaces:**
Produces (namespace `nolie`): `EventHeader { device_id, boot_id, seq, device_ms }`, `eventId(h)` (`<boot_id>-<seq>`), `jsonFallDetected(h, impact_g, strong, free_fall_ms)`, `jsonFallChecked(h, incident_ref, mad_g, gyro_median_dps, calm)`, `jsonFallConfirmed(h, incident_ref, impact_g)`, `jsonFallCancelled(h, incident_ref)`, `jsonSos(h)`, `jsonHeartbeat(h, battery, wifi_rssi)`, `jsonAudioStart(device_id, clip_id, incident_ref, sample_rate, post_ms)`, `jsonAudioEnd(clip_id, bytes)`, `parseAckId(message, &id)`.
The golden file `events.jsonl` (9 lines) is the contract between the firmware and the server: the C++ test checks the builder against it and `api/test/firmware-golden.test.ts` feeds the same lines to the server's schemas.

- [ ] **Step 1: Create `firmware/wristband/test/golden/events.jsonl`**

```json
{"type":"fall_detected","id":"k7f3-1","device_id":"wristband-001","boot_id":"k7f3","seq":1,"device_ms":5000,"impact_g":8.90,"trigger":"free_fall_impact","free_fall_ms":168,"thresholds_version":"v2"}
{"type":"fall_checked","id":"k7f3-2","device_id":"wristband-001","boot_id":"k7f3","seq":2,"device_ms":8000,"incident_ref":"k7f3-1","mad_g":0.009,"gyro_median_dps":3.0,"calm":true}
{"type":"fall_confirmed","id":"k7f3-3","device_id":"wristband-001","boot_id":"k7f3","seq":3,"device_ms":28000,"incident_ref":"k7f3-1","impact_g":8.90}
{"type":"fall_cancelled","id":"k7f3-4","device_id":"wristband-001","boot_id":"k7f3","seq":4,"device_ms":28100,"incident_ref":"k7f3-1"}
{"type":"sos","id":"k7f3-5","device_id":"wristband-001","boot_id":"k7f3","seq":5,"device_ms":90000}
{"type":"heartbeat","id":"k7f3-6","device_id":"wristband-001","boot_id":"k7f3","seq":6,"device_ms":120000,"battery":78,"wifi_rssi":-58}
{"type":"audio_start","device_id":"wristband-001","clip_id":"clp_k7f3_1","incident_ref":"k7f3-1","sample_rate":16000,"bits":16,"channels":1,"pre_ms":0,"post_ms":30000}
{"type":"audio_end","clip_id":"clp_k7f3_1","bytes":960000}
{"type":"fall_detected","id":"k7f3-1","device_id":"wristband-001","boot_id":"k7f3","seq":1,"device_ms":5000,"impact_g":9.99,"trigger":"strong","free_fall_ms":0,"thresholds_version":"v2"}
```

- [ ] **Step 2: Create `firmware/wristband/test/protocol_test.cpp`**

```cpp
// Checks every message the firmware builds against test/golden/events.jsonl.
// The API has a test that feeds the same file to the server's schemas (api/test/firmware-golden.test.ts).
#include <fstream>
#include <string>
#include <vector>

#include "../protocol.h"
#include "check.h"

using namespace nolie;

static std::vector<std::string> goldenLines() {
  std::ifstream in("golden/events.jsonl");
  if (!in) in.open("test/golden/events.jsonl");
  if (!in) in.open("../test/golden/events.jsonl");
  std::vector<std::string> lines;
  std::string line;
  while (std::getline(in, line)) {
    if (!line.empty()) lines.push_back(line);
  }
  return lines;
}

int main() {
  const EventHeader h1 = {"wristband-001", "k7f3", 1, 5000};
  const EventHeader h2 = {"wristband-001", "k7f3", 2, 8000};
  const EventHeader h3 = {"wristband-001", "k7f3", 3, 28000};
  const EventHeader h4 = {"wristband-001", "k7f3", 4, 28100};
  const EventHeader h5 = {"wristband-001", "k7f3", 5, 90000};
  const EventHeader h6 = {"wristband-001", "k7f3", 6, 120000};

  const std::string ref = eventId(h1);
  CHECK(ref == "k7f3-1");

  std::vector<std::string> built = {
      jsonFallDetected(h1, 8.9f, false, 168),
      jsonFallChecked(h2, ref, 0.009f, 3.0f, true),
      jsonFallConfirmed(h3, ref, 8.9f),
      jsonFallCancelled(h4, ref),
      jsonSos(h5),
      jsonHeartbeat(h6, 78, -58),
      jsonAudioStart("wristband-001", "clp_k7f3_1", ref, 16000, 30000),
      jsonAudioEnd("clp_k7f3_1", 960000),
      jsonFallDetected(h1, 9.99f, true, 0),
  };

  std::vector<std::string> golden = goldenLines();
  CHECK_EQ(golden.size(), built.size());
  for (size_t i = 0; i < built.size() && i < golden.size(); i++) {
    if (built[i] != golden[i]) {
      printf("line %zu differs\n  built : %s\n  golden: %s\n", i + 1, built[i].c_str(), golden[i].c_str());
    }
    CHECK(built[i] == golden[i]);
  }
  // The server's acknowledgement.
  std::string id;
  CHECK(parseAckId("{\"type\":\"ack\",\"id\":\"k7f3-1\"}", &id));
  CHECK(id == "k7f3-1");
  CHECK(parseAckId("{\"type\":\"ack\",\"id\":\"clp_k7f3_1\"}", &id));
  CHECK(id == "clp_k7f3_1");
  CHECK(!parseAckId("{\"type\":\"error\",\"message\":\"invalid event\"}", &id));
  CHECK(!parseAckId("{\"type\":\"ack\"}", &id));
  CHECK(!parseAckId("not json", &id));

  return report("protocol");
}
```

- [ ] **Step 3: Run (it must FAIL)**

```bash
sh firmware/wristband/test/run.sh
```

Expected: FAIL to compile: `protocol.h` does not exist yet.

- [ ] **Step 4: Create `firmware/wristband/protocol.h`**

```cpp
// Builds the JSON messages the wristband sends (docs/24-api-contract-draft.md). Pure C++ (no
// hardware calls): the host tests check every message against test/golden/events.jsonl, and the
// API tests check the same file against the server's schemas, so both sides agree.
#pragma once
#include <stdint.h>
#include <stdio.h>

#include <string>

namespace nolie {

struct EventHeader {
  const char* device_id;
  const char* boot_id;
  uint32_t seq;        // per boot, starts at 1
  uint32_t device_ms;  // uptime in ms
};

/// The event id: "<boot_id>-<seq>".
inline std::string eventId(const EventHeader& h) {
  return std::string(h.boot_id) + "-" + std::to_string(h.seq);
}

namespace detail {
inline std::string head(const char* type, const EventHeader& h) {
  char buf[200];
  snprintf(buf, sizeof(buf),
           "{\"type\":\"%s\",\"id\":\"%s-%u\",\"device_id\":\"%s\",\"boot_id\":\"%s\",\"seq\":%u,\"device_ms\":%u",
           type, h.boot_id, (unsigned)h.seq, h.device_id, h.boot_id, (unsigned)h.seq, (unsigned)h.device_ms);
  return buf;
}
inline std::string ref(const std::string& incident_ref) {
  return incident_ref.empty() ? "" : ",\"incident_ref\":\"" + incident_ref + "\"";
}
}  // namespace detail

inline std::string jsonFallDetected(const EventHeader& h, float impact_g, bool strong, uint32_t free_fall_ms) {
  char tail[160];
  snprintf(tail, sizeof(tail),
           ",\"impact_g\":%.2f,\"trigger\":\"%s\",\"free_fall_ms\":%u,\"thresholds_version\":\"v2\"}",
           impact_g, strong ? "strong" : "free_fall_impact", (unsigned)free_fall_ms);
  return detail::head("fall_detected", h) + tail;
}

inline std::string jsonFallChecked(const EventHeader& h, const std::string& incident_ref, float mad_g,
                                   float gyro_median_dps, bool calm) {
  char tail[120];
  snprintf(tail, sizeof(tail), ",\"mad_g\":%.3f,\"gyro_median_dps\":%.1f,\"calm\":%s}", mad_g, gyro_median_dps,
           calm ? "true" : "false");
  return detail::head("fall_checked", h) + detail::ref(incident_ref) + tail;
}

inline std::string jsonFallConfirmed(const EventHeader& h, const std::string& incident_ref, float impact_g) {
  char tail[60];
  snprintf(tail, sizeof(tail), ",\"impact_g\":%.2f}", impact_g);
  return detail::head("fall_confirmed", h) + detail::ref(incident_ref) + tail;
}

inline std::string jsonFallCancelled(const EventHeader& h, const std::string& incident_ref) {
  return detail::head("fall_cancelled", h) + detail::ref(incident_ref) + "}";
}

inline std::string jsonSos(const EventHeader& h) { return detail::head("sos", h) + "}"; }

inline std::string jsonHeartbeat(const EventHeader& h, int battery, int wifi_rssi) {
  char tail[60];
  snprintf(tail, sizeof(tail), ",\"battery\":%d,\"wifi_rssi\":%d}", battery, wifi_rssi);
  return detail::head("heartbeat", h) + tail;
}

inline std::string jsonAudioStart(const char* device_id, const std::string& clip_id, const std::string& incident_ref,
                                  uint32_t sample_rate, uint32_t post_ms) {
  char buf[260];
  snprintf(buf, sizeof(buf),
           "{\"type\":\"audio_start\",\"device_id\":\"%s\",\"clip_id\":\"%s\"%s,\"sample_rate\":%u,\"bits\":16,"
           "\"channels\":1,\"pre_ms\":0,\"post_ms\":%u}",
           device_id, clip_id.c_str(), detail::ref(incident_ref).c_str(), (unsigned)sample_rate, (unsigned)post_ms);
  return buf;
}

inline std::string jsonAudioEnd(const std::string& clip_id, uint32_t bytes) {
  char buf[120];
  snprintf(buf, sizeof(buf), "{\"type\":\"audio_end\",\"clip_id\":\"%s\",\"bytes\":%u}", clip_id.c_str(),
           (unsigned)bytes);
  return buf;
}

/// Reads the id out of the server's `{"type":"ack","id":"..."}`. Returns false for any other message.
inline bool parseAckId(const std::string& message, std::string* id) {
  if (message.find("\"type\":\"ack\"") == std::string::npos) return false;
  const std::string key = "\"id\":\"";
  size_t start = message.find(key);
  if (start == std::string::npos) return false;
  start += key.size();
  size_t end = message.find('"', start);
  if (end == std::string::npos || end == start) return false;
  *id = message.substr(start, end - start);
  return true;
}

}  // namespace nolie
```

- [ ] **Step 5: Run**

```bash
sh firmware/wristband/test/run.sh
```

Expected: prints `detector: 28 checks, 0 failed` and `protocol: 18 checks, 0 failed`.

- [ ] **Step 6: Check the same lines against the server (needs P2)**

The server side of the contract. It reads the golden file and parses every line with `deviceMessageSchema` from `@nolie/shared`.

- [ ] **Step 7: Create `api/test/firmware-golden.test.ts`**

```ts
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { deviceMessageSchema } from "@nolie/shared";

// The firmware's host test checks that its message builder produces exactly these lines.
// Here the SAME lines go through the server's schemas, so the wristband and the server cannot drift apart.
const here = dirname(fileURLToPath(import.meta.url));
const lines = readFileSync(join(here, "../../firmware/wristband/test/golden/events.jsonl"), "utf8")
  .split("\n")
  .filter((line) => line.trim() !== "");

describe("messages the firmware builds (golden file)", () => {
  it("has the messages the firmware test expects", () => {
    expect(lines.length).toBe(9);
  });

  it.each(lines.map((line, index) => [index + 1, line] as const))("line %i is accepted by the server schema", (_index, line) => {
    const result = deviceMessageSchema.safeParse(JSON.parse(line));
    expect(result.success, line).toBe(true);
  });

  it("covers every wristband message type of stage 1", () => {
    const types = new Set(lines.map((line) => (JSON.parse(line) as { type: string }).type));
    for (const type of ["fall_detected", "fall_checked", "fall_confirmed", "fall_cancelled", "sos", "heartbeat", "audio_start", "audio_end"]) {
      expect(types.has(type), type).toBe(true);
    }
  });

  it("a fall's later events point at the first one", () => {
    const parsed = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
    const detected = parsed[0]!;
    for (const type of ["fall_checked", "fall_confirmed", "fall_cancelled", "audio_start"]) {
      const message = parsed.find((m) => m.type === type)!;
      expect(message.incident_ref, type).toBe(detected.id);
    }
  });
});
```

- [ ] **Step 8: Run**

```bash
pnpm --filter @nolie/api exec vitest run test/firmware-golden.test.ts
```

Expected: **12 tests pass**: every message the firmware builds is accepted by the server.

- [ ] **Step 9: Commit**

```bash
git add firmware/wristband/protocol.h firmware/wristband/test api/test/firmware-golden.test.ts
git commit -m "feat(firmware): message builder with a golden file checked on both sides"
```


### Task 3: The outbox (events waiting for the server's acknowledgement)

**Files:**
- Create: `firmware/wristband/outbox.h`, `firmware/wristband/test/outbox_test.cpp`

**Interfaces:**
Produces (namespace `nolie`): `OutboxEntry { id, json, heartbeat, sent, last_sent_ms }`, `class Outbox(capacity = 32)` with `push(id, json, heartbeat = false)` (returns false if something was dropped; when full drops the oldest heartbeat, else the oldest event), `ack(id)`, `nextDue(now_ms, retry_ms)`, `markSent(entry, now_ms)`, `resetSent()`, `size()`, `entries()`.

- [ ] **Step 1: Create `firmware/wristband/test/outbox_test.cpp`**

```cpp
#include "../outbox.h"
#include "check.h"

using namespace nolie;

static void test_send_once_then_retry_then_ack() {
  Outbox box;
  box.push("b-1", "{}");
  OutboxEntry* e = box.nextDue(1000, 3000);
  CHECK(e != nullptr);
  CHECK(e->id == "b-1");
  box.markSent(e, 1000);
  CHECK(box.nextDue(1500, 3000) == nullptr);   // just sent: wait for the ack
  CHECK(box.nextDue(4000, 3000) != nullptr);   // no ack after 3 s: resend
  box.ack("b-1");
  CHECK_EQ(box.size(), 0u);
  CHECK(box.nextDue(9000, 3000) == nullptr);
}

static void test_events_go_out_in_order() {
  Outbox box;
  box.push("b-1", "{1}");
  box.push("b-2", "{2}");
  OutboxEntry* first = box.nextDue(0, 3000);
  CHECK(first->id == "b-1");
  box.markSent(first, 0);
  OutboxEntry* second = box.nextDue(1, 3000);
  CHECK(second->id == "b-2");
}

static void test_a_new_connection_sends_everything_again() {
  Outbox box;
  box.push("b-1", "{}");
  box.markSent(box.nextDue(0, 3000), 0);
  CHECK(box.nextDue(10, 3000) == nullptr);
  box.resetSent();
  CHECK(box.nextDue(10, 3000) != nullptr);
}

static void test_ack_of_an_unknown_id_changes_nothing() {
  Outbox box;
  box.push("b-1", "{}");
  box.ack("nope");
  CHECK_EQ(box.size(), 1u);
}

static void test_when_full_the_oldest_heartbeat_goes_first() {
  Outbox box(3);
  box.push("b-1", "{}");
  box.push("b-2", "{}", true);   // heartbeat
  box.push("b-3", "{}");
  bool kept_all = box.push("b-4", "{}");
  CHECK(!kept_all);              // something was dropped
  CHECK_EQ(box.size(), 3u);
  CHECK(box.entries()[0].id == "b-1");
  CHECK(box.entries()[1].id == "b-3");
  CHECK(box.entries()[2].id == "b-4");
}

static void test_when_full_without_heartbeats_the_oldest_event_goes() {
  Outbox box(2);
  box.push("b-1", "{}");
  box.push("b-2", "{}");
  box.push("b-3", "{}");
  CHECK(box.entries()[0].id == "b-2");
  CHECK(box.entries()[1].id == "b-3");
}

int main() {
  test_send_once_then_retry_then_ack();
  test_events_go_out_in_order();
  test_a_new_connection_sends_everything_again();
  test_ack_of_an_unknown_id_changes_nothing();
  test_when_full_the_oldest_heartbeat_goes_first();
  test_when_full_without_heartbeats_the_oldest_event_goes();
  return report("outbox");
}
```

- [ ] **Step 2: Run (it must FAIL)**

```bash
sh firmware/wristband/test/run.sh
```

Expected: FAIL to compile: `outbox.h` does not exist yet.

- [ ] **Step 3: Create `firmware/wristband/outbox.h`**

```cpp
// The queue of events waiting for the server's acknowledgement. Pure C++ (host-tested).
// An event stays here until the server answers {"type":"ack","id":...}, and is resent on a new
// connection or after `retry_ms` without an ack. It survives Wi-Fi drops, not a reboot.
#pragma once
#include <stdint.h>

#include <string>
#include <vector>

namespace nolie {

struct OutboxEntry {
  std::string id;
  std::string json;
  bool heartbeat = false;
  bool sent = false;
  uint32_t last_sent_ms = 0;
};

class Outbox {
 public:
  explicit Outbox(size_t capacity = 32) : capacity_(capacity) {}

  /// Adds an event. When full, drops the oldest heartbeat, or else the oldest event.
  /// Returns false if something had to be dropped.
  bool push(const std::string& id, const std::string& json, bool heartbeat = false) {
    bool dropped = false;
    while (entries_.size() >= capacity_) {
      size_t victim = 0;
      for (size_t i = 0; i < entries_.size(); i++) {
        if (entries_[i].heartbeat) {
          victim = i;
          break;
        }
      }
      entries_.erase(entries_.begin() + victim);
      dropped = true;
    }
    OutboxEntry e;
    e.id = id;
    e.json = json;
    e.heartbeat = heartbeat;
    entries_.push_back(e);
    return !dropped;
  }

  /// The server acknowledged this id: forget it.
  void ack(const std::string& id) {
    for (size_t i = 0; i < entries_.size(); i++) {
      if (entries_[i].id == id) {
        entries_.erase(entries_.begin() + i);
        return;
      }
    }
  }

  /// The oldest entry that was never sent, or was sent more than `retry_ms` ago. nullptr if none.
  OutboxEntry* nextDue(uint32_t now_ms, uint32_t retry_ms) {
    for (auto& e : entries_) {
      if (!e.sent || (uint32_t)(now_ms - e.last_sent_ms) >= retry_ms) return &e;
    }
    return nullptr;
  }

  void markSent(OutboxEntry* e, uint32_t now_ms) {
    e->sent = true;
    e->last_sent_ms = now_ms;
  }

  /// A new connection: everything must be sent again.
  void resetSent() {
    for (auto& e : entries_) e.sent = false;
  }

  size_t size() const { return entries_.size(); }
  const std::vector<OutboxEntry>& entries() const { return entries_; }

 private:
  size_t capacity_;
  std::vector<OutboxEntry> entries_;
};

}  // namespace nolie
```

- [ ] **Step 4: Run**

```bash
sh firmware/wristband/test/run.sh
```

Expected: prints `outbox: 18 checks, 0 failed` and `all host tests passed`.

- [ ] **Step 5: Commit**

```bash
git add firmware/wristband/outbox.h firmware/wristband/test/outbox_test.cpp
git commit -m "feat(firmware): outbox with resend and overflow policy"
```


### Task 4: Network, clip and the main sketch

**Files:**
- Create: `firmware/wristband/config.h`, `firmware/wristband/secrets.example.h`, `firmware/wristband/net.h`, `firmware/wristband/net.cpp`, `firmware/wristband/clip.h`, `firmware/wristband/clip.cpp`, `firmware/wristband/wristband.ino`, `firmware/wristband/README.md`
- Modify: `firmware/README.md`

**Interfaces:**
Consumes: `Detector`, `DetectorEvent` (Task 1); the builders and `eventId`, `parseAckId` (Task 2); `Outbox` (Task 3).
Produces: `netBegin(boot_id)`, `netConnected()`, `netWifiRssi()`, `netEnqueueEvent(id, json, heartbeat)`, `netEnqueueStreamText(json)`, `netEnqueueStreamBytes(data, length)`; `clipBegin(boot_id)`, `clipStart(incident_ref)`, `clipRecording()`; the sketch itself. There are no automated tests for this task (it needs the hardware): the compile is the check here, and Tasks 5 and 6 verify the behaviour.

- [ ] **Step 1: Install the WebSockets library**

The network code uses `WebSocketsClient` from the **WebSockets** library by Markus Sattler (version 2.x for ESP32). The `M5Unified` library is already installed.

- [ ] **Step 2: Run**

```bash
arduino-cli lib install "WebSockets"
```

Expected: installed, or already installed.

- [ ] **Step 3: Create `firmware/wristband/config.h`**

```cpp
// Settings of the wristband firmware. Wi-Fi and server details live in secrets.h (git-ignored):
// copy secrets.example.h to secrets.h and fill it in.
#pragma once
#include <stdint.h>

#include "secrets.h"  // WIFI_SSID, WIFI_PASSWORD, SERVER_HOST, SERVER_PORT, DEVICE_ID, DEVICE_TOKEN

constexpr uint32_t CLIP_SECONDS = 30;          // audio recorded after an impact (docs/24, decision D11)
constexpr uint32_t CLIP_SAMPLE_RATE = 16000;   // 16-bit mono: about 960 KB for 30 s
constexpr uint32_t CANCEL_MS = 20000;          // time the person has to cancel the alarm
constexpr uint32_t SOS_HOLD_MS = 1500;         // hold button A this long for SOS
constexpr uint32_t HEARTBEAT_MS = 60000;       // battery and Wi-Fi report
constexpr uint32_t ACK_RETRY_MS = 3000;        // resend an event if the server has not acknowledged it
constexpr uint32_t LOOP_DELAY_MS = 8;          // about 100 samples per second

// The alarm beeps and the microphone may not work together on this board (spike S0 finds out).
// NOTE: clip.cpp always turns the speaker off while a clip records, so beeps are silent whenever Wi-Fi is up;
// this flag only skips tone() and is cosmetic for now. The real decision is open (tied to spike S0).
#ifndef PAUSE_BEEPS_WHILE_RECORDING
#define PAUSE_BEEPS_WHILE_RECORDING 1
#endif

// 1 = accept "SIM_FALL" and "SIM_SOS" on the USB serial port, for bench tests from the Mac.
#ifndef ENABLE_SERIAL_SIM
#define ENABLE_SERIAL_SIM 0
#endif
```

- [ ] **Step 4: Create `firmware/wristband/secrets.example.h`**

```cpp
// Copy this file to secrets.h (git-ignored) and fill it in. Never commit secrets.h.
#pragma once
#define WIFI_SSID "your-wifi-name"          // must be a 2.4 GHz network
#define WIFI_PASSWORD "your-wifi-password"
#define SERVER_HOST "192.168.0.10"          // the Mac running the API, on the same Wi-Fi
#define SERVER_PORT 4000
#define DEVICE_ID "wristband-001"
#define DEVICE_TOKEN "wristband-001-demo-token"
```

- [ ] **Step 5: Create `firmware/wristband/net.h`**

```cpp
// Network side of the wristband: Wi-Fi, the WebSocket to the server, the outbox with resend, and
// the audio stream. Runs in its own FreeRTOS task so reading the sensor is never blocked.
#pragma once
#include <stddef.h>
#include <stdint.h>

#include <string>

namespace nolie {

/// Starts the network task. `boot_id` identifies this boot in event ids.
void netBegin(const char* boot_id);

/// True while the WebSocket to the server is open.
bool netConnected();

/// Wi-Fi signal in dBm (0 if not connected).
int netWifiRssi();

/// Queues an event for delivery. It is resent until the server acknowledges `id`. Thread-safe.
void netEnqueueEvent(const std::string& id, const std::string& json, bool heartbeat);

/// Queues a control message of the audio stream (audio_start / audio_end), in order with the audio frames.
/// Returns false if the stream queue is full (the item was dropped).
bool netEnqueueStreamText(const std::string& json);

/// Queues raw audio bytes (at most 4096 per call), in order with the control messages.
/// Returns false if the stream queue is full (the bytes were dropped).
bool netEnqueueStreamBytes(const uint8_t* data, size_t length);

}  // namespace nolie
```

- [ ] **Step 6: Create `firmware/wristband/net.cpp`**

```cpp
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
char authHeader[160];

void onWsEvent(WStype_t type, uint8_t* payload, size_t length) {
  switch (type) {
    case WStype_CONNECTED:
      connected = true;
      xSemaphoreTake(outboxLock, portMAX_DELAY);
      outbox.resetSent();  // everything not acknowledged goes out again on the new connection
      xSemaphoreGive(outboxLock);
      Serial.println("ws: connected");
      break;
    case WStype_DISCONNECTED:
      connected = false;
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
        if (item.is_text) ws.sendTXT((const char*)item.data, item.length);
        else ws.sendBIN(item.data, item.length);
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

int netWifiRssi() { return WiFi.status() == WL_CONNECTED ? WiFi.RSSI() : 0; }

void netEnqueueEvent(const std::string& id, const std::string& json, bool heartbeat) {
  xSemaphoreTake(outboxLock, portMAX_DELAY);
  outbox.push(id, json, heartbeat);
  xSemaphoreGive(outboxLock);
}

bool netEnqueueStreamText(const std::string& json) {
  return enqueueStream(true, (const uint8_t*)json.c_str(), json.size());
}

bool netEnqueueStreamBytes(const uint8_t* data, size_t length) { return enqueueStream(false, data, length); }

}  // namespace nolie
```

- [ ] **Step 7: Create `firmware/wristband/clip.h`**

```cpp
// Records the 30 seconds that follow an impact and streams them to the server while recording.
#pragma once
#include <string>

namespace nolie {

/// Starts the clip task. Call once, after M5.begin().
void clipBegin(const char* boot_id);

/// Starts recording for the fall whose `fall_detected` event id is `incident_ref`.
/// Ignored if a clip is already being recorded, or if there is no connection to stream to.
void clipStart(const std::string& incident_ref);

/// True while the microphone is recording a clip.
bool clipRecording();

}  // namespace nolie
```

- [ ] **Step 8: Create `firmware/wristband/clip.cpp`**

```cpp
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

  netEnqueueStreamText(jsonAudioStart(DEVICE_ID, clipId, incidentRef, CLIP_SAMPLE_RATE, CLIP_SECONDS * 1000));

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

  netEnqueueStreamText(jsonAudioEnd(clipId, bytesSent));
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
```

- [ ] **Step 9: Create `firmware/wristband/wristband.ino`**

```cpp
// Nolie wristband, stage 1 (docs/superpowers/specs/2026-11-19-fall-incident-system-design.md).
//
// The detector (detector.h) and the local alarm work as they did in the calibrated v2 firmware.
// New: every step is also SENT to the server (net.h, protocol.h) and the 30 s after an impact are
// recorded and streamed (clip.h).
//
// Buttons: A (front) cancels the alarm; hold A for 1.5 s = SOS. B (right side) simulates a fall.
// Optional: with ENABLE_SERIAL_SIM=1, the serial commands SIM_FALL and SIM_SOS do the same.

#include <M5Unified.h>
#include <esp_system.h>

#include "clip.h"
#include "config.h"
#include "detector.h"
#include "net.h"
#include "protocol.h"

using namespace nolie;

enum class Mode { MONITOR, CHECKING, ALARM, SENT };

static Mode mode = Mode::MONITOR;
static uint32_t modeSince = 0;
static Detector detector;

static char bootId[12];
static uint32_t seq = 0;

static std::string incidentRef;  // id of the fall_detected event of the current fall
static float impactG = 0;
static char sentReason[12] = "";

static uint32_t lastBeep = 0;
static uint32_t lastDraw = 0;
static uint32_t lastHeartbeat = 0;

static EventHeader nextHeader() {
  seq++;
  return EventHeader{DEVICE_ID, bootId, seq, (uint32_t)millis()};
}

static void emit(const EventHeader& h, const std::string& json, bool heartbeat = false) {
  netEnqueueEvent(eventId(h), json, heartbeat);
  Serial.println(json.c_str());
}

static void setMode(Mode next) {
  mode = next;
  modeSince = millis();
  lastDraw = 0;
  M5.Display.fillScreen(TFT_BLACK);
}

static void beep(int freq, int ms) {
#if PAUSE_BEEPS_WHILE_RECORDING
  if (clipRecording()) return;
#endif
  M5.Speaker.tone(freq, ms);
}

// ---- what happens when a fall is sensed ----------------------------------------------------

static void onImpact(float g, bool strong, uint32_t freeFallMs) {
  impactG = g;
  EventHeader h = nextHeader();
  incidentRef = eventId(h);
  emit(h, jsonFallDetected(h, g, strong, freeFallMs));
  clipStart(incidentRef);  // 30 s of audio, streamed while recording
  setMode(Mode::CHECKING);
}

static void onChecked(float mad, float gyroMedian, bool calm) {
  EventHeader h = nextHeader();
  emit(h, jsonFallChecked(h, incidentRef, mad, gyroMedian, calm));
  if (calm) {
    setMode(Mode::ALARM);
    beep(2000, 200);
  } else {
    detector.reset();
    setMode(Mode::MONITOR);
  }
}

static void sendSos() {
  EventHeader h = nextHeader();
  emit(h, jsonSos(h));
  impactG = 0;
  snprintf(sentReason, sizeof(sentReason), "SOS");
  beep(1500, 800);
  setMode(Mode::SENT);
}

// A pretend fall for demos and bench tests: same path as a real one.
static void simulateFall() {
  Serial.println("SIMULACAO de queda");
  onImpact(9.99f, true, 0);
  onChecked(0.009f, 3.0f, true);
}

// ---- screens -------------------------------------------------------------------------------

static void drawMonitor(float mag) {
  if (millis() - lastDraw < 250) return;
  lastDraw = millis();
  auto& d = M5.Display;
  d.setTextSize(2);
  d.setCursor(0, 0);
  d.setTextColor(TFT_GREEN, TFT_BLACK);
  d.println("MONITORANDO    ");
  d.setTextColor(TFT_WHITE, TFT_BLACK);
  d.printf("|a| %4.2f g   \n", mag);
  d.printf("Bateria %3d%%  \n", (int)M5.Power.getBatteryLevel());
  d.setTextColor(netConnected() ? TFT_GREEN : TFT_ORANGE, TFT_BLACK);
  d.println(netConnected() ? "online     " : "sem rede   ");
  d.setTextSize(1);
  d.setTextColor(TFT_DARKGREY, TFT_BLACK);
  d.println("A (segurar): SOS   B: simular");
}

static void drawChecking() {
  if (millis() - lastDraw < 300) return;
  lastDraw = millis();
  M5.Display.setTextSize(2);
  M5.Display.setCursor(0, 0);
  M5.Display.setTextColor(TFT_YELLOW, TFT_BLACK);
  M5.Display.println("Impacto!");
  M5.Display.println("Conferindo...");
}

static void drawAlarm() {
  uint32_t elapsed = millis() - modeSince;
  int left = elapsed >= CANCEL_MS ? 0 : (CANCEL_MS - elapsed + 999) / 1000;
  if (millis() - lastDraw < 200) return;
  lastDraw = millis();
  auto& d = M5.Display;
  bool flash = (millis() / 400) % 2;
  uint16_t bg = flash ? TFT_RED : TFT_MAROON;
  d.fillScreen(bg);
  d.setTextColor(TFT_WHITE, bg);
  d.setTextSize(2);
  d.setCursor(4, 8);
  d.println("QUEDA DETECTADA");
  d.setTextSize(4);
  d.setCursor(90, 50);
  d.printf("%d", left);
  d.setTextSize(2);
  d.setCursor(4, 105);
  d.println("A: estou bem");
}

static void drawSent() {
  if (millis() - lastDraw < 500) return;
  lastDraw = millis();
  auto& d = M5.Display;
  d.setTextSize(2);
  d.setCursor(0, 0);
  d.setTextColor(TFT_RED, TFT_BLACK);
  d.println("ALERTA ENVIADO");
  d.setTextColor(TFT_WHITE, TFT_BLACK);
  d.printf("Motivo: %s\n", sentReason);
  d.setTextColor(netConnected() ? TFT_GREEN : TFT_ORANGE, TFT_BLACK);
  d.println(netConnected() ? "online" : "sem rede (na fila)");
  d.setTextSize(1);
  d.setTextColor(TFT_DARKGREY, TFT_BLACK);
  d.println("\nA: voltar a monitorar");
}

// ---- setup and loop ------------------------------------------------------------------------

void setup() {
  auto cfg = M5.config();
  M5.begin(cfg);
  Serial.begin(115200);
  M5.Display.setRotation(1);
  M5.Speaker.setVolume(200);

  if (!M5.Imu.isEnabled()) {
    M5.Display.setTextColor(TFT_RED, TFT_BLACK);
    M5.Display.println("IMU nao encontrado");
    Serial.println("ERRO: IMU nao encontrado");
    while (true) delay(1000);
  }

  snprintf(bootId, sizeof(bootId), "%08lx", (unsigned long)esp_random());
  netBegin(bootId);
  clipBegin(bootId);

  Serial.printf("Nolie pulseira iniciada, boot %s\n", bootId);
  beep(1000, 100);
  setMode(Mode::MONITOR);
}

#if ENABLE_SERIAL_SIM
static void readSerialCommands() {
  static String line;
  while (Serial.available()) {
    char c = (char)Serial.read();
    if (c == '\n' || c == '\r') {
      line.trim();
      if (line == "SIM_FALL" && mode == Mode::MONITOR) simulateFall();
      else if (line == "SIM_SOS" && mode == Mode::MONITOR) sendSos();
      line = "";
    } else if (line.length() < 32) {
      line += c;
    }
  }
}
#endif

void loop() {
  M5.update();
  uint32_t now = millis();

  float ax, ay, az, gx = 0, gy = 0, gz = 0;
  if (!M5.Imu.getAccel(&ax, &ay, &az)) {
    delay(LOOP_DELAY_MS);
    return;
  }
  M5.Imu.getGyro(&gx, &gy, &gz);
  float mag = sqrtf(ax * ax + ay * ay + az * az);
  float gyro = sqrtf(gx * gx + gy * gy + gz * gz);

  // Heartbeat: battery and Wi-Fi, so the dashboard knows the wristband is alive.
  if (now - lastHeartbeat >= HEARTBEAT_MS) {
    lastHeartbeat = now;
    EventHeader h = nextHeader();
    emit(h, jsonHeartbeat(h, (int)M5.Power.getBatteryLevel(), netWifiRssi()), true);
  }

#if ENABLE_SERIAL_SIM
  readSerialCommands();
#endif

  switch (mode) {
    case Mode::MONITOR:
    case Mode::CHECKING: {
      DetectorEvent e = detector.feed(now, mag, gyro);
      if (e.kind == DetectorEventKind::Impact) {
        onImpact(e.impact_g, e.strong, e.free_fall_ms);
      } else if (e.kind == DetectorEventKind::Checked) {
        onChecked(e.mad_g, e.gyro_median_dps, e.calm);
      }
      if (mode == Mode::MONITOR) {
        if (M5.BtnA.pressedFor(SOS_HOLD_MS)) sendSos();
        else if (M5.BtnB.wasPressed()) simulateFall();
        else drawMonitor(mag);
      } else if (mode == Mode::CHECKING) {
        drawChecking();
      }
      break;
    }

    case Mode::ALARM:
      if (now - lastBeep > 500) {
        lastBeep = now;
        beep(2200, 250);
      }
      drawAlarm();
      if (M5.BtnA.wasPressed()) {
        EventHeader h = nextHeader();
        emit(h, jsonFallCancelled(h, incidentRef));
        beep(1200, 150);
        detector.reset();
        setMode(Mode::MONITOR);
      } else if (now - modeSince >= CANCEL_MS) {
        EventHeader h = nextHeader();
        emit(h, jsonFallConfirmed(h, incidentRef, impactG));
        snprintf(sentReason, sizeof(sentReason), "QUEDA");
        beep(1500, 800);
        setMode(Mode::SENT);
      }
      break;

    case Mode::SENT:
      drawSent();
      if (M5.BtnA.wasPressed()) {
        detector.reset();
        setMode(Mode::MONITOR);
      }
      break;
  }

  delay(LOOP_DELAY_MS);
}
```

- [ ] **Step 10: Create `firmware/wristband/README.md`**

````markdown
# firmware/wristband

The program that runs inside the wristband (M5StickC Plus2). Stage 1: the calibrated fall detector (v2), the
local alarm, and everything sent to the server (docs/superpowers/specs/2026-11-19-fall-incident-system-design.md).

| File | What |
|---|---|
| `wristband.ino` | `setup()` and `loop()`: sensor, alarm, screens, buttons |
| `detector.h/.cpp` | The detector v2 logic, with no hardware calls (tested on the Mac) |
| `protocol.h` | Builds the JSON messages and reads the server's acknowledgement (tested on the Mac) |
| `outbox.h` | The queue of events waiting for the server's acknowledgement (tested on the Mac) |
| `net.h/.cpp` | Wi-Fi, the WebSocket and the audio stream, in a separate FreeRTOS task |
| `clip.h/.cpp` | Records the 30 s after an impact and streams them while recording |
| `config.h` | Constants and two switches (below) |
| `secrets.example.h` | Copy to `secrets.h` (git-ignored) and fill in Wi-Fi, server and device id |
| `test/` | Host tests (`sh test/run.sh`) and the golden message file shared with the API tests |

## Test on the Mac (no hardware)

```bash
sh firmware/wristband/test/run.sh
```

## Build and flash

One-time setup: Arduino CLI with the ESP32 core, the `M5Unified` and `WebSockets` libraries (see docs/02-wristband-hardware.md).
On an Apple Silicon Mac the Arduino CLI needs Rosetta 2.

```bash
cp firmware/wristband/secrets.example.h firmware/wristband/secrets.h
```

Edit `secrets.h` (the Wi-Fi must be 2.4 GHz and the server address must be the Mac's address on that network). Then:

```bash
arduino-cli compile --fqbn esp32:esp32:m5stack_stickc_plus2 firmware/wristband
```

```bash
ls /dev/cu.usbserial-*
```

```bash
arduino-cli upload -p /dev/cu.usbserial-XXXX --fqbn esp32:esp32:m5stack_stickc_plus2 firmware/wristband
```

Flashing replaces whatever program was on the wristband. The USB cable must carry data.

## Two switches (`config.h`)

- `PAUSE_BEEPS_WHILE_RECORDING` (default `1`): currently cosmetic. The firmware always switches the speaker off while a clip records, so alarm beeps are silent whenever Wi-Fi is up and a clip records; the flag does not change that. The real decision is open and tied to spike S0. Offline, the local alarm works fully.
- `ENABLE_SERIAL_SIM` (default `0`): accept `SIM_FALL` and `SIM_SOS` on the USB serial port, for bench tests. Build with it on, without editing the file:

```bash
arduino-cli compile --fqbn esp32:esp32:m5stack_stickc_plus2 --build-property "compiler.cpp.extra_flags=-DENABLE_SERIAL_SIM=1" firmware/wristband
```

(Use `compiler.cpp.extra_flags`, not `build.extra_flags`: the latter replaces the board's own flags and the build fails.)

## Bench test

With the server running and the wristband flashed with `ENABLE_SERIAL_SIM=1`:

```bash
python3 firmware/tools/bench.py --port /dev/cu.usbserial-XXXX --api http://127.0.0.1:4000
```

It sends `SIM_FALL` over USB and waits for the new incident on the server.

## Secrets

`secrets.h` is git-ignored. Never commit it, and never paste its contents in chat.
````

- [ ] **Step 11: Edit `firmware/README.md`**

Replace this exact text:

```markdown
**Current state:** the working firmware (calibrated fall detector v2, a data recorder and a sensor test) lives in `pulseira-queda/` on Eric's machine and has **not been moved here yet**.
```

with:

```markdown
**Current state:** the stage 1 firmware is in [`wristband/`](wristband/README.md) (calibrated detector v2, local alarm, events and the 30 s clip sent to the server). The older sketches (`fall_detector`, a data recorder, a sensor test) stay in `pulseira-queda/` on Eric's machine as a fallback.
```

- [ ] **Step 12: Run**

```bash
cp firmware/wristband/secrets.example.h firmware/wristband/secrets.h
arduino-cli compile --fqbn esp32:esp32:m5stack_stickc_plus2 firmware/wristband
```

Expected: ends with `Sketch uses ... bytes (39%) of program storage space` and `Global variables use ... bytes (22%)` (the percentages may differ by a point or two).

- [ ] **Step 13: Run**

```bash
arduino-cli compile --fqbn esp32:esp32:m5stack_stickc_plus2 --build-property "compiler.cpp.extra_flags=-DENABLE_SERIAL_SIM=1 -DPAUSE_BEEPS_WHILE_RECORDING=0" firmware/wristband
```

Expected: it also builds with the serial simulation on and the beeps not paused (use `compiler.cpp.extra_flags`; `build.extra_flags` would replace the board's own flags and fail).

- [ ] **Step 14: Make sure the secrets file is not tracked**

`secrets.h` was copied from the example only to compile. It is covered by `.gitignore` (`secrets.h`). In the real repository run:

```bash
git check-ignore -v firmware/wristband/secrets.h
git status --short firmware
```

The first prints the ignore rule and `secrets.h` must **not** appear in the second. Edit `secrets.h` with the real Wi-Fi and server address only when you flash.

- [ ] **Step 15: Commit**

```bash
git add firmware/wristband/config.h firmware/wristband/secrets.example.h firmware/wristband/net.h firmware/wristband/net.cpp firmware/wristband/clip.h firmware/wristband/clip.cpp firmware/wristband/wristband.ino firmware/wristband/README.md firmware/README.md
git commit -m "feat(firmware): network, outbox delivery and 30 s clip streaming in the stage 1 sketch"
```


### Task 5: Bench script (trigger a fall over USB and check the server)

**Files:**
- Create: `firmware/tools/bench.py`

**Interfaces:**
Produces: `python3 firmware/tools/bench.py --port <serial> --api <url>` (sends `SIM_FALL`, waits for a new incident) and `--no-serial` (only waits). Python standard library only.

- [ ] **Step 1: Create `firmware/tools/bench.py`**

```python
#!/usr/bin/env python3
"""Bench test: trigger a fall on the real wristband over USB and check that the incident reaches the server.

Build the firmware with ENABLE_SERIAL_SIM=1 first (see firmware/wristband/README.md). Only the Python
standard library is used.

  python3 firmware/tools/bench.py --port /dev/cu.usbserial-XXXX --api http://127.0.0.1:4000
  python3 firmware/tools/bench.py --no-serial --api http://127.0.0.1:4000     # just wait for a new incident

Options: --person person_seu_jose  --timeout 40  --command SIM_FALL   (a DEMO_TOKEN is read from the environment)
Exit code 0 when a NEW incident appears within the timeout, 1 otherwise.
"""
import argparse
import json
import os
import sys
import time
import urllib.request


def incidents(api, person, token):
    request = urllib.request.Request(f"{api}/api/persons/{person}/incidents?status=all&limit=50")
    if token:
        request.add_header("Authorization", f"Bearer {token}")
    with urllib.request.urlopen(request, timeout=5) as response:
        return json.load(response)["incidents"]


def send_serial_command(port, command):
    import termios

    fd = os.open(port, os.O_RDWR | os.O_NOCTTY)
    try:
        attrs = termios.tcgetattr(fd)
        attrs[4] = attrs[5] = termios.B115200
        attrs[2] = (attrs[2] & ~termios.CSIZE) | termios.CS8 | termios.CLOCAL | termios.CREAD
        attrs[0] = attrs[1] = attrs[3] = 0
        termios.tcsetattr(fd, termios.TCSANOW, attrs)
        time.sleep(0.2)
        os.write(fd, (command + "\n").encode())
    finally:
        os.close(fd)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--api", default="http://127.0.0.1:4000")
    parser.add_argument("--person", default="person_seu_jose")
    parser.add_argument("--port", help="serial port of the wristband, for example /dev/cu.usbserial-XXXX")
    parser.add_argument("--command", default="SIM_FALL")
    parser.add_argument("--timeout", type=float, default=40)
    parser.add_argument("--no-serial", action="store_true", help="do not send a command, only wait for a new incident")
    args = parser.parse_args()

    token = os.environ.get("DEMO_TOKEN")
    before = {i["id"] for i in incidents(args.api, args.person, token)}
    print(f"{len(before)} incident(s) before")

    if not args.no_serial:
        if not args.port:
            sys.exit("--port is required unless --no-serial is given")
        send_serial_command(args.port, args.command)
        print(f"sent {args.command} to {args.port}")

    deadline = time.time() + args.timeout
    while time.time() < deadline:
        for incident in incidents(args.api, args.person, token):
            if incident["id"] in before:
                continue
            kinds = [t["kind"] for t in incident["timeline"]]
            clip = incident.get("clip")
            print(f"new incident found: status={incident['status']} type={incident['type']}")
            print("timeline:", ", ".join(kinds))
            print("clip:", f"{clip['seconds']:.1f} s at {clip['url']}" if clip else "none yet")
            return 0
        time.sleep(0.5)
    print("no new incident before the timeout")
    return 1


if __name__ == "__main__":
    sys.exit(main())
```

- [ ] **Step 2: Run**

```bash
python3 -I -c "import ast,sys; ast.parse(open('firmware/tools/bench.py').read()); print('syntax ok')"
```

Expected: prints `syntax ok`.

- [ ] **Step 3: Run**

```bash
(cd api && PORT=4015 HOST=127.0.0.1 CLIPS_DIR= npx tsx src/server.ts > /tmp/nolie-p3.log 2>&1 &)
sleep 4
(python3 firmware/tools/bench.py --no-serial --api http://127.0.0.1:4015 --timeout 15 > /tmp/nolie-bench.out 2>&1 &)
sleep 1
(cd api && npx tsx tools/fake-wristband.ts confirmed --clip-seconds 1 --url ws://127.0.0.1:4015/ws/device)
sleep 3
cat /tmp/nolie-bench.out
kill $(lsof -ti tcp:4015); rm -f /tmp/nolie-p3.log /tmp/nolie-bench.out
```

Expected: the script (in `--no-serial` mode, with the fake wristband playing the part of the real one) prints `new incident found: status=escalating type=fall`, the timeline and `clip: 1.0 s at /api/clips/...`.

- [ ] **Step 4: Commit**

```bash
git add firmware/tools/bench.py
git commit -m "feat(firmware): bench script to trigger a fall over USB and check the server"
```


### Task 6: Verify on the wristband (manual)

**Files:**
- Create: `docs/superpowers/spikes/2026-11-19-p3-device-verification.md` (your results)

**Interfaces:**
Consumes: the flashed wristband and the server from P2 and P4. Produces: the written result of the on-device checks.

- [ ] **Step 1: Flash and run the checks**

Prepare (once): start the server on the Mac, bound to the network, and note the Mac's address on the Wi-Fi.

```bash
ipconfig getifaddr en0
```

```bash
HOST=0.0.0.0 pnpm dev:api
```

Put that address in `firmware/wristband/secrets.h` as `SERVER_HOST` (and your 2.4 GHz network in `WIFI_SSID` / `WIFI_PASSWORD`), then build with the serial simulation on and flash:

```bash
cd firmware/wristband && arduino-cli compile --fqbn esp32:esp32:m5stack_stickc_plus2 --build-property "compiler.cpp.extra_flags=-DENABLE_SERIAL_SIM=1" . && cd ../..
```

```bash
ls /dev/cu.usbserial-*
```

```bash
arduino-cli upload -p /dev/cu.usbserial-XXXX --fqbn esp32:esp32:m5stack_stickc_plus2 firmware/wristband
```

```bash
arduino-cli monitor -p /dev/cu.usbserial-XXXX -c baudrate=115200
```

Use a firm USB data cable. If the serial monitor is open, close it before the next upload.

Then go through this table. Mark each row as passed or write what happened instead; a row that fails is a finding, not something to hide.

| # | Do | Expect |
|---|---|---|
| 1 | Power on, wait 10 s | The serial monitor shows `wifi: connecting`, then `ws: connected`. The screen shows `MONITORANDO` and `online` in green |
| 2 | `curl -s http://127.0.0.1:4000/api/persons/person_seu_jose/status` after one minute | `device.online` is `true` and `battery` has a number (the first heartbeat goes out after 60 s) |
| 3 | Press button B (simulate) and do not touch anything | The screen goes red with the 20 s countdown. After 20 s it shows `ALERTA ENVIADO`. The incident appears: `curl .../incidents` shows `escalating` with `sensor_trace.impact_g` 9.99 |
| 4 | Look at that incident's `clip` | `clip.seconds` is about 30 (allow a second or two less if frames were dropped; the serial monitor prints `chunks dropped`). Open `http://127.0.0.1:4000` plus `clip.url` and listen: you hear the room |
| 5 | Press B again and press A during the countdown | The incident ends as `cancelled`; no escalation starts |
| 6 | Hold A for 1.5 s | An `sos` incident appears and escalates |
| 7 | With the serial-sim build: `python3 firmware/tools/bench.py --port /dev/cu.usbserial-XXXX --api http://127.0.0.1:4000` | It prints `new incident found` with the clip |
| 8 | Stop the server, press B and wait 25 s, then start the server again | The wristband beeps and counts down while offline (screen shows `sem rede`). After the server is back, the incident arrives (events waited in the outbox). There is **no clip** for that fall |
| 9 | Strap the wristband on, drop your wrist onto a mattress or cushions (soft surface, someone watching) and stay still for 4 s | The real detector fires: `fall_detected` then `fall_checked` with `calm: true`, the alarm starts. Note the `impact_g` printed |
| 10 | Tap the wristband and knock it on a table | No incident (taps reached 6.9 g in the calibration recording and must not trigger) |

- [ ] **Step 2: Write the results down**

Create `docs/superpowers/spikes/2026-11-19-p3-device-verification.md` with the table above filled in (one line per row: passed, or what you saw), the date, the `impact_g` of the real drop and the number of chunks dropped in the clip. If row 4 shows much less than 30 s, or the screen freezes while recording, say so: it points to the memory and processor load that the spec lists as risks, and the fix belongs in a new, small plan.

- [ ] **Step 3: Commit**

```bash
git add docs/superpowers/spikes/2026-11-19-p3-device-verification.md
git commit -m "docs(firmware): on-device verification results for stage 1"
```
