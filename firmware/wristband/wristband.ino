// Nolie wristband, stage 1 (docs/superpowers/specs/2026-11-19-fall-incident-system-design.md).
//
// The detector (detector.h) and the local alarm work as they did in the calibrated v2 firmware.
// New: every step is also SENT to the server (net.h, protocol.h) and the 30 s after an impact are
// recorded and streamed (clip.h).
//
// Stage 2 (triage): while the alarm counts down the screen asks "Voce esta bem?": A = "estou bem" (cancels),
// B = "preciso de ajuda" (alerts the family at once). The server can show a short message (who was told) and
// make the wristband beep.
// Buttons in MONITOR: hold A for 1.5 s = SOS; B (right side) simulates a fall.
// Optional: with ENABLE_SERIAL_SIM=1, the serial commands SIM_FALL and SIM_SOS do the same.

#include <M5Unified.h>
#include <esp_system.h>

#include "clip.h"
#include "config.h"
#include "detector.h"
#include "net.h"
#include "protocol.h"

using namespace nolie;

enum class Mode { MONITOR, CHECKING, ALARM, SENT };

static Mode mode = Mode::MONITOR;
static uint32_t modeSince = 0;
static Detector detector;

static char bootId[12];
static uint32_t seq = 0;

static std::string incidentRef;  // id of the fall_detected event of the current fall
static float impactG = 0;
static char sentReason[12] = "";

// A short message from the server (who was told, who answered), shown at the bottom of the screen for a while.
static char visorText[64] = "";
static uint32_t visorUntil = 0;
static uint32_t lastVisorDraw = 0;

static uint32_t lastBeep = 0;
static uint32_t lastDraw = 0;
static uint32_t lastHeartbeat = 0;
static uint32_t lastBanner = 0;
// false when DEVICE_ID or the boot id is invalid: network, events and clips are then off, but the
// detector and the local alarm keep working (the wristband must stay autonomous).
static bool serverOk = true;

static EventHeader nextHeader() {
  seq++;
  return EventHeader{DEVICE_ID, bootId, seq, (uint32_t)millis()};
}

// The builders return an empty string when they refuse a message (invalid id, overflow):
// drop it and log, never queue or send it. Returns true if the message was queued.
static bool emit(const EventHeader& h, const std::string& json, bool heartbeat = false) {
  if (!serverOk) return false;  // network is off (config error): nothing to send, alarm is unaffected
  if (json.empty()) {
    Serial.printf("ERRO: mensagem recusada pelo protocolo, descartada (seq %u)\n", (unsigned)h.seq);
    return false;
  }
  const std::string id = eventId(h);
  if (id.empty()) {
    Serial.printf("ERRO: id de evento vazio, mensagem descartada (seq %u)\n", (unsigned)h.seq);
    return false;
  }
  netEnqueueEvent(id, json, heartbeat);
  Serial.println(json.c_str());
  return true;
}

static void setMode(Mode next) {
  mode = next;
  modeSince = millis();
  lastDraw = 0;
  M5.Display.fillScreen(TFT_BLACK);
}

static void beep(int freq, int ms) {
#if PAUSE_BEEPS_WHILE_RECORDING
  if (clipRecording()) return;
#endif
  M5.Speaker.tone(freq, ms);
}

// ---- what happens when a fall is sensed ----------------------------------------------------

static void onImpact(float g, bool strong, uint32_t freeFallMs) {
  impactG = g;
  EventHeader h = nextHeader();
  incidentRef = eventId(h);
  bool queued = emit(h, jsonFallDetected(h, g, strong, freeFallMs));
  // If fall_detected was dropped there is no incident on the server to attach the clip to:
  // record it without a reference (jsonAudioStart omits an empty incident_ref).
  if (serverOk) clipStart(queued ? incidentRef : std::string());  // 30 s of audio, streamed while recording
  setMode(Mode::CHECKING);
}

static void onChecked(float mad, float gyroMedian, bool calm) {
  EventHeader h = nextHeader();
  emit(h, jsonFallChecked(h, incidentRef, mad, gyroMedian, calm));
  if (calm) {
    setMode(Mode::ALARM);
    beep(2000, 200);
  } else {
    detector.reset();
    setMode(Mode::MONITOR);
  }
}

static void sendSos() {
  EventHeader h = nextHeader();
  emit(h, jsonSos(h));
  impactG = 0;
  snprintf(sentReason, sizeof(sentReason), "SOS");
  beep(1500, 800);
  setMode(Mode::SENT);
}

// A pretend fall for demos and bench tests: same path as a real one.
static void simulateFall() {
  Serial.println("SIMULACAO de queda");
  onImpact(9.99f, true, 0);
  onChecked(0.009f, 3.0f, true);
}

// ---- screens -------------------------------------------------------------------------------

static void drawMonitor(float mag) {
  if (millis() - lastDraw < 250) return;
  lastDraw = millis();
  auto& d = M5.Display;
  d.setTextSize(2);
  d.setCursor(0, 0);
  d.setTextColor(TFT_GREEN, TFT_BLACK);
  d.println("MONITORANDO    ");
  d.setTextColor(TFT_WHITE, TFT_BLACK);
  d.printf("|a| %4.2f g   \n", mag);
  d.printf("Bateria %3d%%  \n", (int)M5.Power.getBatteryLevel());
  d.setTextColor(netConnected() ? TFT_GREEN : TFT_ORANGE, TFT_BLACK);
  d.println(netConnected() ? "online     " : "sem rede   ");
  d.setTextSize(1);
  d.setTextColor(TFT_DARKGREY, TFT_BLACK);
  d.println("A (segurar): SOS   B: simular");
}

static void drawChecking() {
  if (millis() - lastDraw < 300) return;
  lastDraw = millis();
  M5.Display.setTextSize(2);
  M5.Display.setCursor(0, 0);
  M5.Display.setTextColor(TFT_YELLOW, TFT_BLACK);
  M5.Display.println("Impacto!");
  M5.Display.println("Conferindo...");
}

static void drawAlarm() {
  uint32_t elapsed = millis() - modeSince;
  int left = elapsed >= CANCEL_MS ? 0 : (CANCEL_MS - elapsed + 999) / 1000;
  if (millis() - lastDraw < 200) return;
  lastDraw = millis();
  auto& d = M5.Display;
  bool flash = (millis() / 400) % 2;
  uint16_t bg = flash ? TFT_RED : TFT_MAROON;
  d.fillScreen(bg);
  d.setTextColor(TFT_WHITE, bg);
  d.setTextSize(2);
  d.setCursor(4, 6);
  d.println("Voce esta bem?");
  d.setTextSize(4);
  d.setCursor(90, 34);
  d.printf("%d", left);
  d.setTextSize(2);
  d.setCursor(4, 86);
  d.println("A: estou bem");
  d.setCursor(4, 108);
  d.println("B: preciso de ajuda");
}

static void drawSent() {
  if (millis() - lastDraw < 500) return;
  lastDraw = millis();
  auto& d = M5.Display;
  d.setTextSize(2);
  d.setCursor(0, 0);
  d.setTextColor(TFT_RED, TFT_BLACK);
  d.println("ALERTA ENVIADO");
  d.setTextColor(TFT_WHITE, TFT_BLACK);
  d.printf("Motivo: %s\n", sentReason);
  d.setTextColor(netConnected() ? TFT_GREEN : TFT_ORANGE, TFT_BLACK);
  d.println(netConnected() ? "online" : "sem rede (na fila)");
  d.setTextSize(1);
  d.setTextColor(TFT_DARKGREY, TFT_BLACK);
  d.println("\nA: voltar a monitorar");
}

// Persistent banner on the bottom line, redrawn so the alarm screens (which clear the display) never hide it.
static void drawConfigBanner() {
  if (serverOk || millis() - lastBanner < 200) return;
  lastBanner = millis();
  M5.Display.setTextSize(1);
  M5.Display.setTextColor(TFT_WHITE, TFT_RED);
  M5.Display.setCursor(0, 125);
  M5.Display.print("CONFIG ERR: server events off");
}

// ---- messages from the server ----------------------------------------------------------------

static void handleCommand(const ServerCommand& c) {
  if (c.name == "show_message") {
    snprintf(visorText, sizeof(visorText), "%s", c.text.c_str());
    const int seconds = c.seconds < 1 ? 1 : (c.seconds > 60 ? 60 : c.seconds);
    visorUntil = millis() + (uint32_t)seconds * 1000;
    lastVisorDraw = 0;
  } else if (c.name == "ring") {
    const int seconds = c.seconds < 1 ? 1 : (c.seconds > 30 ? 30 : c.seconds);
    beep(2000, seconds * 1000);
  }
}

// The bottom of the screen shows the server's message while it is fresh. The alarm screen clears the whole
// display on its own, so this is drawn on the monitor and sent screens only. The font has no accents.
static void drawServerMessage() {
  if (millis() - lastVisorDraw < 500) return;
  lastVisorDraw = millis();
  auto& d = M5.Display;
  const bool active = visorText[0] != '\0' && (int32_t)(visorUntil - millis()) > 0;
  d.fillRect(0, 84, d.width(), 50, TFT_BLACK);
  if (!active) return;
  d.setTextSize(2);
  d.setTextColor(TFT_CYAN, TFT_BLACK);
  d.setCursor(0, 86);
  d.print(visorText);
}

// ---- setup and loop ------------------------------------------------------------------------

void setup() {
  auto cfg = M5.config();
  M5.begin(cfg);
  Serial.begin(115200);
  M5.Display.setRotation(1);
  M5.Speaker.setVolume(200);

  if (!M5.Imu.isEnabled()) {
    M5.Display.setTextColor(TFT_RED, TFT_BLACK);
    M5.Display.println("IMU nao encontrado");
    Serial.println("ERRO: IMU nao encontrado");
    while (true) delay(1000);
  }

  snprintf(bootId, sizeof(bootId), "%08lx", (unsigned long)esp_random());
  // DEVICE_ID and the boot id go into every message: if either is invalid the protocol refuses all of them.
  // Do NOT halt: switch the server features off, keep detector and local alarm running.
  serverOk = detail::validId(DEVICE_ID) && detail::validId(bootId);
  if (serverOk) {
    netBegin(bootId);
    clipBegin(bootId);
  } else {
    Serial.printf("ERRO DE CONFIGURACAO: DEVICE_ID (\"%s\") ou boot id (\"%s\") invalido (so letras, numeros, _ e -). "
                  "Eventos para o servidor DESLIGADOS; deteccao e alarme local continuam.\n",
                  DEVICE_ID, bootId);
  }

  Serial.printf("Nolie pulseira iniciada, boot %s\n", bootId);
  beep(1000, 100);
  setMode(Mode::MONITOR);
}

#if ENABLE_SERIAL_SIM
static void readSerialCommands() {
  static String line;
  while (Serial.available()) {
    char c = (char)Serial.read();
    if (c == '\n' || c == '\r') {
      line.trim();
      if (line == "SIM_FALL" && mode == Mode::MONITOR) simulateFall();
      else if (line == "SIM_SOS" && mode == Mode::MONITOR) sendSos();
      line = "";
    } else if (line.length() < 32) {
      line += c;
    }
  }
}
#endif

void loop() {
  M5.update();
  uint32_t now = millis();

  float ax, ay, az, gx = 0, gy = 0, gz = 0;
  if (!M5.Imu.getAccel(&ax, &ay, &az)) {
    delay(LOOP_DELAY_MS);
    return;
  }
  M5.Imu.getGyro(&gx, &gy, &gz);
  float mag = sqrtf(ax * ax + ay * ay + az * az);
  float gyro = sqrtf(gx * gx + gy * gy + gz * gz);

  // Heartbeat: battery and Wi-Fi, so the dashboard knows the wristband is alive.
  // A new connection: say hello now, so the server can bind the socket to this wristband and live commands reach it.
  if (serverOk && netTakeJustConnected()) lastHeartbeat = now - HEARTBEAT_MS;
  if (serverOk && now - lastHeartbeat >= HEARTBEAT_MS) {
    lastHeartbeat = now;
    EventHeader h = nextHeader();
    emit(h, jsonHeartbeat(h, (int)M5.Power.getBatteryLevel(), netWifiRssi()), true);
  }

#if ENABLE_SERIAL_SIM
  readSerialCommands();
#endif

  ServerCommand command;
  while (serverOk && netPopCommand(&command)) handleCommand(command);

  switch (mode) {
    case Mode::MONITOR:
    case Mode::CHECKING: {
      DetectorEvent e = detector.feed(now, mag, gyro);
      if (e.kind == DetectorEventKind::Impact) {
        onImpact(e.impact_g, e.strong, e.free_fall_ms);
      } else if (e.kind == DetectorEventKind::Checked) {
        onChecked(e.mad_g, e.gyro_median_dps, e.calm);
      }
      if (mode == Mode::MONITOR) {
        if (M5.BtnA.pressedFor(SOS_HOLD_MS)) sendSos();
        else if (M5.BtnB.wasPressed()) simulateFall();
        else {
          drawMonitor(mag);
          drawServerMessage();
        }
      } else if (mode == Mode::CHECKING) {
        drawChecking();
      }
      break;
    }

    case Mode::ALARM:
      if (now - lastBeep > 500) {
        lastBeep = now;
        beep(2200, 250);
      }
      drawAlarm();
      if (M5.BtnA.wasPressed()) {  // "estou bem"
        EventHeader h = nextHeader();
        emit(h, jsonTriageAnswer(h, incidentRef, true));
        beep(1200, 150);
        detector.reset();
        setMode(Mode::MONITOR);
      } else if (M5.BtnB.wasPressed()) {  // "preciso de ajuda": no need to wait for the countdown
        EventHeader h = nextHeader();
        emit(h, jsonTriageAnswer(h, incidentRef, false));
        snprintf(sentReason, sizeof(sentReason), "PEDIU AJUDA");
        beep(1500, 800);
        setMode(Mode::SENT);
      } else if (now - modeSince >= CANCEL_MS) {
        EventHeader h = nextHeader();
        emit(h, jsonFallConfirmed(h, incidentRef, impactG));
        snprintf(sentReason, sizeof(sentReason), "QUEDA");
        beep(1500, 800);
        setMode(Mode::SENT);
      }
      break;

    case Mode::SENT:
      drawSent();
      drawServerMessage();
      if (M5.BtnA.wasPressed()) {
        detector.reset();
        setMode(Mode::MONITOR);
      }
      break;
  }

  drawConfigBanner();
  delay(LOOP_DELAY_MS);
}
