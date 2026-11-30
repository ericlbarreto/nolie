// Builds the JSON messages the wristband sends (docs/24-api-contract-draft.md). Pure C++ (no
// hardware calls): the host tests check every message against test/golden/events.jsonl, and the
// API tests check the same file against the server's schemas, so both sides agree.
//
// Ids (device_id, boot_id, clip_id, incident_ref) are restricted to [A-Za-z0-9_-], 1..64 chars (the
// server's clip_id rule), so nothing needs JSON escaping. Every builder returns an EMPTY string if an
// id is invalid or the message would not fit its buffer: an empty return means "do not send".
#pragma once
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>

#include <string>
#include <vector>

namespace nolie {

struct EventHeader {
  const char* device_id;
  const char* boot_id;
  uint32_t seq;        // per boot, starts at 1
  uint32_t device_ms;  // uptime in ms
};

/// The event id: "<boot_id>-<seq>".
inline std::string eventId(const EventHeader& h) {
  return h.boot_id ? std::string(h.boot_id) + "-" + std::to_string(h.seq) : std::string();
}

namespace detail {
constexpr size_t kMaxId = 64;

inline bool validId(const char* id) {
  if (!id) return false;
  size_t n = 0;
  for (; id[n]; n++) {
    const char c = id[n];
    const bool ok = (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_' || c == '-';
    if (!ok || n >= kMaxId) return false;
  }
  return n >= 1;
}
inline bool validId(const std::string& id) { return validId(id.c_str()) && id.find('\0') == std::string::npos; }

/// Appends a snprintf'd tail; false if it did not fit.
template <size_t N, typename... A>
inline bool tail(char (&buf)[N], const char* fmt, A... args) {
  const int n = snprintf(buf, N, fmt, args...);
  return n >= 0 && (size_t)n < N;
}

inline std::string head(const char* type, const EventHeader& h) {
  if (!validId(h.device_id) || !validId(h.boot_id)) return "";
  char buf[400];
  const int n = snprintf(buf, sizeof(buf),
           "{\"type\":\"%s\",\"id\":\"%s-%u\",\"device_id\":\"%s\",\"boot_id\":\"%s\",\"seq\":%u,\"device_ms\":%u",
           type, h.boot_id, (unsigned)h.seq, h.device_id, h.boot_id, (unsigned)h.seq, (unsigned)h.device_ms);
  if (n < 0 || (size_t)n >= sizeof(buf)) return "";
  return buf;
}
inline std::string ref(const std::string& incident_ref) { return ",\"incident_ref\":\"" + incident_ref + "\""; }
}  // namespace detail

inline std::string jsonFallDetected(const EventHeader& h, float impact_g, bool strong, uint32_t free_fall_ms) {
  const std::string head = detail::head("fall_detected", h);
  char tail[160];
  if (head.empty() || !detail::tail(tail, ",\"impact_g\":%.2f,\"trigger\":\"%s\",\"free_fall_ms\":%u,\"thresholds_version\":\"v2\"}",
                                    impact_g, strong ? "strong" : "free_fall_impact", (unsigned)free_fall_ms))
    return "";
  return head + tail;
}

inline std::string jsonFallChecked(const EventHeader& h, const std::string& incident_ref, float mad_g,
                                   float gyro_median_dps, bool calm) {
  const std::string head = detail::head("fall_checked", h);
  char tail[120];
  if (head.empty() || !detail::validId(incident_ref) ||
      !detail::tail(tail, ",\"mad_g\":%.3f,\"gyro_median_dps\":%.1f,\"calm\":%s}", mad_g, gyro_median_dps,
                    calm ? "true" : "false"))
    return "";
  return head + detail::ref(incident_ref) + tail;
}

inline std::string jsonFallConfirmed(const EventHeader& h, const std::string& incident_ref, float impact_g) {
  const std::string head = detail::head("fall_confirmed", h);
  char tail[60];
  if (head.empty() || !detail::validId(incident_ref) || !detail::tail(tail, ",\"impact_g\":%.2f}", impact_g)) return "";
  return head + detail::ref(incident_ref) + tail;
}

inline std::string jsonFallCancelled(const EventHeader& h, const std::string& incident_ref) {
  const std::string head = detail::head("fall_cancelled", h);
  if (head.empty() || !detail::validId(incident_ref)) return "";
  return head + detail::ref(incident_ref) + "}";
}

inline std::string jsonSos(const EventHeader& h) {
  const std::string head = detail::head("sos", h);
  return head.empty() ? "" : head + "}";
}

inline std::string jsonHeartbeat(const EventHeader& h, int battery, int wifi_rssi) {
  const std::string head = detail::head("heartbeat", h);
  char tail[60];
  if (head.empty() || !detail::tail(tail, ",\"battery\":%d,\"wifi_rssi\":%d}", battery, wifi_rssi)) return "";
  return head + tail;
}

inline std::string jsonAudioStart(const char* device_id, const std::string& clip_id, const std::string& incident_ref,
                                  uint32_t sample_rate, uint32_t post_ms) {
  // incident_ref is optional here (an SOS-triggered clip has none): empty omits it, invalid is rejected.
  if (!detail::validId(device_id) || !detail::validId(clip_id) || (!incident_ref.empty() && !detail::validId(incident_ref)))
    return "";
  const std::string refField = incident_ref.empty() ? "" : detail::ref(incident_ref);
  char buf[400];
  const int n = snprintf(buf, sizeof(buf),
           "{\"type\":\"audio_start\",\"device_id\":\"%s\",\"clip_id\":\"%s\"%s,\"sample_rate\":%u,\"bits\":16,"
           "\"channels\":1,\"pre_ms\":0,\"post_ms\":%u}",
           device_id, clip_id.c_str(), refField.c_str(), (unsigned)sample_rate, (unsigned)post_ms);
  if (n < 0 || (size_t)n >= sizeof(buf)) return "";
  return buf;
}

inline std::string jsonAudioEnd(const std::string& clip_id, uint32_t bytes) {
  if (!detail::validId(clip_id)) return "";
  char buf[160];
  const int n = snprintf(buf, sizeof(buf), "{\"type\":\"audio_end\",\"clip_id\":\"%s\",\"bytes\":%u}",
                         clip_id.c_str(), (unsigned)bytes);
  if (n < 0 || (size_t)n >= sizeof(buf)) return "";
  return buf;
}

/// A deliberately simple substring parser for the server's compact ack JSON, not a general JSON parser.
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

/// Stage 2: the person's answer to "Voce esta bem?". `ok` means "estou bem"; otherwise "preciso de ajuda".
inline std::string jsonTriageAnswer(const EventHeader& h, const std::string& incident_ref, bool ok) {
  const std::string head = detail::head("triage_answer", h);
  if (head.empty() || !detail::validId(incident_ref)) return "";
  return head + detail::ref(incident_ref) + (ok ? ",\"answer\":\"ok\"}" : ",\"answer\":\"help\"}");
}

/// Confirms that a server command arrived. Not an event: it has no id of its own and is not resent.
inline std::string jsonCommandAck(const char* device_id, const std::string& command_id) {
  if (!detail::validId(device_id) || !detail::validId(command_id)) return "";
  return std::string("{\"type\":\"command_ack\",\"device_id\":\"") + device_id + "\",\"id\":\"" + command_id + "\"}";
}

/// A command from the server, for example
/// `{"type":"command","id":"cmd_a1b2c3d4","name":"show_message","args":{"text":"Avisamos Maria","seconds":10},"expires_at":"..."}`.
struct ServerCommand {
  std::string id;
  std::string name;  // "show_message" or "ring"
  std::string text;  // show_message only; plain ASCII, no quotes (the server guarantees it)
  int seconds = 0;
  // show_message, optional (redesigned screens): UTF-8, never quotes or backslashes.
  std::string kind;   // notified, calling, answered, acknowledged, samu, resolved
  std::string who;    // the caregiver ("Pedro")
  std::string chip;   // "Possível queda" / "Pedido de ajuda"
  std::string steps;  // "Maria|msg|done;Pedro|call|now;SAMU 192||later"
};

/// One step of the escalation, from `ServerCommand::steps`. state: 0 done, 1 now, 2 later.
struct EscalationRow {
  std::string name;
  bool call = false;
  int state = 2;
};

/// Splits `steps` ("Maria|msg|done;Pedro|call|now;..."). At most 6 rows; a malformed row is skipped.
inline std::vector<EscalationRow> parseSteps(const std::string& steps) {
  std::vector<EscalationRow> rows;
  size_t start = 0;
  while (start <= steps.size() && rows.size() < 6) {
    size_t end = steps.find(';', start);
    if (end == std::string::npos) end = steps.size();
    const std::string row = steps.substr(start, end - start);
    const size_t a = row.find('|');
    const size_t b = a == std::string::npos ? std::string::npos : row.find('|', a + 1);
    if (a != std::string::npos && b != std::string::npos && a > 0) {
      EscalationRow r;
      r.name = row.substr(0, a);
      r.call = row.substr(a + 1, b - a - 1) == "call";
      const std::string st = row.substr(b + 1);
      r.state = st == "done" ? 0 : st == "now" ? 1 : 2;
      rows.push_back(r);
    }
    if (end == steps.size()) break;
    start = end + 1;
  }
  return rows;
}

namespace detail {
/// Reads `"key":"value"` (no escapes: the server never sends quotes or backslashes in these fields).
inline bool stringField(const std::string& message, const char* key, std::string* out) {
  const std::string pattern = std::string("\"") + key + "\":\"";
  size_t start = message.find(pattern);
  if (start == std::string::npos) return false;
  start += pattern.size();
  const size_t end = message.find('"', start);
  if (end == std::string::npos || end == start) return false;
  *out = message.substr(start, end - start);
  return true;
}

/// Reads `"key":123` (up to 4 digits).
inline bool intField(const std::string& message, const char* key, int* out) {
  const std::string pattern = std::string("\"") + key + "\":";
  size_t start = message.find(pattern);
  if (start == std::string::npos) return false;
  start += pattern.size();
  size_t end = start;
  while (end < message.size() && message[end] >= '0' && message[end] <= '9') end++;
  if (end == start || end - start > 4) return false;
  *out = atoi(message.substr(start, end - start).c_str());
  return true;
}
}  // namespace detail

/// Reads a server command. Like `parseAckId` this is a simple substring parser, not general JSON.
/// Returns false for anything that is not a well-formed `show_message` or `ring` command.
inline bool parseCommand(const std::string& message, ServerCommand* out) {
  if (message.find("\"type\":\"command\"") == std::string::npos) return false;
  ServerCommand c;
  if (!detail::stringField(message, "id", &c.id) || !detail::validId(c.id)) return false;
  if (!detail::stringField(message, "name", &c.name)) return false;
  if (!detail::intField(message, "seconds", &c.seconds)) return false;
  if (c.name == "show_message") {
    if (!detail::stringField(message, "text", &c.text) || c.text.size() > 60) return false;
    // Optional fields: kept only when they are a sane size (a bad one is ignored, the message still shows).
    if (detail::stringField(message, "kind", &c.kind) && c.kind.size() > 16) c.kind.clear();
    if (detail::stringField(message, "who", &c.who) && c.who.size() > 80) c.who.clear();
    if (detail::stringField(message, "chip", &c.chip) && c.chip.size() > 48) c.chip.clear();
    if (detail::stringField(message, "steps", &c.steps) && c.steps.size() > 320) c.steps.clear();
  } else if (c.name != "ring") {
    return false;
  }
  *out = c;
  return true;
}

}  // namespace nolie
