// The pure logic of the listening feature (docs/27-active-listening-api.md): no hardware calls, so it is tested on
// the Mac (test/listen_logic_test.cpp). listen.cpp does the microphone and the network with it.
//
// The person presses a button, the wristband listens, cuts each phrase at the silence after it, sends the phrase to
// the server as a WAV file and shows what the server understood ("Anotei: ...").
#pragma once
#include <stddef.h>
#include <stdint.h>

#include <string>
#include <vector>

namespace nolie {
namespace listen {

constexpr uint32_t kSampleRate = 16000;
constexpr size_t kFrameSamples = 320;  // 20 ms at 16 kHz

/// Root mean square of a block of 16-bit samples, with the DC offset removed (the microphone has one).
float rms(const int16_t* samples, size_t n);

/// A 0..100 level for the on-screen bar (logarithmic: quiet room near 0, loud speech near 100).
int levelPercent(float rms);

// ---- speech detection --------------------------------------------------------------------------------------

struct VadConfig {
  float minThreshold = 300.f;  // never start below this RMS, however quiet the room is
  float startFactor = 3.0f;    // speech starts when a frame is above noise floor * startFactor
  float endFactor = 2.0f;      // speech goes on while frames are above noise floor * endFactor (hysteresis)
  int startFrames = 3;         // loud frames in a row needed to start (60 ms): a click is not speech
  int hangFrames = 70;         // quiet frames in a row that end the phrase (1.4 s, like the simulated watch)
  float floorAlpha = 0.02f;    // how fast the noise floor follows quiet frames
  float initialFloor = 100.f;
  float maxFloor = 1500.f;     // a very noisy room must not push the threshold out of reach of a voice
  int calibrationFrames = 15;  // the first 300 ms only measure the room: no speech can start before it knows the noise
};

enum class VadEvent { None, SpeechStart, SpeechEnd };

/// Decides, frame by frame, whether someone is speaking. The noise floor adapts to the room.
class Vad {
 public:
  explicit Vad(const VadConfig& config = VadConfig());
  VadEvent feed(float frameRms);
  bool inSpeech() const { return speech_; }
  float noiseFloor() const { return floor_; }
  float startThreshold() const;
  /// Forgets everything, including the room (it is measured again).
  void reset();
  /// Ends the current speech without forgetting the room (used when a phrase is cut because its buffer is full).
  void endSpeech() { speech_ = false; loud_ = quiet_ = 0; }

 private:
  VadConfig c_;
  float floor_;
  bool speech_ = false;
  int loud_ = 0;
  int quiet_ = 0;
  int calibrated_ = 0;
  double calibSum_ = 0;
};

// ---- cutting phrases ---------------------------------------------------------------------------------------

enum class SegmentResult {
  None,          // nothing to do yet
  Started,       // a phrase began (the pre-roll was copied in)
  Ended,         // a phrase is complete: length() samples are in the output buffer
  EndedTooShort, // the voiced part was too short to be words (a cough, a bump): discard it
  EndedFull,     // the output buffer filled up: send what is there and start again
};

/// Keeps a short pre-roll, starts a phrase when the Vad says speech began (so the first syllable is not lost)
/// and ends it when the silence after it is long enough. Writes the phrase into a buffer the caller owns.
class Segmenter {
 public:
  /// `minSamples`: the least amount of VOICED audio (not counting the pre-roll or the silence after it) that counts as a phrase.
  Segmenter(const VadConfig& config, size_t prerollFrames, size_t tailKeepFrames, size_t minSamples);
  /// Where the phrase goes. `capSamples` is its size. Must be set before `feed`.
  void setOutput(int16_t* out, size_t capSamples);
  /// Feeds one frame of kFrameSamples samples.
  SegmentResult feed(const int16_t* frame);
  size_t length() const { return len_; }
  float lastRms() const { return lastRms_; }
  bool inSpeech() const { return vad_.inSpeech(); }
  float noiseFloor() const { return vad_.noiseFloor(); }
  float startThreshold() const { return vad_.startThreshold(); }
  /// Forgets the current phrase and the pre-roll (the Vad keeps what it learned about the room).
  void restart();

 private:
  VadConfig cfg_;
  Vad vad_;
  size_t preFrames_, tailKeep_, minSamples_;
  std::vector<int16_t> ring_;  // preFrames_ * kFrameSamples
  size_t ringCount_ = 0, ringHead_ = 0;
  int16_t* out_ = nullptr;
  size_t cap_ = 0, len_ = 0;
  size_t framesSinceStart_ = 0;  // frames in the current phrase after the one that started it, plus that one
  float lastRms_ = 0;
};

// ---- the WAV file the server receives -----------------------------------------------------------------------

/// Writes the 44-byte header of a mono 16-bit PCM WAV file for `dataBytes` bytes of samples.
void wavHeader(uint8_t out[44], uint32_t dataBytes, uint32_t sampleRate);

// ---- text for the screen (the font has no accents) ------------------------------------------------------------

/// Copies `in` (UTF-8) to `out` as plain ASCII: accents are dropped ("remédio" -> "remedio"), smart quotes and dashes
/// become plain ones, anything else becomes '?'. Always NUL-terminated. Returns the length written.
size_t asciiFold(const char* in, char* out, size_t cap);

// ---- what the server answers ------------------------------------------------------------------------------------

/// The id the server gives a phrase it accepted (`{"utterance_id":"utt_..."}`). Empty if it is missing or unsafe to
/// put in a URL (only letters, digits, `_` and `-` are accepted).
std::string parseUtteranceId(const std::string& json);

struct UtteranceInfo {
  enum class Status { Unknown, Pending, Running, Done, Failed };
  Status status = Status::Unknown;
  std::string title;     // "Anotei: remedio da pressao acabou" (UTF-8 as sent; fold it with asciiFold to show it)
  std::string subtitle;  // "Vou avisar Maria."
  std::string transcript;  // what was heard, as the server wrote it (UTF-8)
  std::vector<std::string> eventIds;  // the events this phrase produced (at most 6), for Certo / Corrigir
  bool needsConfirmation = false;     // a caregiver must check it: "Certo" does not release it
  int commitSeconds = 0;              // how long the correction window lasts
  bool urgent = false;                // "socorro, cai": the wristband asks "Voce esta bem?" and sends an SOS if nobody answers
};

/// Copies UTF-8 text into `out` (at most cap-1 bytes) without cutting a character in half. Returns the bytes copied.
size_t utf8Copy(const char* in, char* out, size_t cap);

/// Reads `GET /api/voice/v1/utterances/:id`. Returns false if the text is not that answer.
bool parseUtterance(const std::string& json, UtteranceInfo* out);

}  // namespace listen
}  // namespace nolie
