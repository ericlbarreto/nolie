# Painel and Alerta Integration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The caregiver home (`/painel`) and the incident detail (`/alerta/:id`) show the real wristband, the real incident and its escalation, and their buttons ("Falso alarme", "Marcar como resolvido") act on the server.

**Architecture:** Front-end only; the incident API (Eric) already exists. A new `web/src/features/painel/live.ts` reads `/overview`, `/timeline`, `/incidents/:id` and the voice routes (`/messages`, `/tasks`, `/insights`), listens to `/ws/dashboard` (`incident_updated`, `device_status`, `voice_updated`) and maps the server shapes to the existing UI types in `features/painel/data.ts` through pure, tested functions. Without `VITE_API_URL` both screens keep their fixtures and the localStorage demo store exactly as today (the virtual wristband `/pulseira` still drives that demo).

**Tech Stack:** React 19 + Vite, TanStack Query, Vitest (pure mapping functions), `@nolie/shared` types (`Overview`, `DayTimeline`, `IncidentView`).

**Spec:** gaps found on 2026-11-23 (Painel and Alerta read only fixtures and `web/src/lib/demo-store.ts`); routes in `api/src/routes/dashboard.ts`, `api/src/routes/incidents.ts`; shapes in `shared/src/dashboard.ts`, `shared/src/incident.ts`; UI mapping in `docs/20-ui-to-api-map.md`.

## Global Constraints

- Every user-visible string in pt-BR; repository text in English. Report, never diagnose: the triage block keeps "Triagem, não diagnóstico".
- No invented data on screen with the API on: what the API does not give is hidden, not filled with fixture text (examples: "Almoçou e descansou na sala", "Acordou no horário de sempre", battery when `battery` is null, the person's phone number).
- The worker edits only `web/src/features/painel/**`, `web/src/features/alerta/**`, `web/src/routes/painel.tsx`, `web/src/routes/alerta.tsx`. `web/src/lib/api.ts`: append only. Do not edit `web/src/features/agente/**`, `web/src/features/settings/**`, `web/src/lib/demo-store.ts`, `web/src/routes/pulseira.tsx` (another worker owns the Agente; the wristband demo stays as is). No changes in `api/`.
- The acting caregiver is `CAREGIVER_ID` from `web/src/lib/api.ts`. Person is `PERSON_ID`.
- Times shown in São Paulo time (UTC−03:00), format `14h32`.
- Voice routes (`/messages`, `/tasks`, `/insights`) exist only when the API runs with MongoDB; on 404 the cards that need them are hidden, the rest of the page works.
- Synthetic data only. Do not commit unless the human asked.

## Execution Layout

- Worktree `../nolie-wt-painel`, branch `feat/painel-live`, cut from `feat/agente-live-insights` after it is committed. Runs in parallel with the Agente workers (no shared files except appends to `web/src/lib/api.ts`; merge conflicts there are resolved by keeping both appends).
- The worker runs unit tests and typecheck only and does not start servers; Task P4 runs in the main checkout after merging.

## Review Focus

- No active incident and no recados today (fresh day): the home shows the all-clear card with a sentence that does not invent anything ("Nenhum alerta e nenhum recado hoje."), and the timeline shows "Nada registrado hoje." (P2 tests).
- An incident updates while the page is open (escalation moves to Pedro, or someone resolves it on another phone): the card changes within a second through `incident_updated`, no reload (P1 test `applies incident_updated to the cached overview`).
- Two caregivers press "Falso alarme" at once: the second gets an error from the API; the screen says "Esse alerta já foi encerrado." and shows the server state (P3 test `actionError`).
- `/alerta/:id` with an id that does not exist: "Alerta não encontrado." with a link back to the Painel, not the fixture (P3).
- The wristband never reported (`device` null or `battery` null): greeting meta omits battery/online instead of printing "null" or "bateria %" (P2 test `greetingFrom without device`).

## File Structure

| File | Responsibility |
|---|---|
| `web/src/features/painel/live.ts` (new) | queries + live updates for the Painel and Alerta |
| `web/src/features/painel/map.ts` (new) | pure mappers server → UI types |
| `web/src/features/painel/map.test.ts` (new) | tests of the mappers |
| `web/src/routes/painel.tsx` | uses live data when `API_URL` is set |
| `web/src/features/painel/all-clear-card.tsx`, `day-timeline.tsx` | empty states; call button hidden without a phone |
| `web/src/features/alerta/alert-detail.tsx` | reads `/api/incidents/:id`, real actions |
| `web/src/features/alerta/data.ts` | `escalationRows(inc, names)` takes caregiver names instead of the fixture map |
| `web/src/lib/api.ts` | append `connectDashboard(onMessage)` |

---

### Task P1: Live data layer

**Files:** Create `web/src/features/painel/live.ts`; modify `web/src/lib/api.ts` (append).

**Interfaces:**
- Produces in `lib/api.ts`: `connectDashboard(onMessage: (event: { type?: string } & Record<string, unknown>) => void): () => void` — same reconnect logic as `connectLive`, passes every `event`.
- Produces in `live.ts`: `useOverview(): UseQueryResult<Overview>` (key `["painel", "overview"]`); `useTimeline(date?: string)` (key `["painel", "timeline", date]`); `useIncident(id: string)` (key `["painel", "incident", id]`); `useVoiceDay()` returning `{ messages, tasks, insights } | undefined` from `/messages?range=day`, `/tasks?status=open`, `/insights` (keys under `["voice", ...]`, 404 → `undefined`); `usePainelLive()` mounting one `connectDashboard` that on `incident_updated` writes `event.incident` into `["painel","incident",id]` and into `overview.active_incident` (set to null when the incident is final: `resolved`, `cancelled`, `dismissed`), then invalidates `["painel","timeline"]`; on `device_status` patches `overview.device`; on `voice_updated` invalidates `["voice"]`.
- Produces: `applyIncidentUpdate(overview: Overview, incident: IncidentView): Overview` (exported, pure).

- [ ] **Step 1: Failing test** in `map.test.ts`: `applies incident_updated to the cached overview` — overview with `active_incident: null` + incident `status: "escalating"` → `active_incident.id === incident.id`; same incident with `status: "resolved"` → `active_incident === null`.
- [ ] **Step 2: Run** `cd web && npx vitest run src/features/painel/map.test.ts` — FAIL.
- [ ] **Step 3: Implement** `applyIncidentUpdate` in `map.ts`, the hooks in `live.ts`, `connectDashboard` in `lib/api.ts`.
- [ ] **Step 4: Run** tests + `npx tsc --noEmit` — PASS.
- [ ] **Step 5: Commit** `feat(web): live data layer for the Painel`

### Task P2: Painel on real data

**Files:** Modify `routes/painel.tsx`, `features/painel/map.ts`, `all-clear-card.tsx`, `day-timeline.tsx`, `agent-card.tsx`/`insights-card.tsx` only if a prop must become optional.

**Interfaces:**
- Consumes: P1 hooks.
- Produces in `map.ts`:
  - `greetingFrom(o: Overview, caregiverName: string, now: Date): Greeting` — title "Bom dia|Boa tarde|Boa noite, {name}" (5–12h, 12–18h, otherwise); meta "Domingo, 15 de novembro · Seu José, 78 anos · pulseira online · bateria 78%" dropping the parts the API does not give; `metaShort` without the person part.
  - `alertFrom(inc: IncidentView, names: Record<string, string>, now: Date): ActiveAlert` — `clock` = opened time; title "Possível queda na {room}" / "Possível queda" without room / "Pedido de ajuda (SOS)"; description from `triage.verdict` (`no_response` → "Seu José não respondeu à pulseira.", `needs_help` → "Seu José pediu ajuda.", `ok` → "Seu José disse que está bem.", else "Verificando com o Seu José."); `steps` from `escalation.steps` (done/current/next) plus a last "Depois · Orientar SAMU 192" step when `samu_guidance_at` is in the future.
  - `dayEventsFrom(timeline: DayTimeline, messages: ApiMessage[] | undefined): DayEvent[]` — incidents (tone `urgent` while not final, else `muted`, text = item `title` + room) and recados (`Recado: "{quote}"`), newest first; no routine rows.
  - `agentSummaryFrom(messages, tasks): AgentSummary` and `weeklyInsightsFrom(insights, tasks): WeeklyInsights` — counts and quotes only; the insights highlight = top `highlights[0]` (`value` = count, `suffix` "×", `text` = "{label} esta semana."), rows = open medication task (owner or "Sem responsável") and up to one more highlight; nothing about sleep/routine.
  - `allClearFrom(messages, tasks, now): AllClearSummary` — status "Sem alertas hoje"; summary e.g. "Mandou 3 recados hoje. 2 coisas precisam de alguém." or "Nenhum alerta e nenhum recado hoje."; `phone: ""` (no phone in the API).
- [ ] **Step 1: Failing tests** in `map.test.ts`: `greetingFrom` (afternoon, online, battery 78 → exact meta above); `greetingFrom without device` (meta has no "pulseira"/"bateria"); `alertFrom` (escalating, step 1 done to Maria, step 2 current to Pedro → titles "14h33 · WhatsApp para Maria", "Agora · Ligando para Pedro"); `dayEventsFrom` merges and sorts; `allClearFrom` empty day → "Nenhum alerta e nenhum recado hoje.".
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** the mappers; in `painel.tsx` with `API_URL` set: `active = !!overview.active_incident` (keep `?estado=` overrides for screenshots), render from mappers, "Falso alarme" → `apiPost(\`/api/incidents/${id}/false-alarm\`, { caregiver_id: CAREGIVER_ID })` then invalidate `["painel"]`; loading state "Carregando o painel…" (no fixture flash); `AllClearCard` hides the call button when `phone` is empty; `DayTimeline` shows "Nada registrado hoje." when empty. Without `API_URL`: unchanged.
- [ ] **Step 4: Run** tests + tsc — PASS.
- [ ] **Step 5: Commit** `feat(web): Painel on the server's data`

### Task P3: Alerta detail on real data

**Files:** Modify `features/alerta/alert-detail.tsx`, `features/alerta/data.ts`, `routes/alerta.tsx` (pass `id`).

**Interfaces:**
- Consumes: `useIncident(id)`, `useOverview()` (member names: `Object.fromEntries(o.members.map(m => [m.caregiver_id, m.name]))`).
- Produces: `escalationRows(inc: IncidentView, names: Record<string, string>): EscalationRow[]` (fixture callers pass `caregiverNames`); `actionError(status: number): string` in `map.ts` — 409 → "Esse alerta já foi encerrado.", 0 → "Sem conexão com o servidor. Nada foi salvo.", else "Não deu para salvar. Tente de novo.".
- [ ] **Step 1: Failing tests**: `actionError` values above; `escalationRows` with `{ cg_pedro: "Pedro" }` names a step of `cg_pedro` "Pedro".
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement**: with `API_URL`, read `:id` and render the server incident; "Falso alarme" → `/false-alarm`, "Marcar como resolvido" → `/resolve { caregiver_id, resolution: "ok_confirmed" }`; on success invalidate `["painel"]`; errors show `actionError` inline under the buttons; audio player src `${API_URL}${clip.url}` when `clip` exists, else the clip block says "Sem áudio desta vez."; triage block from `incident.triage` (hide when absent); motion chart from `sensor_trace.impact_g`/`free_fall_ms`; 404 → "Alerta não encontrado." + link "Voltar ao painel".
- [ ] **Step 4: Run** tests + tsc — PASS.
- [ ] **Step 5: Commit** `feat(web): incident detail on the server's data`

### Task P4: End-to-end check in the browser (coordinator or worker)

- [ ] Start the API with `DEV_ENDPOINTS=1` and `ESCALATION_TIME_SCALE=0.05` added to `api/.env.voice` for the session (do not commit it), and the web app.
- [ ] `cd api && npx tsx tools/fake-wristband.ts confirmed` → within ~2 s `/painel` shows the alert card with the real time and escalation steps, no reload; the timeline has the incident.
- [ ] Open "Ver detalhes" → `/alerta/<id>` shows impact in g, triage (or its absence), "Quem já foi avisado" with real names.
- [ ] Press "Falso alarme" → `curl /api/incidents/<id>` shows `resolution: "false_alarm"`; Painel returns to the all-clear card.
- [ ] Repeat with `fake-wristband.ts sos` and "Marcar como resolvido" → `resolution: "ok_confirmed"`.
- [ ] Without `VITE_API_URL`, `/painel`, `/alerta/x` and `/pulseira` behave as before (fixtures + demo store).
