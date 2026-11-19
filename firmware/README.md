# firmware/

The program that runs inside the wristband (M5StickC Plus2). **Owner: Eric.**

**Current state:** the stage 1 firmware is in [`wristband/`](wristband/README.md) (calibrated detector v2, local alarm, events and the 30 s clip sent to the server). The older sketches (`fall_detector`, a data recorder, a sensor test) stay in `pulseira-queda/` on Eric's machine as a fallback. See [`../docs/03-fall-detection.md`](../docs/03-fall-detection.md) and [`../docs/02-wristband-hardware.md`](../docs/02-wristband-hardware.md) (including how it is built and flashed).

**Next:** the command channel from the server to the wristband and the remaining stages ([`../docs/09-architecture-and-data.md`](../docs/09-architecture-and-data.md)).

**Secrets:** the Wi-Fi name and password go in a `secrets.h` file that is **git-ignored**. Never commit it.
