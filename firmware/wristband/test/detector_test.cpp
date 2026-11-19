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
