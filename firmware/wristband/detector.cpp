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
