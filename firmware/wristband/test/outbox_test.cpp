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

int main() {
  test_send_once_then_retry_then_ack();
  test_events_go_out_in_order();
  test_a_new_connection_sends_everything_again();
  test_ack_of_an_unknown_id_changes_nothing();
  test_when_full_the_oldest_heartbeat_goes_first();
  test_when_full_without_heartbeats_the_oldest_event_goes();
  test_an_empty_message_is_not_queued();
  return report("outbox");
}
