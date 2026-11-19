// Checks every message the firmware builds against test/golden/events.jsonl.
// The API has a test that feeds the same file to the server's schemas (api/test/firmware-golden.test.ts).
#include <cstdio>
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
  // Ids: only [A-Za-z0-9_-], 1..64 chars. An empty result means "do not send".
  const std::string id64(64, 'a'), id65(65, 'a');
  const EventHeader okMax = {id64.c_str(), id64.c_str(), 1, 0};
  CHECK(!jsonSos(okMax).empty());          // exactly the max length is valid and fits
  CHECK(!jsonHeartbeat(okMax, 1, -1).empty());
  const EventHeader tooLong = {id65.c_str(), "k7f3", 1, 0};
  CHECK(jsonSos(tooLong).empty());         // one over the max
  const EventHeader longBoot = {"wristband-001", id65.c_str(), 1, 0};
  CHECK(jsonSos(longBoot).empty());
  const EventHeader quote = {"wrist\"band", "k7f3", 1, 0};
  CHECK(jsonSos(quote).empty());
  const EventHeader space = {"wrist band", "k7f3", 1, 0};
  CHECK(jsonHeartbeat(space, 1, -1).empty());
  const EventHeader noId = {"", "k7f3", 1, 0};
  CHECK(jsonSos(noId).empty());
  CHECK(jsonAudioStart("wristband-001", id64, ref, 16000, 30000) != "");
  CHECK(jsonAudioStart("wristband-001", id65, ref, 16000, 30000).empty());
  CHECK(jsonAudioStart("wristband-001", "clp\"x", ref, 16000, 30000).empty());
  CHECK(jsonAudioEnd(id65, 1).empty());
  CHECK(jsonAudioEnd("clp x", 1).empty());
  CHECK(!jsonAudioEnd(id64, 1).empty());
  // Events that point at a fall need an incident_ref: an empty or invalid one means do not send.
  CHECK(jsonFallChecked(h2, "", 0.0f, 0.0f, true).empty());
  CHECK(jsonFallConfirmed(h3, "", 8.9f).empty());
  CHECK(jsonFallCancelled(h4, "").empty());
  // audio_start's incident_ref is optional: empty omits the field, invalid is rejected.
  const std::string noRef = jsonAudioStart("wristband-001", "clp_k7f3_2", "", 16000, 30000);
  CHECK(noRef ==
        "{\"type\":\"audio_start\",\"device_id\":\"wristband-001\",\"clip_id\":\"clp_k7f3_2\",\"sample_rate\":16000,"
        "\"bits\":16,\"channels\":1,\"pre_ms\":0,\"post_ms\":30000}");
  CHECK(noRef.find("incident_ref") == std::string::npos);
  CHECK(jsonAudioStart("wristband-001", "clp_k7f3_2", "bad ref", 16000, 30000).empty());
  CHECK(jsonAudioStart("wristband-001", "clp_k7f3_2", id65, 16000, 30000).empty());
  const EventHeader nullBoot = {"wristband-001", nullptr, 1, 0};
  CHECK(eventId(nullBoot).empty());
  CHECK(jsonSos(nullBoot).empty());
  CHECK(jsonFallCancelled(h4, "bad ref").empty());
  CHECK(jsonFallCancelled(h4, id65).empty());
  CHECK(!jsonFallCancelled(h4, id64).empty());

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
