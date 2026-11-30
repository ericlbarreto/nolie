#include "../listen_logic.h"

#include <math.h>
#include <stdlib.h>
#include <string.h>

#include "check.h"

using namespace nolie::listen;

// A frame of "silence" (a little noise) or "speech" (a loud tone), of the size the wristband feeds.
static void quiet(int16_t* f, int amp = 60, unsigned seed = 1) {
  srand(seed);
  for (size_t i = 0; i < kFrameSamples; i++) f[i] = (int16_t)((rand() % (2 * amp + 1)) - amp);
}
static void voice(int16_t* f, int amp = 3000) {
  for (size_t i = 0; i < kFrameSamples; i++) f[i] = (int16_t)(amp * sin(2 * M_PI * 220.0 * (double)i / 16000.0));
}

static void test_rms_and_level() {
  int16_t f[kFrameSamples];
  for (size_t i = 0; i < kFrameSamples; i++) f[i] = 1000;  // pure DC offset: no sound
  CHECK_NEAR(rms(f, kFrameSamples), 0.0, 0.01);
  voice(f, 2000);
  CHECK_NEAR(rms(f, kFrameSamples), 2000.0 / sqrt(2.0), 30.0);
  CHECK_EQ(levelPercent(10), 0);
  CHECK_EQ(levelPercent(6000), 100);
  CHECK_EQ(levelPercent(60000), 100);
  CHECK(levelPercent(500) > levelPercent(100));
  CHECK_EQ(rms(f, 0), 0.0f);
}

static void test_vad_starts_and_ends_with_hysteresis() {
  VadConfig c;
  Vad v(c);
  for (int i = 0; i < 50; i++) CHECK(v.feed(80) == VadEvent::None);   // a quiet room
  CHECK(v.feed(2000) == VadEvent::None);                              // one loud frame is a click
  CHECK(v.feed(80) == VadEvent::None);
  CHECK(v.feed(2000) == VadEvent::None);
  CHECK(v.feed(2000) == VadEvent::None);
  CHECK(v.feed(2000) == VadEvent::SpeechStart);                       // three in a row: speech
  CHECK(v.inSpeech());
  for (int i = 0; i < c.hangFrames - 1; i++) CHECK(v.feed(60) == VadEvent::None);
  CHECK(v.feed(2500) == VadEvent::None);                              // a word resumes: the silence count restarts
  for (int i = 0; i < c.hangFrames - 1; i++) CHECK(v.feed(60) == VadEvent::None);
  CHECK(v.feed(60) == VadEvent::SpeechEnd);
  CHECK(!v.inSpeech());
}

static void test_vad_adapts_to_a_noisy_room() {
  Vad v;
  for (int i = 0; i < 1500; i++) CHECK(v.feed(420) == VadEvent::None);  // steady noise, louder than the minimum
  CHECK(v.noiseFloor() > 300.f);
  CHECK(v.startThreshold() > 900.f);   // it will not mistake the noise for a voice
  CHECK(v.feed(5000) == VadEvent::None);
  CHECK(v.feed(5000) == VadEvent::None);
  CHECK(v.feed(5000) == VadEvent::SpeechStart);  // but a voice over it still starts a phrase
}

static void test_vad_floor_is_capped() {
  Vad v;
  for (int i = 0; i < 5000; i++) v.feed(1400);  // would never start below 3 * floor
  CHECK(v.noiseFloor() <= 1500.f);
}

static void test_segmenter_cuts_a_phrase_with_preroll_and_short_tail() {
  VadConfig c;
  const size_t cap = 16000 * 12;
  std::vector<int16_t> out(cap);
  Segmenter s(c, 15, 8, 16000 * 4 / 10);  // 300 ms pre-roll, 160 ms tail, 400 ms minimum
  s.setOutput(out.data(), cap);
  int16_t f[kFrameSamples];
  SegmentResult r;
  for (int i = 0; i < 100; i++) { quiet(f, 60, 10 + i); CHECK(s.feed(f) == SegmentResult::None); }
  size_t started = 0;
  for (int i = 0; i < 50; i++) {   // one second of speech
    voice(f);
    r = s.feed(f);
    if (i < 2) CHECK(r == SegmentResult::None);
    if (i == 2) { CHECK(r == SegmentResult::Started); started = s.length(); }
  }
  CHECK_EQ(started, (size_t)(15 + 1) * kFrameSamples);  // the 15 pre-roll frames plus the frame that started it
  SegmentResult last = SegmentResult::None;
  int frames = 0;
  while (last == SegmentResult::None && frames < 200) { quiet(f, 60, 500 + frames); last = s.feed(f); frames++; }
  CHECK(last == SegmentResult::Ended);
  CHECK_EQ(frames, c.hangFrames);
  // pre-roll (15) + 50 speech frames + only the 8-frame tail of the 70 quiet ones
  // the buffer holds: 15 pre-roll frames (2 of them already loud) + the start frame + 47 more speech frames + the 8-frame tail
  CHECK_EQ(s.length(), (size_t)(15 + 48 + 8) * kFrameSamples);
}

static void test_segmenter_preroll_has_the_audio_before_the_voice() {
  VadConfig c;
  std::vector<int16_t> out(16000 * 12);
  Segmenter s(c, 5, 8, 100);
  s.setOutput(out.data(), out.size());
  int16_t f[kFrameSamples];
  for (int i = 0; i < 20; i++) { quiet(f, 40, 1); for (size_t k = 0; k < kFrameSamples; k++) f[k] = (int16_t)(f[k] / 4 + i); s.feed(f); }  // frame i is tagged by its offset
  for (int i = 0; i < 3; i++) { voice(f); s.feed(f); }
  // the pre-roll is the last 5 frames before the start: quiet frames tagged 17, 18, 19, then the 2 loud frames that came
  // before the third (the start itself), so the first syllable is not lost
  CHECK_EQ(s.length(), (size_t)(5 + 1) * kFrameSamples);
  for (int fr = 0; fr < 3; fr++) {
    const int16_t first = out[(size_t)fr * kFrameSamples];
    CHECK(abs((int)first - (17 + fr)) <= 12);
  }
  CHECK(abs((int)out[(size_t)3 * kFrameSamples + 100]) > 200);  // frames 3 and 4 are the voice
}

static void test_segmenter_drops_a_cough() {
  VadConfig c;
  std::vector<int16_t> out(16000 * 12);
  Segmenter s(c, 15, 8, 16000 * 4 / 10);  // needs 400 ms
  s.setOutput(out.data(), out.size());
  int16_t f[kFrameSamples];
  for (int i = 0; i < 60; i++) { quiet(f); s.feed(f); }
  for (int i = 0; i < 3; i++) { voice(f); s.feed(f); }   // 60 ms of sound
  SegmentResult last = SegmentResult::None;
  for (int i = 0; i < 200 && last == SegmentResult::None; i++) { quiet(f, 60, 900 + i); last = s.feed(f); }
  CHECK(last == SegmentResult::EndedTooShort);
}

static void test_segmenter_stops_when_the_buffer_is_full() {
  VadConfig c;
  const size_t cap = kFrameSamples * 100;  // 2 s
  std::vector<int16_t> out(cap);
  Segmenter s(c, 5, 8, 100);
  s.setOutput(out.data(), cap);
  int16_t f[kFrameSamples];
  for (int i = 0; i < 30; i++) { quiet(f); s.feed(f); }
  SegmentResult last = SegmentResult::None;
  int n = 0;
  while (last != SegmentResult::EndedFull && n < 500) { voice(f); last = s.feed(f); n++; }
  CHECK(last == SegmentResult::EndedFull);
  CHECK(s.length() <= cap);
  CHECK(s.length() > cap - 2 * kFrameSamples);
}

static void test_wav_header() {
  uint8_t h[44];
  wavHeader(h, 32000, 16000);
  CHECK(memcmp(h, "RIFF", 4) == 0);
  CHECK(memcmp(h + 8, "WAVEfmt ", 8) == 0);
  CHECK(memcmp(h + 36, "data", 4) == 0);
  const uint32_t riff = h[4] | (h[5] << 8) | (h[6] << 16) | ((uint32_t)h[7] << 24);
  CHECK_EQ(riff, 36u + 32000u);
  const uint32_t rate = h[24] | (h[25] << 8) | (h[26] << 16) | ((uint32_t)h[27] << 24);
  CHECK_EQ(rate, 16000u);
  const uint32_t byteRate = h[28] | (h[29] << 8) | (h[30] << 16) | ((uint32_t)h[31] << 24);
  CHECK_EQ(byteRate, 32000u);
  CHECK_EQ(h[22], 1);   // mono
  CHECK_EQ(h[34], 16);  // 16 bits
  const uint32_t data = h[40] | (h[41] << 8) | (h[42] << 16) | ((uint32_t)h[43] << 24);
  CHECK_EQ(data, 32000u);
}

static std::string fold(const char* s, size_t cap = 128) {
  std::vector<char> b(cap);
  asciiFold(s, b.data(), cap);
  return std::string(b.data());
}

static void test_ascii_fold() {
  CHECK(fold("Anotei: remédio da pressão acabou") == "Anotei: remedio da pressao acabou");
  CHECK(fold("Não entendi") == "Nao entendi");
  CHECK(fold("Ação é útil, À Ç Õ Ú") == "Acao e util, A C O U");
  CHECK(fold("“aspas” e ‘simples’ – traço — longo…") == "\"aspas\" e 'simples' - traco - longo...");
  CHECK(fold("preço €5") == "preco ?5");           // anything else is one '?'
  CHECK(fold("linha\nnova") == "linha nova");       // control characters become spaces
  CHECK(fold("abcdef", 4) == "abc");                // always fits, always NUL-terminated
  char one[1];
  CHECK_EQ(asciiFold("x", one, 1), 0u);
  CHECK_EQ(one[0], '\0');
  CHECK_EQ(asciiFold("x", one, 0), 0u);
}

// What the server answered in reality (shortened): GET /api/voice/v1/utterances/:id
static const char* kDone =
    "{\"id\":\"utt_bd3bec568b\",\"status\":\"done\",\"transcript\":\"Tô com dor no ombro.\",\"result\":{\"utterance_id\":\"utt_bd3bec568b\","
    "\"transcript\":\"Tô com dor no ombro.\",\"commit_in_seconds\":10,\"events\":[{\"id\":\"evt_a8a194edfa\",\"type\":\"pain\","
    "\"raw_quote\":\"Tô com dor no ombro.\",\"confidence\":0.9,\"urgent\":false,\"status\":\"pending\",\"details\":{\"body_part\":\"ombro\"}}],"
    "\"actions\":[],\"urgent\":false,\"needs_confirmation\":false,\"ack\":{\"title\":\"Anotei: dor no ombro\","
    "\"subtitle\":\"Vai para o resumo da semana.\"},\"meta\":{\"engine\":\"llm\"}},\"error\":null}";

static void test_parse_ingest_response() {
  CHECK(parseUtteranceId("{\"utterance_id\":\"utt_54b38c8528\",\"transcript\":\"O remédio\",\"status\":\"pending\"}") == "utt_54b38c8528");
  CHECK(parseUtteranceId("{\"error\":\"audio_required\"}") == "");
  CHECK(parseUtteranceId("{\"utterance_id\":\"../etc/passwd\"}") == "");   // never put it in a URL unchecked
  CHECK(parseUtteranceId("{\"utterance_id\":\"\"}") == "");
  CHECK(parseUtteranceId("") == "");
}

static void test_parse_done() {
  UtteranceInfo u;
  CHECK(parseUtterance(kDone, &u));
  CHECK(u.status == UtteranceInfo::Status::Done);
  CHECK(u.title == "Anotei: dor no ombro");
  CHECK(u.subtitle == "Vai para o resumo da semana.");
  CHECK_EQ(u.eventIds.size(), 1u);
  CHECK(u.eventIds[0] == "evt_a8a194edfa");
  CHECK(!u.needsConfirmation);
  CHECK_EQ(u.commitSeconds, 10);
}

static void test_parse_two_events_needs_confirmation_and_escapes() {
  const char* j =
      "{\"id\":\"utt_1\",\"status\":\"done\",\"result\":{\"commit_in_seconds\":10,\"events\":[{\"id\":\"evt_aaa\",\"type\":\"medication_out\",\"details\":{}},"
      "{\"id\":\"evt_bbb\",\"type\":\"pain\",\"details\":{}}],\"actions\":[{\"id\":\"act_1\",\"status\":\"needs_confirmation\"}],"
      "\"needs_confirmation\":true,\"ack\":{\"title\":\"Entendi: \\\"Branco\\\"?\",\"subtitle\":\"Qual rem\\u00e9dio? Vou perguntar para Maria.\"}}}";
  UtteranceInfo u;
  CHECK(parseUtterance(j, &u));
  CHECK(u.status == UtteranceInfo::Status::Done);
  CHECK_EQ(u.eventIds.size(), 2u);
  CHECK(u.eventIds[1] == "evt_bbb");          // the action's own "id":"act_1" is not an event
  CHECK(u.needsConfirmation);
  CHECK(u.title == "Entendi: \"Branco\"?");
  CHECK(u.subtitle == "Qual remédio? Vou perguntar para Maria.");  // é -> UTF-8
  CHECK(fold(u.subtitle.c_str()) == "Qual remedio? Vou perguntar para Maria.");
}

static void test_utf8_copy_never_cuts_a_letter() {
  char out[8];
  CHECK_EQ(utf8Copy("abc", out, sizeof(out)), 3u);
  CHECK(std::string(out) == "abc");
  // "pressão" is 8 bytes (ã = 2). Room for 6 bytes ends inside the ã: it must not be cut in half.
  CHECK_EQ(utf8Copy("press\xc3\xa3o", out, 7), 5u);
  CHECK(std::string(out) == "press");
  CHECK_EQ(utf8Copy("press\xc3\xa3o", out, sizeof(out)), 7u);  // room for 7: "pressã" fits whole
  CHECK(std::string(out) == "press\xc3\xa3");
  CHECK_EQ(utf8Copy("ab\xc3\xa3", out, 5), 4u);  // fits exactly
  CHECK(std::string(out) == "ab\xc3\xa3");
  CHECK_EQ(utf8Copy(nullptr, out, sizeof(out)), 0u);
  CHECK(out[0] == '\0');
  // the transcript comes along with the answer
  UtteranceInfo u;
  CHECK(parseUtterance(kDone, &u));
  CHECK(!u.transcript.empty());
}

static void test_parse_urgent() {
  // The real answer for "Socorro, eu cai e nao consigo levantar!" (shortened).
  const char* urgent =
      "{\"id\":\"utt_1957f580f7\",\"status\":\"done\",\"transcript\":\"Socorro, eu ca\u00ed e n\u00e3o consigo levantar!\",\"result\":{\"commit_in_seconds\":10,"
      "\"events\":[{\"id\":\"evt_7bde0d3dfb\",\"type\":\"urgent\",\"urgent\":true,\"status\":\"pending\",\"details\":{}}],\"actions\":[],"
      "\"urgent\":true,\"needs_confirmation\":false,\"ack\":{\"title\":\"Parece urgente\",\"subtitle\":\"Ligue 192 se precisar de ajuda.\"}}}";
  UtteranceInfo u;
  CHECK(parseUtterance(urgent, &u));
  CHECK(u.urgent);
  CHECK(u.title == "Parece urgente");
  UtteranceInfo n;
  CHECK(parseUtterance(kDone, &n));
  CHECK(!n.urgent);  // an ordinary phrase
  // Saying the words does not raise it: inside the transcript the quotes are escaped.
  const char* said =
      "{\"id\":\"utt_2\",\"status\":\"done\",\"transcript\":\"ele disse \\\"urgent\\\":true\",\"result\":{\"transcript\":\"ele disse \\\"urgent\\\":true\","
      "\"events\":[],\"actions\":[],\"urgent\":false,\"needs_confirmation\":false,\"ack\":{\"title\":\"Ouvi\",\"subtitle\":\"x\"}}}";
  UtteranceInfo w;
  CHECK(parseUtterance(said, &w));
  CHECK(!w.urgent);
  // Not finished yet: never urgent.
  UtteranceInfo p;
  CHECK(parseUtterance("{\"id\":\"utt_3\",\"status\":\"running\"}", &p));
  CHECK(!p.urgent);
}

static void test_parse_not_done_and_garbage() {
  UtteranceInfo u;
  CHECK(parseUtterance("{\"id\":\"utt_1\",\"status\":\"pending\",\"transcript\":\"x\",\"result\":null,\"error\":null}", &u));
  CHECK(u.status == UtteranceInfo::Status::Pending);
  CHECK(parseUtterance("{\"id\":\"utt_1\",\"status\":\"running\"}", &u));
  CHECK(u.status == UtteranceInfo::Status::Running);
  CHECK(parseUtterance("{\"id\":\"utt_1\",\"status\":\"failed\",\"error\":\"x\"}", &u));
  CHECK(u.status == UtteranceInfo::Status::Failed);
  CHECK(!parseUtterance("{\"error\":\"utterance_not_found\"}", &u));
  CHECK(!parseUtterance("", &u));
  CHECK(!parseUtterance("<html>502</html>", &u));
  // truncated while reading the title: no crash, and the ack is simply empty
  CHECK(parseUtterance("{\"status\":\"done\",\"result\":{\"ack\":{\"title\":\"Anot", &u));
  CHECK(u.title.empty());
}

int main() {
  test_rms_and_level();
  test_vad_starts_and_ends_with_hysteresis();
  test_vad_adapts_to_a_noisy_room();
  test_vad_floor_is_capped();
  test_segmenter_cuts_a_phrase_with_preroll_and_short_tail();
  test_segmenter_preroll_has_the_audio_before_the_voice();
  test_segmenter_drops_a_cough();
  test_segmenter_stops_when_the_buffer_is_full();
  test_wav_header();
  test_ascii_fold();
  test_parse_ingest_response();
  test_parse_done();
  test_parse_two_events_needs_confirmation_and_escapes();
  test_utf8_copy_never_cuts_a_letter();
  test_parse_urgent();
  test_parse_not_done_and_garbage();
  return report("listen_logic");
}
