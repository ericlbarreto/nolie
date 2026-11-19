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
