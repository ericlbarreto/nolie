# firmware/

The program that runs inside the wristband (M5StickC Plus2). **Owner: Eric.**

**Current state:** the working firmware (calibrated fall detector v2, a data recorder and a sensor test) lives in `pulseira-queda/` on Eric's machine and has **not been moved here yet**. See [`../docs/03-fall-detection.md`](../docs/03-fall-detection.md) and [`../docs/02-wristband-hardware.md`](../docs/02-wristband-hardware.md) (including how it is built and flashed).

**Next:** Wi-Fi, events to the server and a command channel ([`../docs/09-architecture-and-data.md`](../docs/09-architecture-and-data.md)).

**Secrets:** the Wi-Fi name and password go in a `secrets.h` file that is **git-ignored**. Never commit it.
