# 23. Phone connection (location and wristband link)

> Status: **[Proposal]** based on web research on 2026-11-18, **revised the same day** after the team decided to use the **real wristband** and not a phone browser acting as the wristband. Most sources are developer forums, vendor pages and mailing lists, **not Apple or W3C primary documentation**; verify on a real iPhone before building on any of it. Last updated: 2026-11-24.

## Decision that shapes this document

**Update 2026-11-24 (D12, D19 to D26): the jury tests with a virtual wristband in the phone browser, and it is built.** `/pulseira` with the API on is the wristband and the locator in one device (Flow A, `26-features-and-frontend.md`); the real wristband is for the video and the final (D8, superseded in part by D12), with the phone as locator only (Flow B, proposal P10, not built). The text below predates that decision and describes the real wristband (Flow B); the virtual wristband (Flow A) is the phone test path. Location is **nice to have**; the stage demo can work without it (D6). If we want it, we want a **quick win**. The iPhone Shortcut is only an **example** of a quick win (Eric), not a requirement.

## Two different needs

| Need | Question |
|---|---|
| **Location** | How does the server learn where the person is, since the wristband has no GPS? |
| **Link** | Does the wristband need to talk to the phone directly (Bluetooth), or only through the server? |

For the quick win the answer to the second is: **no link**. The wristband talks to the server over Wi-Fi; the phone talks to the server separately; the server joins them by person.

## What the research found

**1. A web page cannot talk Bluetooth on an iPhone (Safari).**
- Safari on iOS **does not implement Web Bluetooth** according to the sources found, including a March 2026 article that says it still holds with Mobile Safari 26.4 ([WikiDocs](https://wikidocs.net/blog/@jaehong/9754/), [BeaconZone](https://www.beaconzone.co.uk/blog/?p=9850), [HangTime browser support](https://stevie-ray.github.io/hangtime-grip-connect/browser-support)).
- Workarounds need an extra install and are new and unverified: [WebBLE (App Store)](https://apps.apple.com/app/id6761301368), [`@ios-web-bluetooth/core`](https://socket.dev/npm/package/@ios-web-bluetooth/core).
- Web Bluetooth works in Chrome on Android (same sources). **[Unverified by us]**
- A **native app** can use Bluetooth on iOS.

**2. Bluetooth in the background on iOS is limited.** A native app can scan and connect in the background with the right mode and **state restoration**, but the rules are fiddly and scanning slows down; see Apple's [QA1962](https://developer.apple.com/library/content/qa/qa1962/_index.html) and a [forum thread](https://developer.apple.com/forums/thread/815286). Mixed evidence.

**3. Location from a web page works only while the page is open, and only over HTTPS.**
- Geolocation needs a **secure context** (HTTPS, or `localhost`) ([Chrome](https://developer.chrome.com/blog/geolocation-on-secure-contexts-only)). A plain `http://192.168.x.x` page will **not** get location.
- On iOS, `watchPosition` pauses when the screen locks or the page goes to the background ([WebKit bug 193946](https://bugs.webkit.org/show_bug.cgi?id=193946), [Apple forum](https://developer.apple.com/forums/thread/16596), [Progressier](https://progressier.com/pwa-capabilities/geolocation)). Reports are mixed.
- The **Screen Wake Lock** API can keep the screen on: Safari on iOS 16.4 to 18.3 has partial support and 18.4 and later full support, per [caniuse](https://caniuse.com/wake-lock). It needs HTTPS.

**4. An iPhone Shortcut can send the location with no app and no browser.** Guides describe a Shortcut with **Get Current Location → Get Contents of URL (POST, JSON body)** to a webhook, and an automation setting to run without asking: [Apple's Shortcuts guide](https://support.apple.com/en-au/guide/shortcuts/apd58d46713f/3.5/ios), [Make.com guide](https://make.com/en/help/app/shortcuts), and a Home Assistant thread titled ["iOS Shortcuts with HA (No SSL Required)"](https://community.home-assistant.io/t/ios-shortcuts-with-ha-no-ssl-required/89529), which suggests plain `http://` calls work. **Mostly third-party integration guides; not tested by us on an iPhone.**

## Options (real wristband)

| Option | How | Location | Needs | Verdict |
|---|---|---|---|---|
| **S. iPhone Shortcut → HTTP POST** | A Shortcut on the person's iPhone sends the current location to `POST /api/persons/:id/location` (one tap, or an automation) | Last known, with its **age** | A Shortcut, the server reachable from the phone (plain `http://` over the local network seems to work; **[Unverified]**) | **The quick win.** No app, no browser, no HTTPS needed. The endpoint **already exists** |
| **P. Location page kept open** | A small web page with `watchPosition` and Wake Lock, sending over WSS | Continuous while the page is open and the screen on | **HTTPS and WSS** (a tunnel or a hosted server); iOS 16.4+ | Works, but the phone must stay unlocked and on that page; more fragile |
| **R. Registered place** | The address or room typed in the registration | Fixed | Nothing | **The dodge.** Already the stage-demo choice (D6) |
| **N. Native app with Bluetooth bridge** | An app holds a Bluetooth link to the wristband and forwards events and location | Phone GPS, also in the background | A native app, a GATT service on the wristband, app stores or TestFlight | The real answer for outdoors; **too large for the hackathon** |
| **B. Android Chrome Web Bluetooth bridge** | A page connects to the wristband by Bluetooth | While the page is open | Android Chrome only | Not for iPhone |
| **V. Virtual wristband in a phone browser (Flow A)** | `/pulseira` acts as the wristband; "Compartilhar localização" sends the phone position to `POST /api/persons/:id/location` | Phone GPS while the page is open | HTTPS (`28-test-on-a-phone.md`) | **Built** (D12, D19 to D26). The jury path; kept in memory only, 6 h at most |

## Recommendation *[Proposal]*

1. **Quick win: S (iPhone Shortcut).** Before the demo (or when moving), run the Shortcut; the server keeps the last known location and the alert shows it **with its age**. If it is not worth the setup, fall back to **R** (registered place).
2. **If we want it continuous:** P, accepting the limits.
3. **After the hackathon:** N, plus cellular/GPS hardware as an alternative (`02-wristband-hardware.md`).

## How the pieces connect (option S)

```
iPhone Shortcut ─POST─► /api/persons/:id/location ─► server keeps "last known location" + age ─► dashboard
Wristband ─Wi-Fi─► /ws/device ─► incident opened ─► snapshot = last known location (if recent) + registered room
```

The wristband is **not paired with the phone**; the server joins them by **person id**.

## How to build the Shortcut *[Proposal; steps vary by iOS version; not tested]*

1. Create a Shortcut named for example "Nolie localização".
2. **Get Current Location**, then **Get Details of Locations** for **Latitude** and **Longitude**.
3. **Get Contents of URL**: method **POST**, URL `http://<server-address>:4000/api/persons/seu-jose/location`, request body **JSON** with `lat` and `lng` (the server accepts numbers sent as text), and the header `Authorization: Bearer <token>` if the server was started with `LOCATION_TOKEN`.
4. Run it with one tap, or add it to the Home Screen. Optional: an **automation** (for example, when arriving somewhere) with "ask before running" turned off.
5. Allow Shortcuts to use location when the phone asks.

Networking: the iPhone must reach the server. On the same Wi-Fi this is the laptop's address; away from it you need a tunnel with HTTPS. **[Open]**

## What already exists in the API

- `POST /api/persons/:personId/location` (body `lat`, `lng`, optional `accuracy_m` and `captured_at`) `GET /api/persons/:personId/location` (adds `age_s`) and `DELETE /api/persons/:personId/location` (forgets it, `204`).
- An optional shared secret in the `LOCATION_TOKEN` environment variable, sent as `Authorization: Bearer <token>`. **A demo-grade secret, not real authentication.**
- The location is also pushed to dashboards over `/ws/dashboard`.
- Verified with automated tests and with real HTTP calls (`curl`), **not** with an iPhone.

## Location from the virtual wristband (Flow A)

- On `/pulseira` the person taps "Compartilhar localização" and accepts the browser permission; "Parar de compartilhar" stops new reports and deletes the last point on the server (`DELETE /api/persons/:id/location`, `204`, same `LOCATION_TOKEN` rule as the POST; best effort, so if it fails the point ages out after 6 hours or goes with an API restart). Nothing is sent before the tap, and the caregiver's phone never sends location.
- The page posts the reading to `POST /api/persons/:id/location` with `captured_at` set to the time of the reading.
- The server keeps only the **latest** location per person, **in memory** (lost on restart), and uses it for an alert for at most **6 hours** (`PHONE_LOCATION_MAX_AGE_S` in `api/src/alerts/incident/location.ts`). Older, or none: the registered address; with no address either, the alert says "Local não informado". Never a room (Q4).
- With `SEED_ADDRESS=0` on a fresh database the demo person has no address, so the phone location is the only source (D25). An existing database keeps the address it already has (the seed only fills what is missing).
- The page keeps reporting only while it is open and the screen is on (iOS pauses `watchPosition` otherwise).

## Freshness and honesty

- Show the **age** of the location ("há 6 min"). **Never present an old location as current.** A threshold (for example 10 minutes) turns it into "last seen near...". **[Open]** the threshold.
- If there is none, use the registered room and say so.
- **Consent and an off switch** for location sharing (`10-privacy-lgpd-security.md`).

## Open

- **[Open]** Does the team want location in the first version, or only the registered place (R)?
- **[Open]** How the iPhone reaches the server (same Wi-Fi vs tunnel with HTTPS).
- **[Open]** Location freshness threshold and wording.
- **[Open]** Native app and wristband Bluetooth after the hackathon (Q14 in `11-decisions.md`).
