// Settings of the wristband firmware. Wi-Fi and server details live in secrets.h (git-ignored):
// copy secrets.example.h to secrets.h and fill it in.
#pragma once
#include <stdint.h>

#include "secrets.h"  // WIFI_SSID, WIFI_PASSWORD, SERVER_HOST, SERVER_PORT, DEVICE_ID, DEVICE_TOKEN

constexpr uint32_t CLIP_SECONDS = 30;          // audio recorded after an impact (docs/24, decision D11)
constexpr uint32_t CLIP_SAMPLE_RATE = 16000;   // 16-bit mono: about 960 KB for 30 s
constexpr uint32_t CANCEL_MS = 5000;           // time the person has to cancel the alarm: 5 s for the final demo (was 20 s)
constexpr uint32_t SOS_HOLD_MS = 1500;         // hold button A this long for SOS
constexpr uint32_t HEARTBEAT_MS = 60000;       // battery and Wi-Fi report
constexpr uint32_t ACK_RETRY_MS = 3000;        // resend an event if the server has not acknowledged it
constexpr uint32_t LOOP_DELAY_MS = 8;          // about 100 samples per second

// The alarm beeps and the microphone may not work together on this board (spike S0 finds out).
// WARNING: while a clip records, clip.cpp always turns the speaker off (M5.Speaker.end()), so alarm
// beeps are silent whenever Wi-Fi is up and a clip records (the clip lasts 30 s, longer than
// CANCEL_MS). This flag only skips the tone() call during that time: it does not change that, so it
// is cosmetic for now. The real decision is open and tied to spike S0: screen-only alarm while
// recording, start the clip after the cancel window, or gate Speaker.end() by what S0 shows.
// Offline (no Wi-Fi, no clip) the local alarm works fully.
#ifndef PAUSE_BEEPS_WHILE_RECORDING
#define PAUSE_BEEPS_WHILE_RECORDING 1
#endif

// 1 = accept "SIM_FALL" and "SIM_SOS" on the USB serial port, for bench tests from the Mac.
// 1 = the server is reached over HTTPS / WSS (a deployed API, port 443). 0 = plain HTTP / WS (the API on a Mac in the same Wi-Fi).
// The connection is encrypted but the server certificate is not checked (no CA bundle on the device yet): fine for a pilot, not for production.
// Screen orientation: 0 = portrait (the redesign, 135 x 240). Try 2 if the screen comes out upside down on the wrist.
#ifndef DISPLAY_ROTATION
#define DISPLAY_ROTATION 0
#endif

#ifndef SERVER_TLS
#define SERVER_TLS 0
#endif

#ifndef ENABLE_SERIAL_SIM
#define ENABLE_SERIAL_SIM 0
#endif

// ---- listening: press B, speak, the wristband sends each phrase and acts (docs/27-active-listening-api.md) ----
// 1 = build the listening feature. 0 = the sketch behaves as stage 2 (B simulates a fall).
#ifndef ENABLE_LISTEN
#define ENABLE_LISTEN 1
#endif
// Who the phrases belong to on the server (the person the wristband is on).
#ifndef LISTEN_PERSON_ID
#define LISTEN_PERSON_ID "person_seu_jose"
#endif
constexpr uint32_t LISTEN_IDLE_MS = 60000;          // the session ends after this long without speech
constexpr uint32_t LISTEN_SESSION_MAX_MS = 300000;  // and never lasts longer than this (battery)
constexpr uint32_t LISTEN_MAX_PHRASE_S = 12;        // a phrase is cut here if the person does not pause
constexpr uint32_t LISTEN_HANG_MS = 2000;           // silence that ends a phrase: a pause to think mid-sentence must not cut it
constexpr uint32_t LISTEN_MIN_VOICE_MS = 400;       // less voiced audio than this is a cough or a bump: dropped
constexpr uint32_t LISTEN_PREROLL_MS = 300;         // audio kept from before the voice, so the first syllable is not lost
constexpr uint32_t LISTEN_TAIL_MS = 160;            // silence kept after the last word
constexpr uint32_t BTN_B_HOLD_MS = 2000;            // hold B this long to simulate a fall (a short press listens)
// Microphone sensitivity: speech must be louder than this (RMS of 16-bit samples) and than the room's noise.
// Started from bench measurements (room noise of about 250 to 350 RMS); check it with a real voice at 10 to 30 cm: see docs/27 and the serial log ("listen: rms=").
#ifndef LISTEN_MIN_RMS
#define LISTEN_MIN_RMS 250
#endif
// M5Unified microphone settings used while listening (the defaults of the library are 2, 16 and 0).
#ifndef LISTEN_MIC_OVERSAMPLING
#define LISTEN_MIC_OVERSAMPLING 2
#endif
#ifndef LISTEN_MIC_MAGNIFICATION
#define LISTEN_MIC_MAGNIFICATION 16
#endif
#ifndef LISTEN_MIC_NOISE_FILTER
#define LISTEN_MIC_NOISE_FILTER 0
#endif
