#pragma once
#include <stdint.h>

#include "config.h"

/**
 * The wristband's screens (portrait, 135 x 240), as in the Product Designer's spec v2
 * (~/OpenBot/Shared/nolie-pulseira-redesign/spec.md, which corrects the Paper file "Telas da pulseira").
 *
 * Each call draws a whole screen into an off-screen canvas and pushes it at once: nothing flickers. Text is UTF-8 and
 * the fonts have Portuguese accents (fonts.h, made by firmware/tools/make_vlw.py).
 *
 * The button bar: 12 px high at the bottom, A on the left, B on the right, one line that never wraps. A label set to
 * nullptr hides that key; a screen with no action has no bar.
 */
namespace ui {

struct Bar {
  const char* a = nullptr;     // label of A (front button), at most 8 letters
  const char* b = nullptr;     // label of B (side button)
  const char* note = nullptr;  // grey text on the right when B has no label ("segure A: SOS")
};

/// A row of the "calling the family" list. tone: 0 = done (white), 1 = now (lavender), 2 = later (grey).
struct Row {
  const char* name;
  const char* state;
  uint8_t tone;
};

void begin();
/// Screen light: full or dim (dim saves battery on the resting screen).
void light(bool bright);

void boot(const char* greeting, const char* name);                                                    // 01
void home(const char* clock, const char* weekday, const char* date, int battery, bool online,
          const char* status, bool statusWarn, Bar bar);                                               // 02
void listening(const char* title, const char* hint, float level, uint32_t ms, Bar bar);               // 03
void working(const char* text, uint32_t ms);                                                          // 03d
/// 04 (sure = true: check mark) and 04b (sure = false: question mark). windowLeft 0..1 draws the 10 s line; <0 none.
void noted(const char* quote, const char* line, bool sure, float windowLeft, Bar bar);
void message(const char* title, const char* body, Bar bar);                                           // 04c, 04d
void fallCheck(int secondsLeft, int totalSeconds, Bar bar);                                           // 05
void sos(const char* title, const char* body, Bar bar);                                               // 05b
void calling(const char* chip, const char* title, const Row* rows, int count, Bar bar);               // 06
void helpComing(const char* title, const char* body, Bar bar);                                        // 07
void allGood(const char* body, Bar bar);                                                              // 08
void noAnswer(Bar bar);                                                                                // 09
void batteryLow(int pct, Bar bar);                                                                     // 10
void charging(int pct);                                                                                // 11
void offline(const char* body, Bar bar);                                                              // 12
/// While a button is held down: what releasing it will do ("Solte para simular queda").
void holdHint(const char* title, const char* body);

#if ENABLE_SERIAL_SIM
/// Bench: sends the last screen over the serial port ("SHOT" lines, base64 RGB565), to see it on a computer.
void dumpLastScreen();
#endif

}  // namespace ui
