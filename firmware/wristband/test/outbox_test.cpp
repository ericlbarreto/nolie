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

static void test_an_empty_message_is_not_queued() {
  // protocol.h builders return "" for "do not send"; the outbox must never hold such an entry.
  Outbox box;
  CHECK(!box.push("b-1", ""));
  CHECK_EQ(box.size(), 0u);
}

static void test_a_heartbeat_never_evicts_an_event() {
  Outbox box(2);
  box.push("fall-1", "{f}");
  box.push("sos-1", "{s}");
  bool kept = box.push("hb-1", "{h}", true);
  CHECK(!kept);
  CHECK_EQ(box.size(), 2u);
  CHECK(box.entries()[0].id == "fall-1");
  CHECK(box.entries()[1].id == "sos-1");
}

static void test_a_heartbeat_replaces_the_oldest_queued_heartbeat() {
  Outbox box(2);
  box.push("hb-1", "{}", true);
  box.push("fall-1", "{}");
  CHECK(!box.push("hb-2", "{}", true));
  CHECK_EQ(box.size(), 2u);
  CHECK(box.entries()[0].id == "fall-1");
  CHECK(box.entries()[1].id == "hb-2");
}

static void test_a_duplicate_id_is_ignored() {
  Outbox box;
  box.push("b-1", "{old}");
  box.markSent(box.nextDue(5, 3000), 5);
  CHECK(box.push("b-1", "{new}"));
  CHECK_EQ(box.size(), 1u);
  CHECK(box.entries()[0].json == "{old}");
  CHECK(box.entries()[0].sent);
  CHECK_EQ(box.entries()[0].last_sent_ms, 5u);
}

static void test_push_return_values() {
  Outbox box(2);
  CHECK(box.push("b-1", "{}"));
  CHECK(box.push("b-2", "{}"));
  CHECK(!box.push("b-3", "{}"));  // events only: oldest event dropped
  box.ack("nope");
  CHECK_EQ(box.size(), 2u);
}

static void test_capacity_zero_is_clamped_to_one() {
  Outbox box(0);
  CHECK(box.push("b-1", "{}"));
  CHECK_EQ(box.size(), 1u);
  CHECK(!box.push("b-2", "{}"));
  CHECK_EQ(box.size(), 1u);
  CHECK(box.entries()[0].id == "b-2");
  CHECK(!box.push("hb", "{}", true));  // heartbeat vs a lone event: incoming dropped
  CHECK(box.entries()[0].id == "b-2");
}

static void test_ack_twice_is_a_noop() {
  Outbox box;
  box.push("b-1", "{}");
  box.push("b-2", "{}");
  box.ack("b-1");
  box.ack("b-1");
  CHECK_EQ(box.size(), 1u);
  CHECK(box.entries()[0].id == "b-2");
}

static void test_ack_of_a_sent_entry_removes_it() {
  Outbox box;
  box.push("b-1", "{}");
  box.markSent(box.nextDue(0, 3000), 0);
  box.ack("b-1");
  CHECK_EQ(box.size(), 0u);
  CHECK(box.nextDue(99999, 3000) == nullptr);
}

static void test_retry_boundary_is_at_least_retry_ms() {
  Outbox box;
  box.push("b-1", "{}");
  box.markSent(box.nextDue(1000, 3000), 1000);
  CHECK(box.nextDue(1000 + 2999, 3000) == nullptr);
  CHECK(box.nextDue(1000 + 3000, 3000) != nullptr);
}

static void test_millis_rollover() {
  Outbox box;
  box.push("b-1", "{}");
  box.markSent(box.nextDue(0xFFFFFF00u, 3000), 0xFFFFFF00u);
  // 0xFFFFFF00 -> 0x000000FF is 0x1FF = 511 ms elapsed.
  CHECK(box.nextDue(0x000000FFu, 511) != nullptr);  // exactly retry_ms
  CHECK(box.nextDue(0x000000FFu, 512) == nullptr);  // one ms short
  CHECK(box.nextDue(0x000000FFu, 3000) == nullptr);
}

static void test_full_of_events_another_event_drops_the_oldest_event() {
  // By design (plan): high-priority pushes into a box full of high-priority entries drop the oldest.
  Outbox box(2);
  box.push("sos-1", "{}");
  box.push("fall-1", "{}");
  CHECK(!box.push("sos-2", "{}"));
  CHECK(box.entries()[0].id == "fall-1");
  CHECK(box.entries()[1].id == "sos-2");
}

static void test_eviction_keeps_order_and_sent_state() {
  Outbox box(3);
  box.push("b-1", "{}");
  box.push("hb-2", "{}", true);
  box.push("b-3", "{}");
  box.markSent(box.nextDue(7, 3000), 7);  // marks b-1 (the oldest unsent)
  box.push("b-4", "{}");  // evicts hb-2
  CHECK_EQ(box.size(), 3u);
  CHECK(box.entries()[0].id == "b-1");
  CHECK(box.entries()[0].sent);
  CHECK_EQ(box.entries()[0].last_sent_ms, 7u);
  CHECK(box.entries()[1].id == "b-3");
  CHECK(!box.entries()[1].sent);
  CHECK(box.entries()[2].id == "b-4");
}

int main() {
  test_send_once_then_retry_then_ack();
  test_events_go_out_in_order();
  test_a_new_connection_sends_everything_again();
  test_ack_of_an_unknown_id_changes_nothing();
  test_when_full_the_oldest_heartbeat_goes_first();
  test_when_full_without_heartbeats_the_oldest_event_goes();
  test_an_empty_message_is_not_queued();
  test_a_heartbeat_never_evicts_an_event();
  test_a_heartbeat_replaces_the_oldest_queued_heartbeat();
  test_a_duplicate_id_is_ignored();
  test_push_return_values();
  test_capacity_zero_is_clamped_to_one();
  test_ack_twice_is_a_noop();
  test_ack_of_a_sent_entry_removes_it();
  test_retry_boundary_is_at_least_retry_ms();
  test_millis_rollover();
  test_full_of_events_another_event_drops_the_oldest_event();
  test_eviction_keeps_order_and_sent_state();
  return report("outbox");
}
