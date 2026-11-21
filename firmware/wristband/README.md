# firmware/wristband

The program that runs inside the wristband (M5StickC Plus2). Stage 1: the calibrated fall detector (v2), the
local alarm, and everything sent to the server (docs/superpowers/specs/2026-11-19-fall-incident-system-design.md).

| File | What |
|---|---|
| `wristband.ino` | `setup()` and `loop()`: sensor, alarm, screens, buttons |
| `detector.h/.cpp` | The detector v2 logic, with no hardware calls (tested on the Mac) |
| `protocol.h` | Builds the JSON messages and reads the server's acknowledgement (tested on the Mac) |
| `outbox.h` | The queue of events waiting for the server's acknowledgement (tested on the Mac) |
| `net.h/.cpp` | Wi-Fi, the WebSocket and the audio stream, in a separate FreeRTOS task |
| `clip.h/.cpp` | Records the 30 s after an impact and streams them while recording |
| `config.h` | Constants and two switches (below) |
| `secrets.example.h` | Copy to `secrets.h` (git-ignored) and fill in Wi-Fi, server and device id |
| `test/` | Host tests (`sh test/run.sh`) and the golden message file shared with the API tests |

## Test on the Mac (no hardware)

```bash
sh firmware/wristband/test/run.sh
```

## Build and flash

One-time setup: Arduino CLI with the ESP32 core, the `M5Unified` and `WebSockets` libraries (see docs/02-wristband-hardware.md).
On an Apple Silicon Mac the Arduino CLI needs Rosetta 2.

```bash
cp firmware/wristband/secrets.example.h firmware/wristband/secrets.h
```

Edit `secrets.h` (the Wi-Fi must be 2.4 GHz and the server address must be the Mac's address on that network). Then:

```bash
arduino-cli compile --fqbn esp32:esp32:m5stack_stickc_plus2 firmware/wristband
```

```bash
ls /dev/cu.usbserial-*
```

```bash
arduino-cli upload -p /dev/cu.usbserial-XXXX --fqbn esp32:esp32:m5stack_stickc_plus2 firmware/wristband
```

Flashing replaces whatever program was on the wristband. The USB cable must carry data.

## Stage 2: the question and the server's messages

When the alarm starts the screen asks "Voce esta bem?" with the 20 s countdown. **A** = "estou bem" (cancels the alert, sent as `triage_answer ok`). **B** = "preciso de ajuda" (alerts the family at once, `triage_answer help`). Doing nothing for 20 s still confirms the fall, as before. The question is asked by the wristband itself, so it works with no network.

The server can send a short message that appears at the bottom of the monitor and sent screens for a few seconds (who was told, who answered) and a `ring` that makes the wristband beep. Each command is confirmed with `command_ack`. Text is plain ASCII: the display font has no accents. The screen stays landscape (240 x 135); the Paper "Visor" is portrait, which is not done.

## Two switches (`config.h`)

- `PAUSE_BEEPS_WHILE_RECORDING` (default `1`): currently cosmetic. While a clip records, the firmware always switches the speaker off, so alarm beeps are silent whenever Wi-Fi is up and a clip records (the clip lasts 30 s, longer than the 20 s cancel window); this flag does not change that. The real decision is still open and tied to spike S0: a screen-only alarm while recording, starting the clip after the cancel window, or switching the speaker off only if S0 shows the microphone and buzzer conflict. When the wristband is offline no clip is recorded and the local alarm works fully.
- `ENABLE_SERIAL_SIM` (default `0`): accept `SIM_FALL` and `SIM_SOS` on the USB serial port, for bench tests. Build with it on, without editing the file:

```bash
arduino-cli compile --fqbn esp32:esp32:m5stack_stickc_plus2 --build-property "compiler.cpp.extra_flags=-DENABLE_SERIAL_SIM=1" firmware/wristband
```

(Use `compiler.cpp.extra_flags`, not `build.extra_flags`: the latter replaces the board's own flags and the build fails.)

## Clip limits

The 30 s clip is best-effort; the alarm and the events never depend on it.

- A second fall inside the 30 s of a clip starts no new clip.
- If the socket is down at impact, no clip is started, and it is not retried on reconnect.
- If the connection drops (or a send fails) mid-clip, the clip is aborted and no `audio_end` is sent (the server sees an incomplete clip). A 5 s deadline beyond the clip length also aborts it if the microphone does not deliver.
- While recording, the speaker is switched off (the microphone and speaker share the I2S peripheral) and switched back on afterwards. So the alarm beeps are silent during a clip, that is, whenever Wi-Fi is up (see `PAUSE_BEEPS_WHILE_RECORDING` above).

## Bench test

With the server running and the wristband flashed with `ENABLE_SERIAL_SIM=1`:

```bash
python3 firmware/tools/bench.py --port /dev/cu.usbserial-XXXX --api http://127.0.0.1:4000
```

It sends `SIM_FALL` over USB and waits for the new incident on the server.

## Secrets

`secrets.h` is git-ignored. Never commit it, and never paste its contents in chat.
