// Checks every message the firmware builds against test/golden/events.jsonl.
// The API has a test that feeds the same file to the server's schemas (api/test/firmware-golden.test.ts).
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
