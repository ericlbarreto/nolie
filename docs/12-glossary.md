# 12. Glossary

> Status: living document. Last updated: 2026-11-18.

| Term | Meaning |
|---|---|
| **Nolie** | The product: a wristband plus server and dashboard for elderly people at home |
| **Wristband** | The wearable device. Prototype: M5StickC Plus2 |
| **IMU** | The motion sensor (accelerometer plus gyroscope). On the prototype: MPU6886 |
| **g** | Unit of acceleration; 1 g ≈ gravity. A device at rest reads about 1.0 g |
| **`|a|`** | Total acceleration magnitude, in g |
| **Free fall** | A moment where `|a|` is close to 0 g (the device is falling) |
| **Impact** | A sharp spike in acceleration (hitting something) |
| **MAD** | Mean absolute deviation of `|a|` from 1 g over a window; low = still, high = moving |
| **Gyro** | Rotation rate in degrees per second (°/s) |
| **Cancel window** | The 20 s after a detected fall in which the person can press "I'm fine" |
| **SOS** | Manual alert: hold button A for 1.5 s |
| **Heartbeat** | A periodic "I'm alive" message from the wristband with battery and signal |
| **Event** | A message from the wristband to the server (fall, SOS, heartbeat...) |
| **Command** | A message from the server to the wristband (ring, show message...) |
| **Wi-Fi fingerprint** | The list of visible Wi-Fi networks and their signal strengths at a spot; used to guess the room |
| **RSSI** | Received signal strength of a Wi-Fi or Bluetooth signal |
| **Calibration** | Walking through the home recording a fingerprint per room (location), or recording sensor data to tune the fall thresholds |
| **WebSocket** | A two-way connection between the wristband or browser and the server |
| **Active listening** | The wristband's microphone being used to understand what the person says (planned; mode to be decided) |
| **Insight / report** | A fact extracted from what the person said, or a summary of them; never a diagnosis |
| **LGPD** | Brazil's general data protection law |
| **Contract** | The agreed shape of data shared between areas (`shared/`) |
| **Family / contact** | A person who receives alerts and reports |
| **Dashboard** | The web app the family uses (`web/`) |
