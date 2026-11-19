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
  // A capacity of 0 would make push() unable to store anything: clamp to at least 1.
  explicit Outbox(size_t capacity = 32) : capacity_(capacity < 1 ? 1 : capacity) {}

  /// Adds an event. An id that is already queued is ignored (existing entry and its sent state are
  /// untouched; returns true). When full: a heartbeat replaces the oldest queued heartbeat, and if
  /// there is none the INCOMING heartbeat is dropped (a low-priority message never evicts an event);
  /// any other message drops the oldest heartbeat, or else the oldest event.
  /// Returns false if anything was dropped or refused.
  bool push(const std::string& id, const std::string& json, bool heartbeat = false) {
    // protocol.h builders return "" for "do not send" (invalid id, overflow): never queue that.
    if (json.empty()) return false;
    for (const auto& e : entries_) {
      if (e.id == id) return true;
    }
    bool dropped = false;
    if (entries_.size() >= capacity_) {
      size_t victim = entries_.size();
      for (size_t i = 0; i < entries_.size(); i++) {
        if (entries_[i].heartbeat) {
          victim = i;
          break;
        }
      }
      if (victim == entries_.size()) {
        if (heartbeat) return false;  // nothing replaceable: drop the incoming heartbeat
        victim = 0;                   // all events: the oldest one goes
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

  /// The oldest entry that was never sent, or was sent at least `retry_ms` ago. nullptr if none.
  /// The returned pointer is invalidated by push() and ack(): call markSent() before any mutation.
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
