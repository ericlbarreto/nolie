// Nolie wristband (docs/superpowers/specs/2026-11-19-fall-incident-system-design.md).
//
// The detector (detector.h) and the local alarm work as they did in the calibrated v2 firmware. Every step is SENT to
// the server (net.h, protocol.h) and the 30 s after an impact are recorded and streamed (clip.h).
//
// Screens (ui.h): the Product Designer's spec v2 (~/OpenBot/Shared/nolie-pulseira-redesign/spec.md), portrait 135 x 240,
// with accents. The buttons keep the functions they always had (LISTEN_WITH_A = 0, the default):
//   Resting: B click = listen; B held 2 s = simulate a fall; A held 1.5 s = SOS.
//   Listening (phrase after phrase): B = stop (Corrigir while the 10 s line runs); A = Certo; A held = SOS.
//   "Tudo bem?": A = Tô bem; B = Ajuda. Alert sent: A = back to the resting screen.
// With LISTEN_WITH_A = 1, the spec v2 proposal:
//   Resting:          A click = Falar; A held 1.5 s = SOS; B held 2 s = simulate a fall (test, no label).
//   Listening:        A = Parar (sends what was said); B = Cancelar (nothing is sent).
//   Answer:           A = Ok; B = Corrigir while the 10 s line runs. "Não entendi": A = Falar, B = Sair.
//   "Tudo bem?" (20 s, a fall or a spoken "socorro"): A = Tô bem; B = Ajuda; no answer = the family is alerted.
//   Alert running:    A = Tô bem (ends the alert on the server); the screen follows the escalation the server reports.
//   Battery low, no connection: A = Ok.
// A real or simulated fall always wins: it stops the listening and records its clip.
// Optional: with ENABLE_SERIAL_SIM=1, SIM_FALL, SIM_SOS, SIM_LISTEN, SIM_REC, SIM_MIC, SIM_UI <n> and SIM_SHOT (bench).

#include <M5Unified.h>
#include <esp_system.h>
#include <time.h>

#include "clip.h"
#include "config.h"
#include "detector.h"
#include "listen.h"
#include "net.h"
#include "protocol.h"
#include "ui.h"

using namespace nolie;

// 0 (default) = the buttons as they always were: B click listens (phrase after phrase), B again stops, A = Certo and
// B = Corrigir inside the 10 s, A held = SOS, B held 2 s = simulate a fall. 1 = the spec v2 proposal (A = Falar).
#ifndef LISTEN_WITH_A
#define LISTEN_WITH_A 0
#endif

enum class Mode { MONITOR, CHECKING, ALARM, SENT, LISTEN };

static Mode mode = Mode::MONITOR;
static uint32_t modeSince = 0;
static Detector detector;

static char bootId[12];
static uint32_t seq = 0;

static std::string incidentRef;  // id of the event that opened the current incident (fall_detected or sos)
static float impactG = 0;

static uint32_t lastBeep = 0;
static uint32_t lastDraw = 0;
static uint32_t lastHeartbeat = 0;
static uint32_t bootUntil = 0;
static bool clockStarted = false;  // NTP starts once Wi-Fi is up: starting it while Wi-Fi boots crashes the network stack
// false when DEVICE_ID or the boot id is invalid: network, events and clips are then off, but the
// detector and the local alarm keep working (the wristband must stay autonomous).
static bool serverOk = true;

// What the server last said about the running alert (show_message with the structured fields).
struct AlertInfo {
  std::string kind;  // notified, calling, answered, acknowledged, samu, resolved; empty = nothing yet
  std::string who;
  std::string chip;
  std::vector<EscalationRow> rows;
};
static AlertInfo alert;
static bool okSent = false;  // "Tô bem" was pressed during the alert: the screen says it ended

// Resting screen notices.
static bool batteryAck = false;
static uint32_t offlineSince = 0;
static bool offlineAck = false;

// A short plain message over the current screen ("Corrigido.", "Parei de ouvir."), then back to rest.
static char noticeTitle[48] = "";
static char noticeBody[96] = "";
static uint32_t noticeUntil = 0;

static void notice(const char* title, const char* body, uint32_t ms) {
  snprintf(noticeTitle, sizeof(noticeTitle), "%s", title);
  snprintf(noticeBody, sizeof(noticeBody), "%s", body);
  noticeUntil = millis() + ms;
}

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

// The buttons, as the person sees them on the bar.
static m5::Button_Class& talkButton() { return LISTEN_WITH_A ? M5.BtnA : M5.BtnB; }
static m5::Button_Class& otherButton() { return LISTEN_WITH_A ? M5.BtnB : M5.BtnA; }

// ---- what happens when a fall is sensed ----------------------------------------------------

static void startAlert() {
  alert = AlertInfo();
  okSent = false;
}

static void onImpact(float g, bool strong, uint32_t freeFallMs) {
  impactG = g;
  EventHeader h = nextHeader();
  incidentRef = eventId(h);
  bool queued = emit(h, jsonFallDetected(h, g, strong, freeFallMs));
  // If fall_detected was dropped there is no incident on the server to attach the clip to:
  // record it without a reference (jsonAudioStart omits an empty incident_ref).
  if (serverOk) clipStart(queued ? incidentRef : std::string());  // 30 s of audio, streamed while recording
  startAlert();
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
  startAlert();
  incidentRef = eventId(h);  // the SOS opens the incident: "Tô bem" later refers to it
  emit(h, jsonSos(h));
  impactG = 0;
  beep(1500, 800);
  setMode(Mode::SENT);
}

// A pretend fall for demos and bench tests: same path as a real one.
static void simulateFall() {
  Serial.println("SIMULACAO de queda");
  onImpact(9.99f, true, 0);
  onChecked(0.009f, 3.0f, true);
}

// ---- the resting screen ---------------------------------------------------------------------

static const char* const kWeekdays[] = {"domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"};
static const char* const kMonths[] = {"janeiro", "fevereiro", "março", "abril", "maio", "junho",
                                      "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"};

static bool clockNow(struct tm* t) { return getLocalTime(t, 0) && t->tm_year >= 124; }

static bool charging() { return M5.Power.isCharging() == m5::Power_Class::is_charging; }

static void drawHome() {
  if (millis() - lastDraw < 400) return;
  lastDraw = millis();
  const int battery = (int)M5.Power.getBatteryLevel();
  const bool online = serverOk && netLooksOnline();  // an upload closes the socket on purpose: not "offline"
  if (millis() < bootUntil) {
    struct tm t;
    const char* greeting = "Olá,";
    if (clockNow(&t)) greeting = t.tm_hour < 5 ? "Boa noite," : t.tm_hour < 12 ? "Bom dia," : t.tm_hour < 18 ? "Boa tarde," : "Boa noite,";
    ui::boot(greeting, "Seu José");
    return;
  }
  // Notices first: a battery that is running out, then a connection lost for a minute. A = Ok hides them.
  if (battery > 20 || charging()) batteryAck = false;
  if (online) {
    offlineSince = 0;
    offlineAck = false;
  } else if (!offlineSince) {
    offlineSince = millis();
  }
  if (battery >= 0 && battery <= 15 && !charging() && !batteryAck) {
    ui::batteryLow(battery, {"Ok", nullptr, nullptr});
    return;
  }
  if (offlineSince && millis() - offlineSince > 60000 && !offlineAck) {
    ui::offline("Não consigo avisar a família agora.", {"Ok", nullptr, nullptr});
    return;
  }
  if (charging()) {
    ui::charging(battery);
    return;
  }
  struct tm t;
  char clock[8] = "--:--", date[24] = "";
  const char* weekday = "";
  if (clockNow(&t)) {
    snprintf(clock, sizeof(clock), "%02d:%02d", t.tm_hour, t.tm_min);
    snprintf(date, sizeof(date), "%d de %s", t.tm_mday, kMonths[t.tm_mon % 12]);
    weekday = kWeekdays[t.tm_wday % 7];
  }
  ui::home(clock, weekday, date, battery, online, online ? "Tudo certo" : "Sem conexão", !online,
           LISTEN_WITH_A ? ui::Bar{"Falar", nullptr, "segure A: SOS"} : ui::Bar{"segure SOS", "Falar", nullptr});
}

/// A = Ok on a notice of the resting screen. True if the press was used.
static bool ackHomeNotice() {
  const int battery = (int)M5.Power.getBatteryLevel();
  if (battery >= 0 && battery <= 15 && !charging() && !batteryAck) {
    batteryAck = true;
    lastDraw = 0;
    return true;
  }
  if (offlineSince && millis() - offlineSince > 60000 && !offlineAck) {
    offlineAck = true;
    lastDraw = 0;
    return true;
  }
  return false;
}

// ---- the alert screens ------------------------------------------------------------------------

static void drawAlert() {
  if (millis() - lastDraw < 300) return;
  lastDraw = millis();
  const ui::Bar okBar{LISTEN_WITH_A ? "Tô bem" : "Ok", nullptr, nullptr};
  if (okSent || alert.kind == "resolved") {
    ui::allGood(okSent ? "Encerrei o alerta. A família vê no painel que está tudo bem." : "O alerta foi encerrado.", {"Ok", nullptr, nullptr});
    return;
  }
  if (alert.kind == "samu") {
    ui::noAnswer(okBar);
    return;
  }
  if (alert.kind == "answered" || alert.kind == "acknowledged") {
    char title[64];
    snprintf(title, sizeof(title), "%s %s", alert.who.empty() ? "Alguém" : alert.who.c_str(), alert.kind == "answered" ? "atendeu" : "viu o alerta");
    ui::helpComing(title, alert.kind == "answered" ? "Está indo até você." : "Vai falar com você.", {"Ok", nullptr, nullptr});
    return;
  }
  if (alert.kind == "calling" || alert.kind == "notified") {
    char title[64];
    snprintf(title, sizeof(title), "%s %s", alert.kind == "calling" ? "Ligando para" : "Avisando", alert.who.c_str());
    ui::Row rows[6];
    int n = 0;
    for (const auto& r : alert.rows) {
      if (n >= 6) break;
      const bool samu = r.name.rfind("SAMU", 0) == 0;
      const char* state = r.state == 0 ? (r.call ? "ligou" : "mensagem") : r.state == 1 ? (r.call ? "ligando…" : "enviando…") : samu ? "se ninguém" : "depois";
      rows[n++] = {r.name.c_str(), state, (uint8_t)r.state};
    }
    ui::calling(alert.chip.empty() ? "Pedido de ajuda" : alert.chip.c_str(), title, rows, n, okBar);
    return;
  }
  ui::sos("Pedi ajuda à família.", "Fique onde está.", okBar);
}

// ---- listening --------------------------------------------------------------------------------

#if ENABLE_LISTEN
static bool talkPressedHere = false;      // the press began on the resting screen: its release may start listening
static bool listenStoppedByUser = false;  // A = Parar while speaking: the last phrase is still on its way
static bool listenResultPending = false;  // a phrase is still with the server: its answer shows when it arrives
static uint32_t resultSince = 0;

// The three steps between speaking and the answer, as the wristband always showed them (plus the agent's own step).
static const char* stepLabel(ListenState s) {
  return s == ListenState::Sending ? "Enviando…" : s == ListenState::Waiting ? "Analisando…" : "Preparando a resposta…";
}
/// A slow breath for the voice animation when the microphone is closed (the phrase is with the server).
static float idleWave(uint32_t now) { return 0.12f + 0.08f * sinf(now / 450.0f); }

static void startListening() {
  if (listenStart(LISTEN_WITH_A != 0)) {  // classic: phrase after phrase until B
    listenStoppedByUser = false;
    listenResultPending = false;
    resultSince = 0;
    noticeUntil = 0;
    setMode(Mode::LISTEN);
    return;
  }
  const ListenView v = listenView();
  notice(v.note[0] && strstr(v.note, "rede") ? "Sem conexão." : "Agora não dá.", "Tente de novo em instantes.", 3000);
}

static void backHome() {
  resultSince = 0;
  setMode(Mode::MONITOR);
}

// The listening screens: 03 listening, 03d one moment, 04 noted, 04b I will check, 04c did not understand, 04d stopped.
static void handleListening(uint32_t now) {
  const ListenView v = listenView();
  const bool pending = v.state == ListenState::Sending || v.state == ListenState::Waiting || v.state == ListenState::Composing;

#if !LISTEN_WITH_A
  if (v.active) {  // classic buttons, as they always were
    if (M5.BtnA.pressedFor(SOS_HOLD_MS)) {
      listenAbort();
      sendSos();
      return;
    }
    if (M5.BtnA.wasPressed()) listenDecide(true);  // "Certo"
    if (M5.BtnB.wasPressed() && !listenDecide(false)) {  // "Corrigir" if it can, else stop
      listenStop();
      if (pending) {  // the last phrase is still with the server: its answer shows on the resting screen
        listenResultPending = true;
        notice("Parei de ouvir.", "Estou enviando a última frase.", 3000);
      } else {
        notice("Parei de ouvir.", "", 1500);
      }
      backHome();
      return;
    }
    if (millis() - lastDraw >= 60) {
      lastDraw = millis();
      const bool window = v.decisionLeftMs > 0;
      if (v.state == ListenState::Result || window) {
        if (v.heardNothing) ui::message("Não entendi.", "Pode falar de novo.", {nullptr, "Parar", nullptr});
        else if (v.needsCaregiver) ui::noted(v.quote[0] ? v.quote : v.title, v.subtitle, false, -1, {nullptr, "Parar", nullptr});
        else ui::noted(v.quote[0] ? v.quote : v.title, v.subtitle, true, window ? v.decisionLeftMs / 10000.0f : -1.0f,
                       {window ? "Certo" : nullptr, window ? "Corrigir" : "Parar", nullptr});
      } else if (pending) {
        ui::listening(stepLabel(v.state), "", v.level / 100.0f, now, {"segure SOS", "Parar", nullptr});
      } else {
        const bool speaking = v.state == ListenState::Speaking;
        ui::listening(speaking ? "Estou ouvindo" : "Pode falar", "Faça uma pausa e eu anoto.", v.level / 100.0f, now,
                      {"segure SOS", "Parar", nullptr});
      }
    }
    return;
  }
#endif
  if (v.active) {  // 03: listening
    if (talkButton().wasPressed()) {  // "Parar": what was said is sent
      listenStoppedByUser = v.state == ListenState::Speaking;
      listenStop();
    } else if (otherButton().wasPressed()) {  // "Cancelar": nothing is sent
      listenAbort();
      notice("Cancelado.", "Não enviei nada.", 2000);
      backHome();
      return;
    }
    if (millis() - lastDraw >= 50) {
      lastDraw = millis();
      const bool speaking = v.state == ListenState::Speaking || now - modeSince > 1500;
      ui::listening(speaking ? "Estou ouvindo" : "Pode falar", "Pare de falar e eu anoto.", v.level / 100.0f, now,
                    LISTEN_WITH_A ? ui::Bar{"Parar", "Cancelar", nullptr} : ui::Bar{"Cancelar", "Parar", nullptr});
    }
    return;
  }

  if (pending) {
    if (listenStoppedByUser) {  // 04d: stopped mid-phrase; the answer shows on the resting screen when it comes
      listenResultPending = true;
      listenStoppedByUser = false;
      notice("Parei de ouvir.", "Estou enviando a última frase.", 3000);
      backHome();
      return;
    }
    if (millis() - lastDraw >= 50) {
      lastDraw = millis();
      ui::listening(stepLabel(v.state), "", idleWave(now), now, {});  // 03d: the states it always showed, on the voice animation
    }
    return;
  }

  if (v.state == ListenState::Result) {
    if (!resultSince) resultSince = now;
    const bool window = v.decisionLeftMs > 0;
    if (v.heardNothing) {  // 04c
      if (talkButton().wasPressed()) {
        startListening();
        return;
      }
      if (otherButton().wasPressed() || now - resultSince > 10000) {
        backHome();
        return;
      }
      if (millis() - lastDraw >= 300) {
        lastDraw = millis();
        ui::message("Não entendi.", "Fale de novo, mais perto da pulseira.",
                    LISTEN_WITH_A ? ui::Bar{"Falar", "Sair", nullptr} : ui::Bar{"Sair", "Falar", nullptr});
      }
      return;
    }
    if (M5.BtnA.wasPressed()) {  // Ok (Certo if the 10 s are still running)
      if (window) listenDecide(true);
      backHome();
      return;
    }
    if (window && M5.BtnB.wasPressed()) {  // Corrigir
      listenDecide(false);
      notice("Corrigido.", "Não vou fazer nada com essa frase.", 2500);
      backHome();
      return;
    }
    if (!window && now - resultSince > (v.needsCaregiver ? 10000u : 4000u)) {
      backHome();
      return;
    }
    if (millis() - lastDraw >= 100) {
      lastDraw = millis();
      const char* quote = v.quote[0] ? v.quote : v.title;
      const float left = window ? v.decisionLeftMs / 10000.0f : -1.0f;
      if (v.needsCaregiver) ui::noted(quote, v.subtitle, false, -1, {"Ok", nullptr, nullptr});  // 04b
      else ui::noted(quote, v.subtitle, true, left, {"Ok", window ? "Corrigir" : nullptr, nullptr});  // 04
    }
    return;
  }

  // The session ended with no phrase: silence, no network, the microphone failed or the server did not answer.
  if (v.note[0] && strcmp(v.note, "escuta encerrada") != 0) {
    notice(strstr(v.note, "rede") ? "Sem conexão." : "Não consegui agora.", "Tente de novo em instantes.", 3000);
  } else {
    if (v.phrases > 0) notice("Escuta encerrada.", "", 1500);
    else notice("Não ouvi nada.", LISTEN_WITH_A ? "Aperte A e fale perto da pulseira." : "Aperte B e fale perto da pulseira.", 3000);
  }
  backHome();
}
#endif

// ---- messages from the server ----------------------------------------------------------------

static void handleCommand(const ServerCommand& c) {
  if (c.name == "show_message") {
    if (!c.kind.empty()) {  // the redesigned alert screens
      alert.kind = c.kind;
      if (!c.who.empty()) alert.who = c.who;
      if (!c.chip.empty()) alert.chip = c.chip;
      if (!c.steps.empty()) alert.rows = parseSteps(c.steps);
      lastDraw = 0;
      if (mode == Mode::MONITOR && c.kind != "resolved") setMode(Mode::SENT);  // an alert opened elsewhere (a caregiver)
    }
  } else if (c.name == "ring") {
    const int seconds = c.seconds < 1 ? 1 : (c.seconds > 30 ? 30 : c.seconds);
    beep(2000, seconds * 1000);
  }
}

// ---- setup and loop ------------------------------------------------------------------------

void setup() {
  auto cfg = M5.config();
  M5.begin(cfg);
  Serial.begin(115200);
  ui::begin();
  M5.Speaker.setVolume(200);
  M5.BtnB.setHoldThresh(BTN_B_HOLD_MS);  // B held 2 s simulates a fall

  if (!M5.Imu.isEnabled()) {
    ui::message("Sensor com defeito.", "A detecção de queda não funciona. Avise a família.", {});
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
  bootUntil = millis() + 2500;
  setMode(Mode::MONITOR);
}

#if ENABLE_SERIAL_SIM
// Bench: every screen with sample data, sent over USB to be seen on a computer (firmware/tools/screens.py).
static void benchScreen(int n) {
  const ui::Bar ok{"Ok", nullptr, nullptr};
  ui::Row rows[] = {{"Maria", "mensagem", 0}, {"Pedro", "ligando…", 1}, {"SAMU 192", "se ninguém", 2}};
  switch (n) {
    case 1: ui::boot("Bom dia,", "Seu José"); break;
    case 2: ui::home("14:32", "domingo", "29 de novembro", 78, true, "Tudo certo", false, {"segure SOS", "Falar", nullptr}); break;
    case 3: ui::listening("Estou ouvindo", "Faça uma pausa e eu anoto.", 0.6f, 1234, {"segure SOS", "Parar", nullptr}); break;
    case 4: ui::listening("Analisando…", "", 0.15f, 700, {"segure SOS", "Parar", nullptr}); break;
    case 19: ui::listening("Enviando…", "", 0.3f, 1500, {"segure SOS", "Parar", nullptr}); break;
    case 20: ui::listening("Preparando a resposta…", "", 0.1f, 2300, {"segure SOS", "Parar", nullptr}); break;
    case 5: ui::noted("O remédio da pressão tá acabando.", "Vou avisar a Maria.", true, 0.6f, {"Certo", "Corrigir", nullptr}); break;
    case 6: ui::noted("Acabou aquele remédio branco.", "Não sei qual é. Vou perguntar para a Maria.", false, -1, {nullptr, "Parar", nullptr}); break;
    case 7: ui::message("Não entendi.", "Pode falar de novo.", {nullptr, "Parar", nullptr}); break;
    case 8: ui::message("Parei de ouvir.", "Estou enviando a última frase.", {}); break;
    case 9: ui::fallCheck(14, 20, {"Tô bem", "Ajuda", nullptr}); break;
    case 10: ui::sos("Pedi ajuda à família.", "Fique onde está.", ok); break;
    case 11: ui::calling("Possível queda", "Ligando para Pedro", rows, 3, ok); break;
    case 12: ui::helpComing("Pedro atendeu", "Está indo até você.", ok); break;
    case 13: ui::allGood("Não avisei ninguém.", ok); break;
    case 14: ui::noAnswer(ok); break;
    case 15: ui::batteryLow(15, ok); break;
    case 16: ui::charging(78); break;
    case 17: ui::offline("Não consigo avisar a família agora.", ok); break;
    case 18: ui::holdHint("Segure para pedir ajuda", "Solte para cancelar."); break;
    default: return;
  }
  ui::dumpLastScreen();
}

static void readSerialCommands() {
  static String line;
  while (Serial.available()) {
    char c = (char)Serial.read();
    if (c == '\n' || c == '\r') {
      line.trim();
      if (line == "SIM_FALL" && mode == Mode::MONITOR) simulateFall();
      else if (line == "SIM_SOS" && mode == Mode::MONITOR) sendSos();
      else if (line.startsWith("SIM_UI ")) benchScreen(line.substring(7).toInt());
      else if (line == "SIM_SHOT") ui::dumpLastScreen();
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

  if (serverOk && !clockStarted && netConnected()) {
    clockStarted = true;
    configTzTime("<-03>3", "pool.ntp.org", "time.google.com");  // the clock of the resting screen (Brasília)
  }

  ServerCommand command;
  while (serverOk && netPopCommand(&command)) handleCommand(command);

  switch (mode) {
    case Mode::MONITOR:
    case Mode::CHECKING:
    case Mode::LISTEN: {
#if ENABLE_LISTEN
      // "Socorro, cai" heard: the same "Tudo bem?" countdown as a fall, then an SOS if nobody answers.
      if ((mode == Mode::LISTEN || mode == Mode::MONITOR) && listenTakeUrgent()) {
        Serial.println("voz: frase urgente, perguntando se esta bem");
        listenAbort();
        listenResultPending = false;
        alarmFromVoice = true;
        startAlert();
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
        // A short notice ("Corrigido.", "Parei de ouvir.") stays a moment; any button skips it.
        if ((int32_t)(noticeUntil - now) > 0) {
          if (M5.BtnA.wasPressed() || M5.BtnB.wasPressed()) noticeUntil = 0;
          else if (now - lastDraw >= 300) {
            lastDraw = now;
            ui::message(noticeTitle, noticeBody, {});
          }
          break;
        }
#if ENABLE_LISTEN
        if (listenResultPending && listenView().state == ListenState::Result) {  // the answer to the last phrase came
          listenResultPending = false;
          resultSince = 0;
          setMode(Mode::LISTEN);
          break;
        }
        if (talkButton().wasPressed()) talkPressedHere = true;
#endif
        if (M5.BtnA.pressedFor(SOS_HOLD_MS)) {
#if ENABLE_LISTEN
          talkPressedHere = false;
#endif
          sendSos();
        } else if (M5.BtnB.wasHold()) {
#if ENABLE_LISTEN
          talkPressedHere = false;
#endif
          simulateFall();
        } else if (M5.BtnA.isPressed() && M5.BtnA.pressedFor(400)) {  // on the way to SOS: say what letting go does
          if (now - lastDraw >= 100) {
            lastDraw = now;
            ui::holdHint("Segure para pedir ajuda", "Solte para cancelar.");
          }
        } else if (M5.BtnA.wasReleased() && ackHomeNotice()) {
#if ENABLE_LISTEN
          talkPressedHere = false;
#endif
        }
#if ENABLE_LISTEN
        else if (talkButton().wasClicked() && talkPressedHere) {
          talkPressedHere = false;
          startListening();
        }
#endif
        else {
          drawHome();
        }
      } else if (mode == Mode::CHECKING) {
        if (now - lastDraw >= 50) {
          lastDraw = now;
          ui::working("Conferindo…", now);
        }
      }
#if ENABLE_LISTEN
      else if (mode == Mode::LISTEN) {
        handleListening(now);
      }
#endif
      break;
    }

    case Mode::ALARM: {  // 05: "Tudo bem?"
      if (now - lastBeep > 500) {
        lastBeep = now;
        beep(2200, 250);
      }
      if (now - lastDraw >= 200) {
        lastDraw = now;
        const int left = now - modeSince >= CANCEL_MS ? 0 : (int)((CANCEL_MS - (now - modeSince) + 999) / 1000);
        ui::fallCheck(left, CANCEL_MS / 1000, {"Tô bem", "Ajuda", nullptr});
      }
      if (alarmFromVoice) {
        if (M5.BtnA.wasPressed()) {  // "estou bem": it was not an emergency, nothing goes out
          Serial.println("voz: socorro cancelado (estou bem)");
          alarmFromVoice = false;
          beep(1200, 150);
          notice("Que bom.", "Não avisei ninguém.", 2500);
          setMode(Mode::MONITOR);
        } else if (M5.BtnB.wasPressed() || now - modeSince >= CANCEL_MS) {
          Serial.println("voz: socorro sem resposta ou pediu ajuda: SOS");
          alarmFromVoice = false;
          sendSos();
        }
        break;
      }
      if (M5.BtnA.wasPressed()) {  // "estou bem"
        EventHeader h = nextHeader();
        emit(h, jsonTriageAnswer(h, incidentRef, true));
        beep(1200, 150);
        detector.reset();
        notice("Que bom.", "Não avisei ninguém.", 2500);
        setMode(Mode::MONITOR);
      } else if (M5.BtnB.wasPressed()) {  // "preciso de ajuda": no need to wait for the countdown
        EventHeader h = nextHeader();
        emit(h, jsonTriageAnswer(h, incidentRef, false));
        beep(1500, 800);
        setMode(Mode::SENT);
      } else if (now - modeSince >= CANCEL_MS) {
        EventHeader h = nextHeader();
        emit(h, jsonFallConfirmed(h, incidentRef, impactG));
        beep(1500, 800);
        setMode(Mode::SENT);
      }
      break;
    }

    case Mode::SENT:  // 05b, 06, 07, 08, 09: the alert, as the server reports it
      drawAlert();
      if (!LISTEN_WITH_A && M5.BtnA.wasPressed()) {  // as it always was: A goes back to the resting screen
        detector.reset();
        setMode(Mode::MONITOR);
      } else if (M5.BtnA.wasPressed()) {
        const bool finished = okSent || alert.kind == "resolved" || alert.kind == "answered" || alert.kind == "acknowledged";
        if (finished) {
          detector.reset();
          setMode(Mode::MONITOR);
        } else {  // "Tô bem": the server ends the alert and stops calling the family
          EventHeader h = nextHeader();
          emit(h, jsonTriageAnswer(h, incidentRef, true));
          okSent = true;
          beep(1200, 150);
          lastDraw = 0;
        }
      }
      break;
  }

  delay(LOOP_DELAY_MS);
}
