# 02. Wristband hardware

> Status: **[Verified]** specs from the official M5Stack page (docs.m5stack.com/en/core/StickC-Plus2, read 2026-11-14) and from tests on our own unit. Last updated: 2026-11-18.

## The device

**M5Stack M5StickC Plus2** (ESP32-PICO-V3-02). Bought used (OLX, Grande Recife). M5Stack lists this model as **end of life**; the successor is the **M5StickS3** *[Verified: shop.m5stack.com, 2026-11]*. Stock may run out; buy spares early.

## What it has

| Item | Detail |
|---|---|
| Processor | ESP32-PICO-V3-02, dual core up to 240 MHz, 8 MB flash, 2 MB PSRAM |
| Wireless | **Wi-Fi 2.4 GHz only** (Bluetooth LE also available on the chip) |
| Motion sensor (IMU) | MPU6886, 3-axis accelerometer + 3-axis gyroscope |
| Microphone | SPM1423 (digital PDM) |
| Sound output | **Passive buzzer** (beeps and tones) |
| Buttons | 3 (A on the front, B on the right side, C/power on the left side) |
| Screen | 1.14" color TFT, 135 x 240 |
| LEDs | 1 red (shares a pin with the infrared emitter), 1 green (sleep indicator) |
| Other | Real-time clock (BM8563), infrared emitter |
| Battery | **200 mAh** Li-ion, inside |
| Ports | USB-C (charge and programming), 1 expansion port (HY2.0-4P: I2C + I/O + UART) |
| Size and weight | 48 x 24 x 13.5 mm, 16.7 g, plastic shell |
| Operating temperature | 0 to 40 °C |

## What it does NOT have

| Missing | Consequence for Nolie |
|---|---|
| **GPS / any positioning** *[Verified: not on the spec page]* | No coordinates. Room-level location is possible indoors with Wi-Fi (`08-location.md`); outdoors is not |
| **Cellular / SIM** | Alerts only leave through **Wi-Fi**. Outside Wi-Fi coverage the wristband beeps but cannot tell anyone |
| **Speaker** | Only a passive buzzer: beeps, not speech. The wristband **cannot play a voice** to the person with usable quality *[Unverified for very low-quality 1-bit audio; not tested]* |
| **Heart-rate sensor** | Not on the board. An external module on the expansion port would be needed |
| **Vibration motor** | Alerts to the wearer are sound and screen only |
| **Water resistance** | Not specified on the page. Treat it as **not waterproof** |

## Limits that shape the scope

- **Battery.** 200 mAh is small. With Wi-Fi and the sensor running the battery lasts hours to about a day, depending on the firmware; **not measured yet** *[Unverified]*. Continuous audio streaming would drain it much faster *(estimate: 1 to 2 hours; not measured)*.
- **Microphone quality** for speech recognition and for health sounds is **[Open]**: not tested.
- **Wi-Fi 2.4 GHz only.** A phone hotspot must be set to 2.4 GHz (on iPhone: "Maximize Compatibility").
- **Wrist placement** makes fall detection harder than waist or chest placement (arm movement adds noise).

## Pins (reference)

The firmware uses the **M5Unified** library, which hides pins. For reference (official page): IMU and RTC on I2C (SCL G22, SDA G21); microphone CLK G0, DATA G34; buzzer G2; buttons A G37, B G39, C G35; IR emitter and red LED G19; expansion port G32 and G33.

## Development environment (what we set up)

- Mac with Apple Silicon. **Arduino CLI 1.6.0** (Homebrew), **ESP32 core 3.3.12** (Espressif), **M5Unified 0.3.0**. Board name for the CLI: `esp32:esp32:m5stack_stickc_plus2`.
- The Arduino CLI bundles a helper tool built for Intel Macs, so **Rosetta 2** must be installed on Apple Silicon.
- The USB cable must carry **data** (a charge-only cable makes the serial port not appear).
- Flashing a new program **replaces the factory menu** (Wi-Fi, Bluetooth demo).

## Alternatives considered *[see 18-research-log.md]*

LilyGo T-Watch S3, Bangle.js 2, PineTime, Seeed XIAO nRF52840 Sense. All are imported; none was confirmed for sale in Brazil with a short delivery time.

## Open

- **[Open]** Spare units and the final enclosure (3D-printed case, strap). The team mentioned printing a case and buying a watch kit.
- **[Open]** Whether a board with a **real speaker** is needed for the voice features.
