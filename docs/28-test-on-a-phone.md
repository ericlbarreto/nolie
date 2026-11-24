# 28. Test on a phone

> How to open the web app on a real phone over one HTTPS address, with the laptop running everything. Geolocation, motion and the microphone only work in a secure context (`docs/23`), so a plain `http://192.168.x.x` page is not enough.

## Recipe

1. `brew install cloudflared` (once).
2. Start the API with the voice settings: `api/.env.voice` (needs `MONGODB_URI`, and a Deepgram key for speech). Default port 4000; a worktree uses 4001 to 4003, so set `API_PROXY_TARGET` for the web.
3. Start the web with `VITE_API_URL=same-origin` (in `web/.env`). Vite proxies `/api` and `/ws` to the API (`API_PROXY_TARGET`, default `http://localhost:4000`), so the phone needs one origin only.
4. `cloudflared tunnel --url http://localhost:5173` and copy the `https://…trycloudflare.com` address.
5. On the phone open `https://…trycloudflare.com/pulseira`; on the laptop open `/painel` at the same address.

If the first load gets HTTP 429 (quick tunnels cap in-flight requests), serve the built app instead: `cd web && vite build && vite preview --port 5173` (the preview proxies the same way; HMR is not needed on the phone).

## Phone

- Open it in Safari or Chrome, not inside WhatsApp or Instagram (in-app browsers block sensors and the microphone).
- Set Auto-Lock to "Never" while testing; the page cannot keep sensors and location running with the screen off.

## Security for anything public

The tunnel address is reachable by anyone who has it.

- Set `DEMO_TOKEN` on the API (and `VITE_API_TOKEN` on the web).
- Keep `DEV_ENDPOINTS=0` and `DEV_TOOLS=0`.
- Leave `LOCATION_TOKEN` unset, or set `VITE_LOCATION_TOKEN` to match.
- Stop the tunnel afterwards.
- Synthetic data only.

## Real-device check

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
