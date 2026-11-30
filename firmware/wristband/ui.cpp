#include "ui.h"

#include <M5Unified.h>
#include <math.h>
#include <string.h>

#include "fonts.h"

#if ENABLE_SERIAL_SIM
#include <mbedtls/base64.h>
#endif

namespace ui {
namespace {

constexpr int W = 135;
constexpr int H = 240;
constexpr int PAD = 8;
constexpr int TEXT_W = W - 2 * PAD;

// Colours of the spec v2 (RGB 24-bit), turned into the panel's RGB565.
constexpr uint32_t C_BG = 0x1D1729, C_INK = 0xFFFFFF, C_MUT = 0x9C93AE, C_DIM = 0x6E6680, C_LIL = 0xB79CF0,
                   C_RED = 0xC4392B, C_GRN = 0x2E9E6B, C_AMB = 0xE5A93A;

uint16_t rgb(uint32_t c) { return lgfx::color565((c >> 16) & 0xFF, (c >> 8) & 0xFF, c & 0xFF); }
/// `fg` over `bg` with opacity `a` (0..1): the spec's translucent rings, drawn on a plain background.
uint16_t mix(uint32_t fg, uint32_t bg, float a) {
  auto ch = [&](int s) { return (uint8_t)(((fg >> s) & 0xFF) * a + ((bg >> s) & 0xFF) * (1 - a)); };
  return lgfx::color565(ch(16), ch(8), ch(0));
}

M5Canvas canvas(&M5.Display);
bool ready = false;

enum Font { ON7B, ON8, ON9, ON10, ON10S, ON16S, ON20S, ON22B, ON24S, ON34S, ON44X, NR13I, NR16I, NR22I, FONT_COUNT };
const uint8_t* const kFontData[FONT_COUNT] = {nolie_fonts::on7b,  nolie_fonts::on8,   nolie_fonts::on9,   nolie_fonts::on10,
                                              nolie_fonts::on10s, nolie_fonts::on16s, nolie_fonts::on20s, nolie_fonts::on22b,
                                              nolie_fonts::on24s, nolie_fonts::on34s, nolie_fonts::on44x, nolie_fonts::nr13i,
                                              nolie_fonts::nr16i, nolie_fonts::nr22i};
const uint32_t kFontSize[FONT_COUNT] = {sizeof(nolie_fonts::on7b),  sizeof(nolie_fonts::on8),   sizeof(nolie_fonts::on9),
                                        sizeof(nolie_fonts::on10),  sizeof(nolie_fonts::on10s), sizeof(nolie_fonts::on16s),
                                        sizeof(nolie_fonts::on20s), sizeof(nolie_fonts::on22b), sizeof(nolie_fonts::on24s),
                                        sizeof(nolie_fonts::on34s), sizeof(nolie_fonts::on44x), sizeof(nolie_fonts::nr13i),
                                        sizeof(nolie_fonts::nr16i), sizeof(nolie_fonts::nr22i)};
lgfx::PointerWrapper fontData[FONT_COUNT];
lgfx::VLWfont fonts[FONT_COUNT];

uint32_t screenBg = C_BG;

void use(Font f, uint32_t fg) {
  canvas.setFont(&fonts[f]);
  canvas.setTextColor(rgb(fg), rgb(screenBg));  // smooth text blends into the known background
}

void clear(uint32_t bg) {
  screenBg = bg;
  canvas.fillScreen(rgb(bg));
}

void push() { canvas.pushSprite(0, 0); }

/// One line of text. datum: top_left, top_center, top_right.
void text(Font f, uint32_t fg, int x, int y, const char* s, lgfx::textdatum_t datum = lgfx::top_left) {
  if (!s || !*s) return;
  use(f, fg);
  canvas.setTextDatum(datum);
  canvas.drawString(s, x, y);
}

/// Word-wrapped text inside `width` (explicit '\n' breaks too). Returns the y below the last line.
int wrap(Font f, uint32_t fg, int x, int y, int width, const char* s, int lineH, int maxLines = 6, bool center = false) {
  if (!s || !*s) return y;
  use(f, fg);
  canvas.setTextDatum(center ? lgfx::top_center : lgfx::top_left);
  char line[160] = "";
  char word[80];
  int lines = 0;
  const char* p = s;
  auto flush = [&]() {
    if (lines < maxLines) canvas.drawString(line, center ? x + width / 2 : x, y);
    y += lineH;
    lines++;
    line[0] = '\0';
  };
  while (*p) {
    size_t n = 0;
    while (p[n] && p[n] != ' ' && p[n] != '\n' && n < sizeof(word) - 1) n++;
    memcpy(word, p, n);
    word[n] = '\0';
    char probe[240];
    snprintf(probe, sizeof(probe), "%s%s%s", line, line[0] ? " " : "", word);
    if (line[0] && canvas.textWidth(probe) > width) {
      flush();
      snprintf(line, sizeof(line), "%s", word);
    } else {
      snprintf(line, sizeof(line), "%s", probe);
    }
    p += n;
    if (*p == '\n') {
      flush();
      p++;
    } else if (*p == ' ') {
      p++;
    }
  }
  if (line[0]) flush();
  return y;
}

// ---- the button bar ----------------------------------------------------------------------------------------------

void key(int x, int y, char letter, uint32_t fg) {
  canvas.drawRoundRect(x, y, 10, 10, 2, rgb(fg));
  char s[2] = {letter, '\0'};
  text(ON7B, fg, x + 5, y + 1, s, lgfx::top_center);
}

void bar(const Bar& b, uint32_t fg = C_INK) {
  const int y = H - 5 - 11;  // 12 px high, 5 px from the bottom
  if (b.a) {
    key(6, y, 'A', fg);
    text(ON8, fg, 6 + 10 + 3, y + 1, b.a);
  }
  if (b.b) {
    key(W - 6 - 10, y, 'B', fg);
    text(ON8, fg, W - 6 - 10 - 3, y + 1, b.b, lgfx::top_right);
  } else if (b.note) {
    text(ON8, screenBg == C_BG ? C_MUT : fg, W - 6, y + 1, b.note, lgfx::top_right);
  }
}

// ---- icons -------------------------------------------------------------------------------------------------------

void ring(int cx, int cy, int r, float w, uint16_t c) { canvas.fillArc(cx, cy, r, r - (int)w, 0, 360, c); }

void checkIcon(int cx, int cy, uint32_t fg) {
  ring(cx, cy, 8, 1.5f, rgb(fg));
  canvas.drawWideLine(cx - 4, cy, cx - 1, cy + 3, 0.8f, rgb(fg));
  canvas.drawWideLine(cx - 1, cy + 3, cx + 4, cy - 3, 0.8f, rgb(fg));
}

void questionIcon(int cx, int cy, uint32_t fg) {
  ring(cx, cy, 8, 1.5f, rgb(fg));
  text(ON10S, fg, cx, cy - 6, "?", lgfx::top_center);
}

void wifiIcon(int x, int y, uint32_t fg, bool off) {
  // three arcs over a dot, 12 x 9; crossed out when offline
  const int cx = x + 6, cy = y + 9;
  for (int r : {9, 6, 3}) canvas.fillArc(cx, cy, r, r - 1, 225, 315, rgb(fg));
  canvas.fillCircle(cx, cy - 1, 1, rgb(fg));
  if (off) canvas.drawWideLine(x, y, x + 12, y + 9, 0.6f, rgb(fg));
}

void batteryIcon(int x, int y, int w, int h, uint32_t fg, int pct, bool segments) {
  canvas.drawRoundRect(x, y, w, h, 2, rgb(fg));
  canvas.fillRect(x + w, y + h / 3, 2, h - 2 * (h / 3), rgb(fg));
  if (segments) {
    const int n = pct >= 88 ? 4 : pct >= 63 ? 3 : pct >= 38 ? 2 : pct > 5 ? 1 : 0;
    const int sw = (w - 2 - 5) / 4;
    for (int i = 0; i < n; i++) canvas.fillRect(x + 2 + i * (sw + 1), y + 2, sw, h - 4, rgb(fg));
  } else {
    canvas.fillRect(x + 2, y + 2, (w - 4) * (pct < 0 ? 0 : pct > 100 ? 100 : pct) / 100, h - 4, rgb(fg));
  }
}

void pill(int x, int y, const char* label, uint32_t bg, uint32_t fg, bool dot) {
  use(ON7B, fg);
  const int tw = canvas.textWidth(label);
  const int w = tw + 10 + (dot ? 6 : 0);
  canvas.fillRoundRect(x, y, w, 11, 5, rgb(bg));
  int tx = x + 5;
  if (dot) {
    canvas.fillCircle(tx + 2, y + 5, 2, rgb(fg));
    tx += 6;
  }
  canvas.setTextColor(rgb(fg), rgb(bg));
  canvas.setTextDatum(lgfx::top_left);
  canvas.drawString(label, tx, y + 2);
}

}  // namespace

// ---- setup -------------------------------------------------------------------------------------------------------

void begin() {
  M5.Display.setRotation(DISPLAY_ROTATION);
  canvas.setColorDepth(16);
  canvas.setPsram(true);
  ready = canvas.createSprite(W, H) != nullptr;
  for (int i = 0; i < FONT_COUNT; i++) {
    fontData[i].set(kFontData[i], kFontSize[i]);
    fonts[i].loadFont(&fontData[i]);
  }
  light(true);
}

void light(bool bright) { M5.Display.setBrightness(bright ? 180 : 40); }

// ---- the screens -------------------------------------------------------------------------------------------------

void boot(const char* greeting, const char* name) {
  if (!ready) return;
  clear(C_BG);
  ring(67, 79, 11, 2.5f, rgb(C_LIL));
  canvas.fillCircle(67, 79, 5, rgb(C_LIL));
  text(NR16I, C_INK, 67, 100, greeting, lgfx::top_center);
  text(ON16S, C_INK, 67, 119, name, lgfx::top_center);
  push();
}

void home(const char* clock, const char* weekday, const char* date, int battery, bool online, const char* status,
          bool statusWarn, Bar b) {
  if (!ready) return;
  clear(C_BG);
  wifiIcon(PAD, 8, online ? C_MUT : C_AMB, !online);
  char pct[8];
  snprintf(pct, sizeof(pct), "%d%%", battery < 0 ? 0 : battery);
  batteryIcon(W - PAD - 16, 9, 14, 8, battery <= 15 ? C_AMB : C_MUT, battery, false);
  text(ON8, battery <= 15 ? C_AMB : C_MUT, W - PAD - 20, 8, pct, lgfx::top_right);
  text(ON34S, C_INK, PAD, 36, clock);
  text(ON10, C_LIL, PAD, 78, weekday);
  text(ON10, C_MUT, PAD, 91, date);
  canvas.fillCircle(PAD + 3, 143, 3, rgb(statusWarn ? C_AMB : C_LIL));
  text(ON10, C_INK, PAD + 10, 137, status);
  bar(b);
  push();
}

void listening(const char* title, const char* hint, float level, uint32_t ms, Bar b) {
  if (!ready) return;
  clear(C_BG);
  if (level < 0) level = 0;
  if (level > 1) level = 1;
  const int cx = 67, cy = 73, r0 = 31;
  const float t = ms / 1000.0f;
  // Two soft halos that grow with the voice, then the outline of the blob that wobbles with it.
  const int h1 = 6 + (int)(6 * level), h2 = 8 + (int)(8 * level);
  canvas.fillArc(cx, cy, r0 + 2 + h1 + h2, r0 + 2 + h1, 0, 360, mix(C_LIL, C_BG, 0.07f));
  canvas.fillArc(cx, cy, r0 + 2 + h1, r0 + 2, 0, 360, mix(C_LIL, C_BG, 0.15f));
  const float amp = 0.03f + 0.16f * level;
  const int N = 48;
  float px = 0, py = 0, fx = 0, fy = 0;
  for (int i = 0; i <= N; i++) {
    const float a = 2 * (float)M_PI * i / N;
    const float r = r0 * (1 + amp * (0.55f * sinf(3 * a + t * 1.7f) + 0.3f * sinf(5 * a - t * 2.3f) + 0.15f * sinf(2 * a + t * 1.1f)));
    const float x = cx + r * cosf(a), y = cy + r * sinf(a);
    if (i == 0) {
      fx = x;
      fy = y;
    } else {
      canvas.drawWideLine((int)px, (int)py, (int)x, (int)y, 1.0f, rgb(C_INK));
    }
    px = x;
    py = y;
  }
  canvas.drawWideLine((int)px, (int)py, (int)fx, (int)fy, 1.0f, rgb(C_INK));
  text(ON10, C_INK, cx, 148, title, lgfx::top_center);
  text(ON8, C_MUT, cx, 162, hint, lgfx::top_center);
  bar(b);
  push();
}

void working(const char* label, uint32_t ms) {
  if (!ready) return;
  clear(C_BG);
  const int cx = 67, cy = 80;
  ring(cx, cy, 20, 3, mix(C_LIL, C_BG, 0.25f));
  const int a = (int)(ms / 3) % 360;
  canvas.fillArc(cx, cy, 20, 17, a, a + 90, rgb(C_LIL));
  text(ON10, C_INK, cx, 140, label, lgfx::top_center);
  push();
}

void noted(const char* quote, const char* line, bool sure, float windowLeft, Bar b) {
  if (!ready) return;
  clear(C_BG);
  if (sure) checkIcon(PAD + 8, 22, C_LIL);
  else questionIcon(PAD + 8, 22, C_AMB);
  char q[200];
  snprintf(q, sizeof(q), "“%s”", quote ? quote : "");
  int y = wrap(NR13I, C_INK, PAD, 38, TEXT_W, q, 16, 6);
  wrap(ON10, C_INK, PAD, y + 18, TEXT_W, line, 13, 4);
  if (windowLeft >= 0) {
    const int x0 = 6, w = W - 12, y0 = H - 20 - 2;
    canvas.fillRect(x0, y0, w, 2, mix(C_INK, C_BG, 0.15f));
    canvas.fillRect(x0, y0, (int)(w * (windowLeft > 1 ? 1 : windowLeft)), 2, rgb(C_LIL));
  }
  bar(b);
  push();
}

void message(const char* title, const char* body, Bar b) {
  if (!ready) return;
  clear(C_BG);
  int y = wrap(ON16S, C_INK, PAD, 66, TEXT_W, title, 18, 3);
  wrap(ON10, C_MUT, PAD, y + 6, TEXT_W, body, 13, 5);
  bar(b);
  push();
}

void fallCheck(int secondsLeft, int totalSeconds, Bar b) {
  if (!ready) return;
  clear(C_RED);
  text(ON20S, C_INK, 67, 14, "Tudo bem?", lgfx::top_center);
  const int cx = 67, cy = 80;
  ring(cx, cy, 32, 4, mix(C_INK, C_RED, 0.25f));
  const float frac = totalSeconds > 0 ? (float)secondsLeft / totalSeconds : 0;
  if (frac > 0) canvas.fillArc(cx, cy, 32, 28, 270, 270 + 360 * (frac > 1 ? 1 : frac), rgb(C_INK));
  char n[6];
  snprintf(n, sizeof(n), "%d", secondsLeft < 0 ? 0 : secondsLeft);
  text(ON22B, C_INK, cx, cy - 13, n, lgfx::top_center);
  wrap(ON9, C_INK, PAD, 122, TEXT_W, "Se estiver bem, aperte A.", 12, 2, true);
  bar(b);
  push();
}

void sos(const char* title, const char* body, Bar b) {
  if (!ready) return;
  clear(C_RED);
  pill(PAD, 8, "SOS", C_INK, C_RED, false);
  int y = wrap(ON16S, C_INK, PAD, 29, TEXT_W, title, 18, 4);
  wrap(ON10, C_INK, PAD, y + 8, TEXT_W, body, 13, 4);
  bar(b);
  push();
}

void calling(const char* chip, const char* title, const Row* rows, int count, Bar b) {
  if (!ready) return;
  clear(C_BG);
  pill(PAD, 8, chip, C_RED, C_INK, true);
  int y = wrap(ON16S, C_INK, PAD, 27, TEXT_W, title, 18, 3) + 10;
  for (int i = 0; i < count && i < 5; i++) {
    const uint32_t name = rows[i].tone == 2 ? C_MUT : C_INK;
    const uint32_t state = rows[i].tone == 1 ? C_LIL : C_MUT;
    text(ON9, name, PAD, y, rows[i].name);
    text(ON9, state, W - PAD, y, rows[i].state, lgfx::top_right);
    y += 14;
  }
  bar(b);
  push();
}

void helpComing(const char* title, const char* body, Bar b) {
  if (!ready) return;
  clear(C_GRN);
  checkIcon(PAD + 8, 22, C_INK);
  int y = wrap(ON16S, C_INK, PAD, 38, TEXT_W, title, 18, 3);
  y = wrap(ON10, C_INK, PAD, y + 6, TEXT_W, body, 13, 3);
  text(NR13I, C_INK, PAD, y + 14, "Fique onde está.");
  bar(b);
  push();
}

void allGood(const char* body, Bar b) {
  if (!ready) return;
  clear(C_BG);
  text(NR22I, C_LIL, PAD, 16, "Que bom.");
  wrap(ON10, C_INK, PAD, 52, TEXT_W, body, 13, 5);
  bar(b);
  push();
}

void noAnswer(Bar b) {
  if (!ready) return;
  clear(C_RED);
  text(ON10S, C_INK, PAD, 8, "Ninguém atendeu.");
  text(ON10, C_INK, PAD, 21, "Ligue para o SAMU");
  text(ON44X, C_INK, PAD - 2, 40, "192");
  wrap(ON9, C_INK, PAD, 100, TEXT_W, "Continuo chamando a família.", 12, 2);
  bar(b);
  push();
}

void batteryLow(int pct, Bar b) {
  if (!ready) return;
  clear(C_BG);
  batteryIcon(PAD, 14, 20, 10, C_AMB, pct, false);
  int y = wrap(ON16S, C_INK, PAD, 32, TEXT_W, "Bateria fraca", 18, 2);
  y = wrap(ON10, C_INK, PAD, y + 6, TEXT_W, "Coloque para carregar hoje.", 13, 3);
  char s[24];
  snprintf(s, sizeof(s), "%d%% restante", pct < 0 ? 0 : pct);
  text(ON8, C_AMB, PAD, y + 20, s);
  bar(b);
  push();
}

void charging(int pct) {
  if (!ready) return;
  clear(C_BG);
  batteryIcon(67 - 18, 64, 34, 16, C_LIL, pct, true);
  char s[8];
  snprintf(s, sizeof(s), "%d%%", pct < 0 ? 0 : pct);
  text(ON24S, C_INK, 67, 90, s, lgfx::top_center);
  text(ON10, C_MUT, 67, 120, "Carregando", lgfx::top_center);
  push();
}

void offline(const char* body, Bar b) {
  if (!ready) return;
  clear(C_BG);
  wifiIcon(PAD, 14, C_AMB, true);
  int y = wrap(ON16S, C_INK, PAD, 32, TEXT_W, "Sem conexão", 18, 2);
  y = wrap(ON10, C_INK, PAD, y + 6, TEXT_W, body, 13, 4);
  text(ON8, C_MUT, PAD, y + 16, "Tentando de novo…");
  bar(b);
  push();
}

void holdHint(const char* title, const char* body) {
  if (!ready) return;
  clear(C_BG);
  int y = wrap(ON16S, C_INK, PAD, 80, TEXT_W, title, 18, 3, true);
  wrap(ON10, C_MUT, PAD, y + 6, TEXT_W, body, 13, 3, true);
  push();
}

#if ENABLE_SERIAL_SIM
void dumpLastScreen() {
  if (!ready) return;
  const uint8_t* px = (const uint8_t*)canvas.getBuffer();
  Serial.printf("SHOT BEGIN %d %d\n", W, H);
  unsigned char out[380];
  for (int y = 0; y < H; y++) {
    size_t olen = 0;
    mbedtls_base64_encode(out, sizeof(out), &olen, px + y * W * 2, W * 2);
    out[olen] = 0;
    Serial.print("S:");
    Serial.println((const char*)out);
  }
  Serial.println("SHOT END");
}
#endif

}  // namespace ui
