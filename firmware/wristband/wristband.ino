// Nolie wristband, stage 1 (docs/superpowers/specs/2026-11-19-fall-incident-system-design.md).
//
// The detector (detector.h) and the local alarm work as they did in the calibrated v2 firmware.
// New: every step is also SENT to the server (net.h, protocol.h) and the 30 s after an impact are
// recorded and streamed (clip.h).
//
// Stage 2 (triage): while the alarm counts down the screen asks "Voce esta bem?": A = "estou bem" (cancels),
// B = "preciso de ajuda" (alerts the family at once). The server can show a short message (who was told) and
// make the wristband beep.
// Buttons in MONITOR: hold A for 1.5 s = SOS; B (right side): a short press LISTENS, hold 2 s simulates a fall.
// Listening (listen.h): the wristband hears each phrase, sends it to the server and shows what the server understood.
// While listening: B stops (or "Corrigir" while the answer can still be corrected), A = "Certo". A real or simulated
// fall always wins: it stops the listening and records its clip.
// Optional: with ENABLE_SERIAL_SIM=1, the serial commands SIM_FALL and SIM_SOS do the same.

#include <M5Unified.h>
#include <esp_system.h>

#include "clip.h"
#include "config.h"
#include "detector.h"
#include "listen.h"
#include "net.h"
#include "protocol.h"

using namespace nolie;

enum class Mode { MONITOR, CHECKING, ALARM, SENT, LISTEN };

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
#if ENABLE_LISTEN
  if (listenActive()) return;  // the microphone has the I2S peripheral while a listening session runs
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

// The alarm can come from a fall (sensor) or from a phrase ("socorro, cai"). A spoken one has no incident on the server
// yet: nobody answering, or B, sends an SOS (the server alerts the family); A cancels and nothing is sent.
static bool alarmFromVoice = false;

static void onChecked(float mad, float gyroMedian, bool calm) {
  alarmFromVoice = false;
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
  d.println("B: escutar    A(segurar): SOS");
  d.println("B(segurar 2s): simular queda");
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

#if ENABLE_LISTEN
// ---- listening -----------------------------------------------------------------------------------------------

static uint32_t listenIdleSince = 0;
// B starts listening on release ("clicked"), but stops it on press. Without this, the release of the press that stopped
// the session lands on the main screen as a new click and starts listening again at once.
static bool bPressedOnMonitor = false;
static bool listenStopping = false;       // B asked to stop: leave for the main screen as soon as the microphone is closed
static bool listenResultPending = false;  // the last phrase is still with the server: its answer is shown on the main screen
static uint32_t lastListenDraw = 0;

static void startListening() {
  if (listenStart()) {
    listenIdleSince = 0;
    listenStopping = false;
    listenResultPending = false;
    setMode(Mode::LISTEN);
    return;
  }
  // Why not: the message is shown at the bottom of the monitor for a few seconds.
  const ListenView v = listenView();
  snprintf(visorText, sizeof(visorText), "%s", v.note[0] ? v.note : "escuta indisponivel");
  visorUntil = millis() + 3000;
  lastVisorDraw = 0;
}

static void drawListen(const ListenView& v) {
  if (millis() - lastListenDraw < 120) return;
  lastListenDraw = millis();
  auto& d = M5.Display;
  d.setTextWrap(true);

  // Title line: what the wristband is doing now.
  const char* label = "OUVINDO";
  uint16_t color = TFT_GREEN;
  switch (v.state) {
    case ListenState::Speaking: label = "OUVINDO..."; color = TFT_ORANGE; break;
    case ListenState::Sending: label = "ENVIANDO"; color = TFT_YELLOW; break;
    case ListenState::Waiting: label = "ANALISANDO"; color = TFT_CYAN; break;
    case ListenState::Result: label = "ENTENDI"; color = TFT_GREEN; break;
    case ListenState::Off: label = v.active ? "OUVINDO" : "ENCERRADO"; color = TFT_DARKGREY; break;
    default: break;
  }
  d.fillRect(0, 0, d.width(), 20, TFT_BLACK);
  d.setTextSize(2);
  d.setTextColor(color, TFT_BLACK);
  d.setCursor(0, 0);
  d.print(label);
  d.setTextSize(1);
  d.setTextColor(TFT_DARKGREY, TFT_BLACK);
  d.setCursor(170, 4);
  d.printf("%u frase%s", (unsigned)v.phrases, v.phrases == 1 ? "" : "s");

  // Microphone level.
  const int barW = d.width() - 8;
  d.drawRect(3, 22, barW + 2, 10, TFT_DARKGREY);
  d.fillRect(4, 23, barW, 8, TFT_BLACK);
  const int w = (barW * v.level) / 100;
  d.fillRect(4, 23, w, 8, v.level > 85 ? TFT_RED : TFT_GREEN);

  // The server's answer (plain ASCII: the font has no accents).
  d.fillRect(0, 36, d.width(), 78, TFT_BLACK);
  if (v.title[0]) {
    d.setTextSize(2);
    d.setTextColor(TFT_WHITE, TFT_BLACK);
    d.setCursor(0, 38);
    d.print(v.title);
    d.setTextSize(1);
    d.setTextColor(TFT_CYAN, TFT_BLACK);
    d.setCursor(0, 82);
    d.print(v.subtitle);
  } else {
    d.setTextSize(1);
    d.setTextColor(TFT_DARKGREY, TFT_BLACK);
    d.setCursor(0, 42);
    d.print(v.state == ListenState::Off ? "" : "Fale uma frase e faca uma pausa.");
  }
  if (v.note[0]) {
    d.setTextSize(1);
    d.setTextColor(TFT_ORANGE, TFT_BLACK);
    d.setCursor(0, 100);
    d.print(v.note);
  }
  if (v.needsCaregiver && v.title[0]) {
    d.setTextSize(1);
    d.setTextColor(TFT_YELLOW, TFT_BLACK);
    d.setCursor(0, 100);
    d.print("Um cuidador vai conferir.");
  }

  // Buttons.
  d.fillRect(0, 117, d.width(), 18, TFT_BLACK);
  d.setTextSize(1);
  d.setCursor(0, 120);
  if (v.decisionLeftMs > 0) {
    d.setTextColor(TFT_YELLOW, TFT_BLACK);
    d.printf("A: Certo   B: Corrigir  (%us)", (unsigned)((v.decisionLeftMs + 999) / 1000));
  } else {
    d.setTextColor(TFT_DARKGREY, TFT_BLACK);
    d.printf("B: parar   A(segurar): SOS");
  }
}

// Buttons and screen while listening. A fall (handled before this runs) already stopped the session.
static void handleListening(uint32_t now) {
  const ListenView v = listenView();

  if (M5.BtnA.pressedFor(SOS_HOLD_MS)) {
    listenAbort();
    sendSos();
    return;
  }
  if (M5.BtnA.wasPressed()) listenDecide(true);                                           // "Certo"
  if (M5.BtnB.wasPressed() && !listenDecide(false)) { listenStop(); listenStopping = true; }  // "Corrigir" if it can, else stop
  if (M5.BtnB.wasHold()) { listenStop(); listenStopping = true; }

  // The session is over and nothing is on its way to the server: leave once the last answer was read.
  const bool pending = v.state == ListenState::Sending || v.state == ListenState::Waiting;
  // Stopped with B: back to the main screen at once. A phrase still with the server finishes in the background.
  if (!v.active && (listenStopping || pending)) {
    snprintf(visorText, sizeof(visorText), "%s", pending ? "Escuta parada. Enviando a ultima frase..." : "Escuta parada.");
    visorUntil = millis() + (pending ? 20000 : 2500);
    lastVisorDraw = 0;
    listenResultPending = pending;
    listenStopping = false;
    listenIdleSince = 0;
    setMode(Mode::MONITOR);
    return;
  }
  if (!v.active && !pending) {
    if (!listenIdleSince) listenIdleSince = now;
    if (v.state == ListenState::Off || now - listenIdleSince > 4000) {
      if (v.note[0]) {
        snprintf(visorText, sizeof(visorText), "%s", v.note);
        visorUntil = millis() + 3000;
        lastVisorDraw = 0;
      }
      listenIdleSince = 0;
      setMode(Mode::MONITOR);
      return;
    }
  } else {
    listenIdleSince = 0;
  }
  drawListen(v);
}
#endif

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
#if ENABLE_LISTEN
  M5.BtnB.setHoldThresh(BTN_B_HOLD_MS);  // a short press of B listens; holding it simulates a fall
#endif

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
#if ENABLE_LISTEN
    listenBegin();
#endif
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
#if ENABLE_LISTEN
      else if (line == "SIM_LISTEN" && mode == Mode::MONITOR) startListening();  // bench: start listening without the button
      else if (line.startsWith("SIM_MIC ")) {  // bench: SIM_MIC <oversampling> <magnification> <noise filter>
        int a = 0, b = 0, c = 0;
        if (sscanf(line.c_str() + 8, "%d %d %d", &a, &b, &c) == 3) listenBenchMic(a, b, c);
      } else if (line == "SIM_REC") {  // bench: record 6 s as one phrase, no speech detector
        if (mode == Mode::MONITOR) startListening();
        listenBenchRecord(6000);
      }
#endif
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
    case Mode::CHECKING:
    case Mode::LISTEN: {
#if ENABLE_LISTEN
      // "Socorro, cai" heard: the same "Voce esta bem?" countdown as a fall, then an SOS if nobody answers.
      if ((mode == Mode::LISTEN || mode == Mode::MONITOR) && listenTakeUrgent()) {
        Serial.println("voz: frase urgente, perguntando se esta bem");
        listenAbort();
        listenResultPending = false;
        alarmFromVoice = true;
        setMode(Mode::ALARM);
        beep(2000, 200);
        break;
      }
#endif
      DetectorEvent e = detector.feed(now, mag, gyro);
      if (e.kind == DetectorEventKind::Impact) {
#if ENABLE_LISTEN
        if (mode == Mode::LISTEN) listenAbort();  // the fall comes first: free the microphone for its clip
#endif
        onImpact(e.impact_g, e.strong, e.free_fall_ms);
      } else if (e.kind == DetectorEventKind::Checked) {
        onChecked(e.mad_g, e.gyro_median_dps, e.calm);
      }
      if (mode == Mode::MONITOR) {
#if ENABLE_LISTEN
        if (listenResultPending) {  // the answer to the last phrase, once the server has it
          const ListenView lv = listenView();
          if (lv.state == ListenState::Result && lv.title[0]) {
            snprintf(visorText, sizeof(visorText), "%s - %s", lv.title, lv.subtitle);
            visorUntil = millis() + 8000;
            lastVisorDraw = 0;
            listenResultPending = false;
          } else if (lv.active || (lv.state != ListenState::Sending && lv.state != ListenState::Waiting)) {
            if (lv.note[0]) { snprintf(visorText, sizeof(visorText), "%s", lv.note); visorUntil = millis() + 4000; lastVisorDraw = 0; }
            listenResultPending = false;
          }
        }
        if (M5.BtnB.wasPressed()) bPressedOnMonitor = true;  // this press began here: its release may start listening
#endif
        if (M5.BtnA.pressedFor(SOS_HOLD_MS)) sendSos();
#if ENABLE_LISTEN
        else if (M5.BtnB.wasHold()) { bPressedOnMonitor = false; simulateFall(); }
        else if (M5.BtnB.wasClicked() && bPressedOnMonitor) { bPressedOnMonitor = false; startListening(); }
#else
        else if (M5.BtnB.wasPressed()) simulateFall();
#endif
        else {
          drawMonitor(mag);
          drawServerMessage();
        }
      } else if (mode == Mode::CHECKING) {
        drawChecking();
      }
#if ENABLE_LISTEN
      else if (mode == Mode::LISTEN) {
        handleListening(now);
      }
#endif
      break;
    }

    case Mode::ALARM:
      if (now - lastBeep > 500) {
        lastBeep = now;
        beep(2200, 250);
      }
      drawAlarm();
      if (alarmFromVoice) {
        if (M5.BtnA.wasPressed()) {  // "estou bem": it was not an emergency, nothing goes out
          Serial.println("voz: socorro cancelado (estou bem)");
          alarmFromVoice = false;
          beep(1200, 150);
          setMode(Mode::MONITOR);
        } else if (M5.BtnB.wasPressed() || now - modeSince >= CANCEL_MS) {
          Serial.println("voz: socorro sem resposta ou pediu ajuda: SOS");
          alarmFromVoice = false;
          sendSos();
          snprintf(sentReason, sizeof(sentReason), "PEDIU SOCORRO (voz)");
        }
        break;
      }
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
