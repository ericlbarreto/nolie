# 28. Test on a phone

> How to open the web app on a real phone over one HTTPS address, with the laptop running everything. Geolocation, motion and the microphone only work in a secure context (`docs/23`), so a plain `http://192.168.x.x` page is not enough.

## Recipe

1. `brew install cloudflared` (once).
2. Start the API with the voice settings: `api/.env.voice` (needs `MONGODB_URI`, and a Deepgram key for speech). Default port 4000; a worktree uses 4001 to 4003, so set `API_PROXY_TARGET` for the web.
3. Start the web with `VITE_API_URL=same-origin` (in `web/.env`). Vite proxies `/api` and `/ws` to the API (`API_PROXY_TARGET`, default `http://localhost:4000`), so the phone needs one origin only.
4. `cloudflared tunnel --url http://localhost:5173` and copy the `https://…trycloudflare.com` address.
5. On the phone open `https://…trycloudflare.com/pulseira`; on the laptop open `/painel` at the same address.

If the first load gets HTTP 429 (quick tunnels cap in-flight requests), serve the built app instead: `cd web && ./node_modules/.bin/vite build && ./node_modules/.bin/vite preview --port 5173` (the preview proxies the same way; HMR is not needed on the phone). Set `VITE_API_URL=same-origin` before the build: it is baked into the bundle.

## What `/pulseira` does on the phone

With `VITE_API_URL` set, `/pulseira` is the real virtual wristband (Flow A, `docs/11` D19 to D26): "Começar" asks for motion, microphone and wake lock; it listens all the time; a fall comes from the phone sensor or "Simular queda". "Compartilhar localização" is optional. For a run where the place comes only from the phone, start the API with `SEED_ADDRESS=0` **and a fresh database name in `MONGODB_URI`** (the alert then shows the phone location or "Local não informado"). `SEED_ADDRESS=0` only stops the seed from writing the demo address: a database that already has it keeps it (the seed fills only what is missing). Use a fresh database name in `MONGODB_URI`, or remove `address` from the `person_seu_jose` record first. `/pulseira?dev=1` adds the test panel (needs `DEV_TOOLS` on in the API).

## Phone

- Open it in Safari or Chrome, not inside WhatsApp or Instagram (in-app browsers block sensors and the microphone).
- Set Auto-Lock to "Never" while testing; the page cannot keep sensors and location running with the screen off.

## Security for anything public

The tunnel address is reachable by anyone who has it.

- Set `DEMO_TOKEN` on the API (and `VITE_API_TOKEN` on the web). Any `VITE_*` value (`VITE_API_TOKEN`, `VITE_LOCATION_TOKEN`) is inlined into the served JS bundle, so whoever has the tunnel URL can read it. The token only keeps out people who do not have the URL: treat the tunnel URL itself as the secret.
- Browsers cannot send an `Authorization` header on a WebSocket, so `/ws/*` is protected only by the URL.
- Keep `DEV_ENDPOINTS=0` and `DEV_TOOLS=0`.
- Leave `LOCATION_TOKEN` unset, or set `VITE_LOCATION_TOKEN` to match.
- Stop the tunnel after use.
- Synthetic data only.

## Flow B: a real wristband plus the phone as locator *[Proposal, not built, not tested]*

The M5Stick has no GPS. When a real wristband is used, the elder's phone only reports its location, and a web page cannot do that in the background (`docs/23`). The path is an **iPhone Shortcut** that posts to `POST /api/persons/:id/location` (`docs/11` P10). The server joins the wristband and the phone by person.

1. Open Shortcuts and create a Shortcut "Nolie localização".
2. Add **Get Current Location**, then **Get Details of Locations** twice: **Latitude** and **Longitude**.
3. Add **Get Contents of URL**: URL `https://<tunnel-address>/api/persons/person_seu_jose/location`, method **POST**, request body **JSON** with `lat` and `lng` (the server accepts numbers sent as text), header `Authorization: Bearer <token>` only if the API has `LOCATION_TOKEN` set (the demo token does not apply to this route; see "Security" above).
4. Run it with one tap or add it to the Home Screen. For background reports, create an **Automation** (for example at a time of day or when arriving somewhere) that runs the Shortcut with "Ask Before Running" off.
5. Allow Shortcuts to use the location when the phone asks.

Check with `GET /api/persons/person_seu_jose/location`: it returns the position and `age_s`. An alert uses it for at most 6 hours; after that, the registered address, or "Local não informado". Steps vary by iOS version. Use only a team member's phone.

## Real-device check

The HTTP and WebSocket proxy were verified locally and through a quick tunnel by the controller: HTTP 200 on `/api/persons/person_seu_jose/overview` and 101 on `/ws/dashboard`.

Not done yet. Run it once through the tunnel, on a real iPhone and a real Android phone, and record the result here:

- [ ] `/painel` opens and shows live data (no 429, no blocked host).
- [ ] A scratch page (or `/pulseira`) gets the microphone permission.
- [ ] It gets the motion permission (iOS: `DeviceMotionEvent.requestPermission()` inside a tap).
- [ ] It gets the location permission.
- [ ] The WebSocket stays connected (a `/painel` update appears without a reload).

| Device | OS and browser | Painel | Mic | Motion | Location | Notes |
|---|---|---|---|---|---|---|
| iPhone | _to fill_ | | | | | |
| Android | _to fill_ | | | | | |

## Browser run (2026-11-24, desktop Chrome and the app's built-in browser)

End to end against the private test database, the wristband driven by "Enviar como fala" and "Simular queda" (the mic and location prompts were left unanswered, so speech went in as text).

| Check | Result |
|---|---|
| A phrase reaches the Agente live (category, action, status) | Pass |
| "Simular queda" with no answer: the countdown ends, the Painel shows the alert, WhatsApp to Maria, then the call to Pedro | Pass |
| "Estou bem" cancels: the Painel logs "cancelado na pulseira" | Pass |
| "Preciso de ajuda agora": the escalation starts and the card says "Seu José pediu ajuda." | Pass after a fix (it said "Verificando com o Seu José.") |
| "Falso alarme" and "Marcar como resolvido" on the Painel: the wristband shows "Alerta encerrado" and listens again | Pass |
| The wristband reconnects by itself after an API restart and keeps the help screen | Pass |
| A medicine the elder did not name in the records goes to "conferência"; confirming it runs the agent | Pass |
| "Eu cuido disso", "Pedir para alguém", "Marcar como feito" | Pass after a fix (the owner flipped back to "Sem responsável" for about 4 s) |
| "Conversar com o agente": open questions | Pass after two fixes (cut replies were saved; any answer quoting "Losartana 50 mg" was thrown away as advice) |
| Saying twice that a medicine ran out | Pass after a fix (it created a second purchase task) |

Fixed in this run: the wristband screens are smaller; with no mic it says "Microfone desligado", and "Ligando o microfone" while the prompt is open; what was noted shows under the circle even with no mic.

Still open:

- A purchase that is not a medicine ("acabou a fralda") is filed as a symptom: the extractor has no type for it.
- A phrase with nothing to note ("caminhei meia hora") is not kept anywhere.
- The alert shows a phone location hours old ("há 5 h") from an earlier test.
- The Painel header can say "Nenhum alerta agora" for a few seconds after an alert opens.
- Real mic, motion and location on a phone are still unchecked (table above).
