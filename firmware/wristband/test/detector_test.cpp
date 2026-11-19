// Host tests for the detector (no hardware). Run with test/run.sh.
#include <stdio.h>
#include <vector>

#include "../detector.h"
#include "check.h"

using namespace nolie;

// Test driver: feeds samples at 100 Hz (10 ms apart) and records every event that is not None.
// Stops a test with a FAIL (instead of crashing) when a pointer it needs is null.
#define NEED(p)             \
  do {                      \
    CHECK((p) != nullptr);  \
    if (!(p)) return;       \
  } while (0)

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
  NEED(impact);
  CHECK(impact->strong);
  CHECK_NEAR(impact->impact_g, 8.0f, 0.001f);
  CHECK_EQ(impact->t_ms, spike_t);
  CHECK_EQ(f.count(DetectorEventKind::Checked), 1);
  const DetectorEvent* checked = f.first(DetectorEventKind::Checked);
  NEED(checked);
  CHECK(checked->calm);
  CHECK(checked->mad_g < 0.01f);
  // The check ends 1 s (settle) + 2 s (window) after the impact, to the sample.
  CHECK_EQ(checked->t_ms, spike_t + 3000);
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
  NEED(impact);
  CHECK(!impact->strong);
  CHECK_EQ(impact->free_fall_ms, 200u);  // 20 samples x 10 ms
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
  NEED(checked);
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
  NEED(checked);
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

// ---- Edges of the trigger (safety-critical: the calibration recording was lost, these are the net) ----

// Free fall of `ff_samples` samples at `ff_mag`, `gap_samples` of rest, then one impact sample.
static Feed& freefall_then_impact(Feed& f, int ff_samples, float ff_mag, int gap_samples, float impact_g) {
  f.rest(1000);
  f.rest(ff_samples * 10, ff_mag, 10.0f);
  f.rest(gap_samples * 10);
  f.sample(impact_g);
  f.rest(4000);
  return f;
}

static void test_free_fall_boundary_150_ms() {
  {
    Detector d;
    Feed f(d);
    freefall_then_impact(f, 15, 0.2f, 0, 5.5f);  // exactly 150 ms
    CHECK_EQ(f.count(DetectorEventKind::Impact), 1);
    const DetectorEvent* impact = f.first(DetectorEventKind::Impact);
    NEED(impact);
    CHECK_EQ(impact->free_fall_ms, 150u);
    CHECK(!impact->strong);
  }
  {
    Detector d;
    Feed f(d);
    freefall_then_impact(f, 14, 0.2f, 0, 5.5f);  // 140 ms
    CHECK_EQ(f.events.size(), 0u);
  }
}

static void test_free_fall_limit_is_strictly_below_0_60_g() {
  {
    Detector d;
    Feed f(d);
    freefall_then_impact(f, 15, 0.59f, 0, 5.5f);  // 0.59 g is free fall
    CHECK_EQ(f.count(DetectorEventKind::Impact), 1);
  }
  {
    Detector d;
    Feed f(d);
    freefall_then_impact(f, 15, 0.60f, 0, 5.5f);  // 0.60 g is not
    CHECK_EQ(f.events.size(), 0u);
  }
}

static void test_free_fall_lookback_is_600_ms() {
  {
    // 15 low samples; the first one is exactly 600 ms before the impact: still counted.
    Detector d;
    Feed f(d);
    freefall_then_impact(f, 15, 0.2f, 45, 5.5f);
    CHECK_EQ(f.count(DetectorEventKind::Impact), 1);
    const DetectorEvent* impact = f.first(DetectorEventKind::Impact);
    NEED(impact);
    CHECK_EQ(impact->free_fall_ms, 150u);
  }
  {
    // One sample later the first low sample is 610 ms back: only 140 ms left, no trigger.
    Detector d;
    Feed f(d);
    freefall_then_impact(f, 15, 0.2f, 46, 5.5f);
    CHECK_EQ(f.events.size(), 0u);
  }
  {
    // Free fall that ended more than 600 ms before the impact is ignored.
    Detector d;
    Feed f(d);
    freefall_then_impact(f, 20, 0.2f, 60, 5.5f);
    CHECK_EQ(f.events.size(), 0u);
  }
}

static void test_soft_impact_threshold_is_5_g() {
  {
    Detector d;
    Feed f(d);
    freefall_then_impact(f, 20, 0.2f, 0, 5.0f);  // exactly the limit triggers
    CHECK_EQ(f.count(DetectorEventKind::Impact), 1);
  }
  {
    Detector d;
    Feed f(d);
    freefall_then_impact(f, 20, 0.2f, 0, 4.99f);  // just under does not
    CHECK_EQ(f.events.size(), 0u);
  }
}

static void test_soft_path_still_works_after_the_ring_wrapped() {
  Detector d;
  Feed f(d);
  f.rest(3000);  // 300 samples: the 128-entry ring has wrapped more than twice
  f.rest(200, 0.2f, 10.0f);
  f.sample(5.5f);
  f.rest(4000);
  CHECK_EQ(f.count(DetectorEventKind::Impact), 1);
  const DetectorEvent* impact = f.first(DetectorEventKind::Impact);
  NEED(impact);
  CHECK(!impact->strong);
  CHECK_EQ(impact->free_fall_ms, 200u);
}

// Strong impact, 1 s settle at rest, then a 2 s check with constant `mag` and `gyro`.
// Returns the Checked event (kind None if it never came).
static DetectorEvent run_check(const DetectorConfig& cfg, float mag, float gyro) {
  Detector d(cfg);
  Feed f(d);
  f.rest(1000);
  f.sample(8.0f);
  f.rest(1000);
  f.rest(2000, mag, gyro);
  const DetectorEvent* checked = f.first(DetectorEventKind::Checked);
  return checked ? *checked : DetectorEvent();
}

static void test_calm_needs_both_low_movement_and_low_gyro() {
  DetectorConfig cfg;
  DetectorEvent e = run_check(cfg, 1.0f, 3.0f);  // both low
  CHECK(e.kind == DetectorEventKind::Checked);
  CHECK(e.calm);
  e = run_check(cfg, 1.5f, 3.0f);  // high MAD, low gyro
  CHECK(e.kind == DetectorEventKind::Checked);
  CHECK(!e.calm);
  e = run_check(cfg, 1.0f, 400.0f);  // low MAD, high gyro
  CHECK(e.kind == DetectorEventKind::Checked);
  CHECK(!e.calm);
}

static void test_calm_edges_are_strict() {
  DetectorConfig cfg;
  DetectorEvent e = run_check(cfg, 1.29f, 3.0f);  // MAD just under 0.30
  CHECK(e.kind == DetectorEventKind::Checked);
  CHECK(e.calm);
  e = run_check(cfg, 1.31f, 3.0f);  // just over
  CHECK(!e.calm);

  // MAD exactly at the limit (0.25 is exact in float): not calm, because the test is strict.
  DetectorConfig tight;
  tight.active_mad_g = 0.25f;
  e = run_check(tight, 1.25f, 3.0f);
  CHECK_NEAR(e.mad_g, 0.25f, 1e-6);
  CHECK(!e.calm);
  e = run_check(tight, 1.249f, 3.0f);
  CHECK(e.calm);

  // Gyro median exactly 250: not calm; just under: calm.
  e = run_check(cfg, 1.0f, 250.0f);
  CHECK_NEAR(e.gyro_median_dps, 250.0f, 1e-6);
  CHECK(!e.calm);
  e = run_check(cfg, 1.0f, 249.9f);
  CHECK(e.calm);
}

static void test_motion_during_settle_is_ignored_but_motion_in_the_window_counts() {
  {
    Detector d;
    Feed f(d);
    f.rest(1000);
    f.sample(8.0f);
    f.shake(1000, 0.3f, 2.2f, 400);  // vigorous, but only during the 1 s settle
    f.rest(2000);
    const DetectorEvent* checked = f.first(DetectorEventKind::Checked);
    NEED(checked);
    CHECK(checked->calm);
    CHECK(checked->mad_g < 0.01f);
  }
  {
    Detector d;
    Feed f(d);
    f.rest(1000);
    f.sample(8.0f);
    f.rest(1000);                    // settle at rest
    f.rest(1000);                    // first half of the window at rest
    f.shake(1000, 0.3f, 2.2f, 400);  // second half of the window vigorous
    const DetectorEvent* checked = f.first(DetectorEventKind::Checked);
    NEED(checked);
    CHECK(!checked->calm);
  }
}

// CURRENT BEHAVIOR, safety-relevant, to be revisited: a strong impact during the CHECK phase is
// swallowed (no second Impact) and only adds to the MAD, so the check can still come out calm.
static void test_current_behavior_strong_impact_during_check_is_swallowed() {
  Detector d;
  Feed f(d);
  f.rest(1000);
  f.sample(8.0f);
  f.rest(1000);   // settle
  f.rest(500);    // 50 check samples
  f.sample(9.0f);  // 1 check sample
  f.rest(1490);   // 149 check samples
  CHECK_EQ(f.count(DetectorEventKind::Impact), 1);
  CHECK_EQ(f.count(DetectorEventKind::Checked), 1);
  const DetectorEvent* checked = f.first(DetectorEventKind::Checked);
  NEED(checked);
  CHECK_NEAR(checked->mad_g, 8.0f / 200.0f, 0.001f);
  CHECK(checked->calm);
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
  test_free_fall_boundary_150_ms();
  test_free_fall_limit_is_strictly_below_0_60_g();
  test_free_fall_lookback_is_600_ms();
  test_soft_impact_threshold_is_5_g();
  test_soft_path_still_works_after_the_ring_wrapped();
  test_calm_needs_both_low_movement_and_low_gyro();
  test_calm_edges_are_strict();
  test_motion_during_settle_is_ignored_but_motion_in_the_window_counts();
  test_current_behavior_strong_impact_during_check_is_swallowed();
  return report("detector");
}
