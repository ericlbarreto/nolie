// The listening feature: press B, the wristband listens, cuts each phrase at the silence after it, sends it to the
// server (POST /api/voice/v1/ingest/audio) and shows what the server understood. The decisions stay on the server:
// the wristband only hears, sends and shows. The pure logic is in listen_logic.h (tested on the Mac).
#pragma once
#include <stdint.h>

#include "config.h"

namespace nolie {

enum class ListenState : uint8_t {
  Off,        // no session
  Listening,  // waiting for someone to speak
  Speaking,   // a phrase is being recorded
  Sending,    // a phrase is being uploaded
  Waiting,    // the server received it and is analysing it
  Composing,  // the agent is preparing the answer (the server says "running")
  Result,     // the last answer is on screen
};

struct ListenView {
  bool active = false;           // a session is running
  ListenState state = ListenState::Off;
  uint8_t level = 0;             // microphone level 0..100
  uint8_t phrases = 0;           // phrases the server answered this session
  char title[96] = "";           // last answer, UTF-8 ("Anotei: remédio da pressão acabou")
  char subtitle[128] = "";
  char quote[192] = "";          // what was heard (the transcript), UTF-8
  bool heardNothing = false;     // the answer has no event: "Não entendi" / "Ouvi, mas não vi o que anotar"
  char note[32] = "";            // a short status or error ("sem rede", "nao entendi", "Certo!")
  uint32_t decisionLeftMs = 0;   // > 0: A (Certo) and B (Corrigir) are accepted for this long
  bool needsCaregiver = false;   // the answer waits for a caregiver: Certo would not release it
  uint32_t idleLeftMs = 0;       // the session ends when this reaches 0
};

/// Creates the tasks. Call once, after M5.begin(), when the server is configured.
void listenBegin();

/// Starts a session. With onePhrase the session ends after the first phrase (the button flow); without it, it keeps
/// listening phrase after phrase until stopped or idle. False if one is running, a clip is recording, there is no
/// Wi-Fi or no memory.
bool listenStart(bool onePhrase = true);

/// Ends the session at the person's request: the microphone stops, phrases already cut still go out.
void listenStop();

/// Ends the session now and returns once the microphone is free (a fall must be able to record its clip).
void listenAbort();

bool listenActive();
ListenView listenView();

/// "Certo" (true) or "Corrigir" (false) for the last answer, while its correction window is open.
/// Returns false if there is nothing to decide.
bool listenDecide(bool ok);
/// True once after the server answered that a phrase was urgent ("socorro, cai"). The caller runs the "Voce esta bem?" alarm.
bool listenTakeUrgent();

#if ENABLE_SERIAL_SIM
/// Bench only: records the next `ms` milliseconds as ONE phrase, without the speech detector, and sends it. Answers the
/// question "does the microphone capture intelligible speech?" independently of the detector's thresholds.
void listenBenchRecord(uint32_t ms);
/// Bench only: microphone settings for the next session (oversampling, magnification, noise filter).
void listenBenchMic(int oversampling, int magnification, int noiseFilter);
#endif

}  // namespace nolie
