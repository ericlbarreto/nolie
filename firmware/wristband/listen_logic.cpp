#include "listen_logic.h"

#include <math.h>
#include <string.h>

namespace nolie {
namespace listen {

float rms(const int16_t* samples, size_t n) {
  if (n == 0) return 0.f;
  double sum = 0;
  for (size_t i = 0; i < n; i++) sum += samples[i];
  const double mean = sum / (double)n;
  double acc = 0;
  for (size_t i = 0; i < n; i++) {
    const double d = (double)samples[i] - mean;
    acc += d * d;
  }
  return (float)sqrt(acc / (double)n);
}

int levelPercent(float r) {
  if (r <= 50.f) return 0;
  const double pct = 100.0 * log10((double)r / 50.0) / log10(6000.0 / 50.0);
  if (pct < 0) return 0;
  if (pct > 100) return 100;
  return (int)(pct + 0.5);
}

// ---- Vad --------------------------------------------------------------------------------------------------

Vad::Vad(const VadConfig& config) : c_(config), floor_(config.initialFloor) {}

float Vad::startThreshold() const {
  const float t = floor_ * c_.startFactor;
  return t > c_.minThreshold ? t : c_.minThreshold;
}

void Vad::reset() {
  floor_ = c_.initialFloor;
  speech_ = false;
  loud_ = quiet_ = 0;
  calibrated_ = 0;
  calibSum_ = 0;
}

VadEvent Vad::feed(float r) {
  if (calibrated_ < c_.calibrationFrames) {
    // Listening to the room before deciding anything: the average of the first frames is the noise floor.
    calibSum_ += r;
    calibrated_++;
    floor_ = (float)(calibSum_ / calibrated_);
    if (floor_ > c_.maxFloor) floor_ = c_.maxFloor;
    if (floor_ < 1.f) floor_ = 1.f;
    return VadEvent::None;
  }
  if (!speech_) {
    if (r > startThreshold()) {
      if (++loud_ >= c_.startFrames) {
        speech_ = true;
        loud_ = 0;
        quiet_ = 0;
        return VadEvent::SpeechStart;
      }
    } else {
      loud_ = 0;
      // Only quiet frames teach the Vad what the room sounds like. Frames a bit above the floor may be the start of a
      // soft voice, so they move it ten times slower: a long phrase must not drag the floor up with it.
      const float alpha = r < floor_ * 1.5f ? c_.floorAlpha : c_.floorAlpha * 0.1f;
      floor_ += alpha * (r - floor_);
      if (floor_ > c_.maxFloor) floor_ = c_.maxFloor;
      if (floor_ < 1.f) floor_ = 1.f;
    }
    return VadEvent::None;
  }
  float endAt = floor_ * c_.endFactor;
  const float lowest = c_.minThreshold * 0.7f;
  if (endAt < lowest) endAt = lowest;
  if (r < endAt) {
    if (++quiet_ >= c_.hangFrames) {
      speech_ = false;
      quiet_ = 0;
      return VadEvent::SpeechEnd;
    }
  } else {
    quiet_ = 0;
  }
  return VadEvent::None;
}

// ---- Segmenter --------------------------------------------------------------------------------------------

Segmenter::Segmenter(const VadConfig& config, size_t prerollFrames, size_t tailKeepFrames, size_t minSamples)
    : cfg_(config),
      vad_(config),
      preFrames_(prerollFrames < 1 ? 1 : prerollFrames),
      tailKeep_(tailKeepFrames),
      minSamples_(minSamples),
      ring_(preFrames_ * kFrameSamples) {}

void Segmenter::setOutput(int16_t* out, size_t capSamples) {
  out_ = out;
  cap_ = capSamples;
  len_ = 0;
}

void Segmenter::restart() {
  len_ = 0;
  ringCount_ = ringHead_ = 0;
}

SegmentResult Segmenter::feed(const int16_t* frame) {
  if (!out_) return SegmentResult::None;
  lastRms_ = rms(frame, kFrameSamples);
  const bool wasSpeech = vad_.inSpeech();
  const VadEvent ev = vad_.feed(lastRms_);

  if (!wasSpeech && ev != VadEvent::SpeechStart) {
    // Not speaking: remember the last few frames so the start of the phrase is not cut off.
    int16_t* slot = &ring_[ringHead_ * kFrameSamples];
    memcpy(slot, frame, kFrameSamples * sizeof(int16_t));
    ringHead_ = (ringHead_ + 1) % preFrames_;
    if (ringCount_ < preFrames_) ringCount_++;
    return SegmentResult::None;
  }

  if (ev == VadEvent::SpeechStart) {
    len_ = 0;
    framesSinceStart_ = 0;
    // The pre-roll, oldest first, then the frame that started it.
    const size_t first = (ringHead_ + preFrames_ - ringCount_) % preFrames_;
    for (size_t i = 0; i < ringCount_ && len_ + kFrameSamples <= cap_; i++) {
      memcpy(out_ + len_, &ring_[((first + i) % preFrames_) * kFrameSamples], kFrameSamples * sizeof(int16_t));
      len_ += kFrameSamples;
    }
    ringCount_ = ringHead_ = 0;
    if (len_ + kFrameSamples <= cap_) {
      memcpy(out_ + len_, frame, kFrameSamples * sizeof(int16_t));
      len_ += kFrameSamples;
    }
    framesSinceStart_ = 1;
    return SegmentResult::Started;
  }

  // In a phrase (the Vad was already in speech, or it just ended).
  if (len_ + kFrameSamples > cap_) {
    vad_.endSpeech();  // the person is probably still talking: the next loud frames start the next phrase
    return SegmentResult::EndedFull;
  }
  memcpy(out_ + len_, frame, kFrameSamples * sizeof(int16_t));
  len_ += kFrameSamples;
  framesSinceStart_++;

  if (ev == VadEvent::SpeechEnd) {
    // The last hangFrames frames were silence: keep only a short tail of them.
    const size_t hang = (size_t)cfg_.hangFrames;
    if (hang > tailKeep_) {
      const size_t cut = (hang - tailKeep_) * kFrameSamples;
      len_ = cut < len_ ? len_ - cut : 0;
    }
    // The voiced part: everything after the start except the closing silence, plus the loud frames that were needed to start.
    const size_t voicedFrames = (framesSinceStart_ > hang ? framesSinceStart_ - hang : 0) + (size_t)(cfg_.startFrames > 1 ? cfg_.startFrames - 1 : 0);
    return voicedFrames * kFrameSamples < minSamples_ ? SegmentResult::EndedTooShort : SegmentResult::Ended;
  }
  return SegmentResult::None;
}

// ---- WAV ---------------------------------------------------------------------------------------------------

static void put32(uint8_t* p, uint32_t v) {
  p[0] = (uint8_t)(v & 0xFF);
  p[1] = (uint8_t)((v >> 8) & 0xFF);
  p[2] = (uint8_t)((v >> 16) & 0xFF);
  p[3] = (uint8_t)((v >> 24) & 0xFF);
}
static void put16(uint8_t* p, uint16_t v) {
  p[0] = (uint8_t)(v & 0xFF);
  p[1] = (uint8_t)((v >> 8) & 0xFF);
}

void wavHeader(uint8_t out[44], uint32_t dataBytes, uint32_t sampleRate) {
  memcpy(out, "RIFF", 4);
  put32(out + 4, 36 + dataBytes);
  memcpy(out + 8, "WAVE", 4);
  memcpy(out + 12, "fmt ", 4);
  put32(out + 16, 16);          // size of the fmt chunk
  put16(out + 20, 1);           // PCM
  put16(out + 22, 1);           // mono
  put32(out + 24, sampleRate);
  put32(out + 28, sampleRate * 2);  // bytes per second
  put16(out + 32, 2);           // block align
  put16(out + 34, 16);          // bits per sample
  memcpy(out + 36, "data", 4);
  put32(out + 40, dataBytes);
}

// ---- asciiFold ---------------------------------------------------------------------------------------------

namespace {
// Second byte of "\xC3\x??" (Latin-1 letters) to ASCII.
char latin1Letter(uint8_t b) {
  if (b >= 0x80 && b <= 0x85) return 'A';
  if (b == 0x87) return 'C';
  if (b >= 0x88 && b <= 0x8B) return 'E';
  if (b >= 0x8C && b <= 0x8F) return 'I';
  if (b == 0x91) return 'N';
  if (b >= 0x92 && b <= 0x96) return 'O';
  if (b >= 0x99 && b <= 0x9C) return 'U';
  if (b >= 0xA0 && b <= 0xA5) return 'a';
  if (b == 0xA7) return 'c';
  if (b >= 0xA8 && b <= 0xAB) return 'e';
  if (b >= 0xAC && b <= 0xAF) return 'i';
  if (b == 0xB1) return 'n';
  if (b >= 0xB2 && b <= 0xB6) return 'o';
  if (b >= 0xB9 && b <= 0xBC) return 'u';
  return '?';
}
}  // namespace

size_t asciiFold(const char* in, char* out, size_t cap) {
  if (cap == 0) return 0;
  size_t n = 0;
  auto put = [&](char c) {
    if (n + 1 < cap) out[n++] = c;
  };
  const uint8_t* p = (const uint8_t*)in;
  while (*p) {
    const uint8_t c = *p;
    if (c < 0x80) {
      put(c < 0x20 ? ' ' : (char)c);
      p++;
    } else if (c == 0xC3 && p[1]) {
      put(latin1Letter(p[1]));
      p += 2;
    } else if (c == 0xE2 && p[1] == 0x80 && p[2]) {
      switch (p[2]) {
        case 0x98: case 0x99: put('\''); break;                       // ' '
        case 0x9C: case 0x9D: put('"'); break;                        // " "
        case 0x93: case 0x94: put('-'); break;                        // en and em dash
        case 0xA6: put('.'); put('.'); put('.'); break;               // ellipsis
        default: put('?'); break;
      }
      p += 3;
    } else {
      // Any other multi-byte character: one '?', skipping its continuation bytes.
      put('?');
      p++;
      while ((*p & 0xC0) == 0x80) p++;
    }
  }
  out[n] = '\0';
  return n;
}

// ---- reading the server's answers ---------------------------------------------------------------------------------

namespace {

void appendUtf8(std::string& s, uint32_t cp) {
  if (cp < 0x80) {
    s += (char)cp;
  } else if (cp < 0x800) {
    s += (char)(0xC0 | (cp >> 6));
    s += (char)(0x80 | (cp & 0x3F));
  } else {
    s += (char)(0xE0 | (cp >> 12));
    s += (char)(0x80 | ((cp >> 6) & 0x3F));
    s += (char)(0x80 | (cp & 0x3F));
  }
}

int hexVal(char c) {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'a' && c <= 'f') return 10 + c - 'a';
  if (c >= 'A' && c <= 'F') return 10 + c - 'A';
  return -1;
}

/// Reads the JSON string that starts right after the opening quote at `pos`; leaves `pos` after the closing quote.
bool readString(const std::string& j, size_t& pos, std::string* out) {
  std::string s;
  while (pos < j.size()) {
    const char c = j[pos++];
    if (c == '"') {
      *out = s;
      return true;
    }
    if (c != '\\') {
      s += c;
      continue;
    }
    if (pos >= j.size()) return false;
    const char e = j[pos++];
    switch (e) {
      case '"': case '\\': case '/': s += e; break;
      case 'n': s += '\n'; break;
      case 't': s += '\t'; break;
      case 'r': s += '\r'; break;
      case 'b': case 'f': s += ' '; break;
      case 'u': {
        if (pos + 4 > j.size()) return false;
        uint32_t cp = 0;
        for (int i = 0; i < 4; i++) {
          const int h = hexVal(j[pos + i]);
          if (h < 0) return false;
          cp = cp * 16 + (uint32_t)h;
        }
        pos += 4;
        appendUtf8(s, cp);
        break;
      }
      default: return false;
    }
  }
  return false;
}

/// Finds `"key":"` at or after `from` and reads the string. Returns the position after it, or npos.
size_t findString(const std::string& j, const char* key, size_t from, std::string* out) {
  const std::string needle = std::string("\"") + key + "\":\"";
  const size_t at = j.find(needle, from);
  if (at == std::string::npos) return std::string::npos;
  size_t pos = at + needle.size();
  return readString(j, pos, out) ? pos : std::string::npos;
}

bool safeId(const std::string& s) {
  if (s.empty() || s.size() > 40) return false;
  for (char c : s) {
    const bool ok = (c >= '0' && c <= '9') || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c == '_' || c == '-';
    if (!ok) return false;
  }
  return true;
}

}  // namespace

std::string parseUtteranceId(const std::string& json) {
  std::string id;
  if (findString(json, "utterance_id", 0, &id) == std::string::npos) return std::string();
  return safeId(id) ? id : std::string();
}

size_t utf8Copy(const char* in, char* out, size_t cap) {
  if (!out || cap == 0) return 0;
  size_t n = 0;
  if (in) {
    while (in[n] && n < cap - 1) n++;
    // back off to the start of a character if the last one was cut (continuation bytes are 10xxxxxx)
    if (in[n]) {
      while (n > 0 && ((unsigned char)in[n] & 0xC0) == 0x80) n--;
    }
    memcpy(out, in, n);
  }
  out[n] = '\0';
  return n;
}

bool parseUtterance(const std::string& json, UtteranceInfo* out) {
  *out = UtteranceInfo();
  std::string status;
  if (findString(json, "status", 0, &status) == std::string::npos) return false;  // the first one is the phrase's
  if (status == "pending") out->status = UtteranceInfo::Status::Pending;
  else if (status == "running") out->status = UtteranceInfo::Status::Running;
  else if (status == "done") out->status = UtteranceInfo::Status::Done;
  else if (status == "failed") out->status = UtteranceInfo::Status::Failed;
  findString(json, "transcript", 0, &out->transcript);  // the phrase's own, the first one
  if (out->status != UtteranceInfo::Status::Done) return true;

  const size_t resultAt = json.find("\"result\":{");
  if (resultAt == std::string::npos) return true;

  // The events this phrase produced: every "id":"evt_..." between "events":[ and "actions":[ .
  const size_t evAt = json.find("\"events\":[", resultAt);
  if (evAt != std::string::npos) {
    size_t end = json.find("\"actions\":[", evAt);
    if (end == std::string::npos) end = json.size();
    size_t pos = evAt;
    while (out->eventIds.size() < 6) {
      const size_t at = json.find("\"id\":\"evt_", pos);
      if (at == std::string::npos || at >= end) break;
      std::string id;
      size_t p2 = at + 6;  // after "id":"
      if (!readString(json, p2, &id)) break;
      if (safeId(id)) out->eventIds.push_back(id);
      pos = p2;
    }
  }

  // Urgent ("socorro", "cai e nao consigo levantar"): the phrase or any of its events. An escaped quote inside the
  // transcript ("\\\"urgent\\\":true") never matches, so a person cannot raise it by saying the words.
  out->urgent = json.find("\"urgent\":true", resultAt) != std::string::npos;

  const size_t ackAt = json.find("\"ack\":{", resultAt);
  if (ackAt != std::string::npos) {
    findString(json, "title", ackAt, &out->title);
    findString(json, "subtitle", ackAt, &out->subtitle);
  }

  const size_t ncAt = json.find("\"needs_confirmation\":", resultAt);
  if (ncAt != std::string::npos) out->needsConfirmation = json.compare(ncAt + 21, 4, "true") == 0;

  const size_t csAt = json.find("\"commit_in_seconds\":", resultAt);
  if (csAt != std::string::npos) {
    int v = 0;
    for (size_t i = csAt + 20; i < json.size() && json[i] >= '0' && json[i] <= '9' && v < 1000; i++) v = v * 10 + (json[i] - '0');
    out->commitSeconds = v;
  }
  return true;
}

}  // namespace listen
}  // namespace nolie
