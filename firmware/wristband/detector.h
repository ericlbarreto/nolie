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
