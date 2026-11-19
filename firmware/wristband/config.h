// Settings of the wristband firmware. Wi-Fi and server details live in secrets.h (git-ignored):
// copy secrets.example.h to secrets.h and fill it in.
#pragma once
#include <stdint.h>

#include "secrets.h"  // WIFI_SSID, WIFI_PASSWORD, SERVER_HOST, SERVER_PORT, DEVICE_ID, DEVICE_TOKEN

constexpr uint32_t CLIP_SECONDS = 30;          // audio recorded after an impact (docs/24, decision D11)
constexpr uint32_t CLIP_SAMPLE_RATE = 16000;   // 16-bit mono: about 960 KB for 30 s
constexpr uint32_t CANCEL_MS = 20000;          // time the person has to cancel the alarm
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
#ifndef ENABLE_SERIAL_SIM
#define ENABLE_SERIAL_SIM 0
#endif
