# 26. Features and front end

> Status: **[Decision]** by Robério for the screens and the front-end stack; items marked **[Open]** still need the team. Source: the Claude document "Nolie — features e frontend", brought into the repo on 2026-11-21 and updated with the decisions of that day (`11-decisions.md`, D12 to D16). Last updated: 2026-11-24. Owner: Robério (`web/`).
> Product overview and hackathon rules: [`25-product-and-hackathon.md`](25-product-and-hackathon.md). Server as built: [`09-architecture-and-data.md`](09-architecture-and-data.md). Screen-to-endpoint map: [`20-ui-to-api-map.md`](20-ui-to-api-map.md).

## Features

The demo needs features 1 to 4 without failures. Feature 4 is Nolie's second differentiator, next to the escalation, and weighs the same in the demo and the video. Feature 5 comes in if there is time.

| # | Feature | What it does | Priority |
|---|---|---|---|
| 1 | AI triage after a fall | The wristband beeps and asks on screen whether everything is fine. The microphone records **30 s from the detection** (D11) and the AI classifies the answer: "tô bem", a call for help, a moan, or silence | Demo |
| 2 | Agentic escalation | WhatsApp to the first contact with a summary. No confirmation in 2 min: a call to the next contact. Then guidance to call the SAMU (192) | Demo |
| 3 | Caregiver dashboard | Wristband status, alerts, timeline, and scenarios so the jury can test without the wristband | Demo |
| 4 | Family agent and insights | The wristband **listens all the time** (D13); when the person says something relevant, the agent acts, tells the family and organises it on the Agente screen, with practical help and the week's insights | Demo (core) |
| 5 | Unusual routine alert | Warns when the person breaks their pattern, for example has not left bed by 11h | If there is time |

## Family agent and insights

The wristband listens continuously. When the person says something relevant, the agent understands the request, acts, tells the family and records everything on the Agente screen, with practical help next to it and the week's insights. This is what turns Nolie from an alarm into a day-to-day companion. In the demo it weighs as much as the fall: the dashboard shows, next to the alert, the agent card and the week's insights, and the video shows a spoken message turning into an action.

**There is no "tap to talk"** (D13). How the real wristband listens all the time (always-on microphone, on-device voice detection, rolling buffer or continuous upload) is Mateus's decision (Q21, `05-voice-and-listening.md`). The virtual wristband listens while its page is open.

### What the agent does with each kind of message

| Category | Example from the person | What the agent does | Help shown in the insights |
|---|---|---|---|
| Medication | "O remédio da pressão tá acabando" | Adds it to the shopping list and tells the caregiver | Pharmacies near the person, with address, distance, phone and a route link |
| Appointment | "Minha consulta no Hospital X ficou pra quinta às três" | Creates the calendar event and asks the group who takes him | The hospital mentioned, with address, phone and a route link; who takes him |
| Health report | "Tô meio tonta hoje" | Records the report and tells the caregiver. **[Open, Q18]** whether it may also make fall detection more sensitive that day | The report next to the wristband's activity, and "levar para a próxima consulta" |
| General request | "Preciso de alguém pra trocar a lâmpada" | Tells the family group | Who answered and the status of the request |

If a report has urgent signs, such as chest pain or shortness of breath, the agent tells the caregiver at once and the card shows the shortcut to the SAMU (192).

### Agent rules

- **Never diagnoses or recommends medication.** It records what the person said and helps the family act. Medication help shows where to buy, never what to take.
- **Shows what it understood.** The wristband displays "Anotei: consulta qui 15h". If the agent is unsure, the card appears as "precisa de confirmação" for the family.
- **Everything is traceable.** Each card keeps the audio, the transcript and the actions the agent took.
- **Fictional data only in the demo.** Seu José has a fictional address; pharmacies and hospitals are real public places near it.

## Screens

Five screens in one responsive web app. Fewer screens, better made. The final design is in Paper, file **Nolie**, page **Telas**, in this order (`17-ui-references.md`).

| # | Screen | Route | Designed for |
|---|---|---|---|
| 1 | Entry with QR code | `/` | Computer; on a phone it opens the wristband |
| 2 | Wristband: virtual and physical display | `/pulseira` and firmware | Phone; 135 × 240 display |
| 3 | Caregiver dashboard: is he fine right now? | `/painel` | Computer and phone |
| 4 | Family agent: tasks, messages, insights and conversation | `/agente` | Computer only for now |
| 5 | Alert detail | `/alerta/:id` | Computer and phone |

Left out: "Preparar a demo"; a separate conversation screen (the conversation with the agent is a modal inside the Agente screen). Settings (family, medicines, doctors, address) came later: see "6. Settings". The dashboard shows only an agent summary card and an insights card, with a shortcut to the Agente screen.

**[Open]** The phone layout of the dashboard has a bottom tab "Agente", but the Agente screen has no phone design yet. Until it does, that tab opens the desktop layout.

### 1. Entry with QR code

Goal: the juror understands the product in 10 seconds and starts testing.

- Headline "Ninguém fica sozinho no chão." and one line explaining Nolie
- Full photo of Seu José with the real wristband (M5StickC Plus2) on his wrist
- "Como funciona" in 3 steps: detects the fall, asks whether everything is fine, tells the family until someone answers
- Buttons "Testar no celular" (opens the QR code) and "Como funciona"; "Ver painel do cuidador" at the top right
- Fixed footer: "Dados sintéticos. Não substitui o 192."
- States: default; QR code modal. On a phone the main button becomes "Usar este celular como pulseira".

### 2. Virtual wristband

Goal: the juror's phone becomes the wristband, with the same display, large and simple (D12).

| State | What appears |
|---|---|
| Permissions | A short explanation and the "Começar" button (motion sensor, microphone and wake lock in the same tap) |
| In-app browser | "Abra este link no Safari ou no Chrome." (no copy-link button) |
| Ready | Time and date, "A pulseira está ouvindo", "Simular queda", the location card ("Compartilhar localização" / "Parar de compartilhar") and "Conectada ao painel". **No battery** (D22) |
| Hearing speech | A sound wave while the person talks; it stops by itself after a pause |
| Noted | What the agent understood, for example "Anotei: consulta qui 15h" |
| Possible fall | "Você está bem?", a countdown of `triage_wait_s` (20 s when the policy has none, D20) and a huge "Estou bem" button, plus "Preciso de ajuda agora". When the countdown ends the device sends `fall_confirmed` (D19) |
| Help on the way | Header "Pedimos ajuda" and "Estamos chamando sua família.", then the escalation steps once the server sends them, or "Pedimos ajuda. Aguardando resposta da família." after 10 s without them. "Estou bem, foi engano" is hidden with the API on; the screen says "Se foi engano, avise a família pelo telefone." (D24) |
| Background | "Mantenha esta tela aberta" |
| Reopened during a fall | After a reload or a closed tab, an incident of this wristband still in `detected` or `alarm` would swallow the next fall as a repeat (the server has no triage timer). Once started and online, the page reads the overview and takes it back: "Você está bem?" with a fresh `triage_wait_s` window and nothing sent until the answer or the silence (then `fall_confirmed`, once). The answers go without `incident_ref`, so the server uses the device's open incident (the view does not carry the device event id) |

#### Permission states and copy (API on)

| Situation | What the screen says |
|---|---|
| Microphone denied | "O microfone está desligado. Para ligar: Ajustes > Safari > Microfone." (iPhone) or "O microfone está desligado. Para ligar: toque no cadeado ao lado do endereço." |
| No microphone | "O microfone não está disponível neste celular." |
| Motion denied | "A detecção de queda está desligada. Recarregue a página e toque em Permitir. Você ainda pode usar Simular queda." |
| Motion unsupported | "A detecção de queda não funciona neste aparelho. Você ainda pode usar Simular queda." |
| Location off or not asked | A card with "Compartilhar localização"; after a refusal "A localização está desligada. Para ligar, permita a localização para este site nos ajustes do navegador."; unsupported: "Este celular não informa a localização." |
| Location on | "Mostrando onde este celular está no painel da família." |

The buttons keep working when a permission is denied. Without `VITE_API_URL` the screen is the local demo as before; with the API on it is the real virtual wristband (Flow A, `11-decisions.md` D19 to D26). The modules live in `web/src/features/pulseira/` (`device.ts`, `mic.ts`, `vad.ts`, `ack.ts`, `voice.ts`, `location.ts`, `motion.ts`, `clip.ts`) and the route in `web/src/routes/pulseira.tsx`.

#### Test panel

`/pulseira?dev=1` shows "Ferramentas de teste": connection, `DEVICE_ID`, last acknowledged event, location state, "Enviar como fala", "Simular queda" and "Limpar relatos" (`POST /api/voice/v1/dev/reset`). When the server answers 403 it says "Ferramentas de teste desligadas no servidor". It stays until the final delivery (D26), then the API runs with `DEV_TOOLS=0`.

**[Open: Paper]** The Paper screens still show "Toque para falar", "Gravando" and "Parar". They must be redrawn for continuous listening before this screen is built.

### 2b. Physical wristband display (135 × 240)

Goal: the person understands everything from one word.

| State | What appears |
|---|---|
| Normal | Time, battery and a listening indicator |
| Hearing speech | A short beep and "Ouvindo…" |
| Noted | What the agent understood, for example "Anotei: consulta qui 15h" |
| Possible fall | "Você está bem?" with a countdown; one press answers "sim" |
| Help on the way | "Avisamos a Maria" |
| No connection | Offline icon; the event waits in the queue |

The display is firmware (Eric). What the firmware can show today is in `firmware/wristband/README.md`.

### 3. Painel (the diary) and Insights (D27)

Goal: the caregiver sees what happened, day by day, and acts on what needs a person.

- Header: logo, the **Painel** and **Insights** tabs (active = dark pill) and, at the right, who is viewing. On a phone the tabs sit at the bottom
- **Painel** (`/painel`): title "Diário do Seu José", the buttons "Quem cuida do quê" and "Conversar com o agente"
  - Filter chips with the week's counts: Todos, Saúde, Remédio, Consulta, Quedas (only the categories the server produces). "O que é cada categoria" explains each one and what the agent does with it
  - The week strip: 7 days with the count, a bar coloured by category and one highlight (a fall, an urgent recado, a repeated category or the last recado). The selected day is dark; a day with a fall still open turns **full red** ("Agora", or "Em aberto" when it is old); a past fall gets a light red border and a "Queda" tag. Arrows move to other weeks (`?semana=`)
  - The day (`?dia=`): a list or the hour axis (`?ver=linha`, recados above in their colour, falls below). A running fall comes first: red header, "Estou indo" (ack), "Ver detalhes", "Falso alarme" and who was told. A recado card shows the category, "Urgente" when the server marks it, the quote, what the agent did and, when it became a task, who has it ("Eu cuido" / "Pedir para alguém" / "Trocar"); otherwise its status or the Google Agenda link. A past fall shows how it ended, who closed it and the note
- **Insights** (`/insights?categoria=`): one category at a time with its count, what it holds and what the agent does, a factual sentence from the week's counts ("Ele falou de tontura 3 vezes…"), "Anotar para a consulta" when an appointment is ahead, a bar per day, what repeated, and what he said. No advice, no diagnosis
- **Quem cuida do quê** (`/painel/quem-cuida`): the week in numbers on a dark band, a column for tasks with no owner ("Dar para" each person) and one per family member, and what was done in the last 7 days
- "Conversar com o agente": with the agent's WhatsApp number set, asks WhatsApp or here (and can remember the choice on this device); without it, opens the chat

### 4. Task and recado pages

- `/agente/tarefas/:id` and `/agente/recados/:id` stay (WhatsApp links point to them); back goes to the Painel. A medication task draws the home and the nearby pharmacies on an OpenStreetMap map (tiles only; nothing else leaves the browser), lists them with "Ver rota", and shows the prices found on the internet in their own block

Practical help by category:

| Category | What the card shows |
|---|---|
| Medication | Pharmacies near the person with name, address, distance, phone and a "Ver rota" button |
| Appointment | The hospital or clinic mentioned, with address, phone and "Ver rota"; date and time; who takes him |
| Health | Timeline of the report next to what the wristband measured that day; a "levar para a próxima consulta" marker; a shortcut to 192 if there are urgent signs |
| General request | Who in the group answered, and the status |

States: no requests yet; list with tasks; "precisa de confirmação" card (the agent did not understand well); urgent card; place not found (shows only what the person said).

**One owner per task.** Whoever taps "Eu cuido disso" becomes the owner, and the card shows the name and when they took it. "Pedir para alguém" lists the family (Pedro, son; Ana, granddaughter) with what each already has open, plus "Perguntar no grupo da família", where whoever answers first becomes the owner. Also "Passar para outra pessoa" and "Marcar como feito". A side column "Quem cuida do quê" shows what each person has.

**Conversation with the agent.** "Conversar com o agente" opens a modal: at the left, the saved conversations grouped by day and by who asked; at the right, the current conversation with ready-made suggestions. Agent answers can carry actions, such as "Eu compro o remédio", that take the task. Each conversation can be deleted, with a confirmation; deleting a conversation does not delete messages or tasks.

### 5. Alert detail

Goal: show what happened and what the system already did.

- "Possível queda às 14h32" and the status
- Place: the phone's last location (with its age and a "Ver no mapa" link) or the registered home address, never a room (decision Q4 in `11-decisions.md`); omitted when unknown
- Motion chart: free fall, impact, still. **The values come from the detector** (D9): impact ≥ 7.5 g, or ≥ 5 g with free fall; never fixed sample numbers
- Triage: audio player for the 30 s clip, transcript and the AI reading, with the notice "não é diagnóstico"
- Step-by-step escalation: WhatsApp sent, no answer in 2 min, call, confirmed
- Actions: "Falso alarme", "Marcar como resolvido" (on a phone, "Resolvido") and, while the fall is open and nobody answered yet, "Estou indo" (`POST /api/incidents/:id/ack`)
- States: in progress and resolved on a computer; in progress on a phone. False alarm and uncertain AI come later.

### 6. Settings

`/config/:userId` (click the caregiver's name). Tabs: **Perfil**, **Família** (people, "Receber WhatsApp" and "Receber ligação automática", the order of alerts), **Remédios** (name, dose, what it is for), **Endereço**, **Pulseira** (the wristband status and the QR / "Simular neste celular" that makes a phone stand in for it; the same panel opens from the "Pulseira" button of the top bar on every platform screen) and **Apps** (Google Agenda). `?tab=` opens one. "Editar família" on Quem cuida opens Família. The settings screens work at 375 px (the tabs are one row that scrolls); the API is in `27-active-listening-api.md`. Categories are only Remédio, Consulta and Saúde.

### Visual rules for every screen

- White base, dark purple for text and buttons, and a very light lilac ("paper") for card backgrounds. The brand lilac only in the logo, the avatar and the wristband
- One font family, **Onest**, with few sizes and headings at weight 600. Status as coloured text, without tags or pills, and nothing in capitals. No sidebar: at the top, logo, Painel and Insights tabs and the profile
- Text in dark purple, because light lilac on white usually fails the minimum contrast
- Red only for urgency; green only for "resolvido"; amber for "vale ficar de olho" and "sem responsável", never for urgent
- Buttons at least 64 px tall on the person's screens and the virtual wristband
- "Possível queda" and "triagem", never diagnostic language
- The viewer's profile (Maria, Seu José's daughter) at the top right of every family screen; Entrada and the wristband have no profile
- Footer "Dados sintéticos. Não substitui o 192." on every screen

The design tokens (colours, type scale, spacing, radius) are on the Paper **Tokens** page and become the Tailwind theme in `web/`.

## Front-end architecture

One React app serves the juror, the caregiver and the virtual wristband. It talks to the server only through the shapes in `shared/` (`@nolie/shared`), so it can be built from fixtures before every endpoint exists.

### Stack (D15)

| Layer | Choice | Why |
|---|---|---|
| Base | React + Vite + TypeScript | A stack the team knows; fast build; a static app |
| Routes | React Router | Simple routes, no server rendering needed |
| Server data | TanStack Query | Cache, refetch, and updates when live events arrive |
| Local state | `useState` and Context; Zustand only if needed | Little global state: the demo session and the virtual wristband state |
| Style | Tailwind CSS + shadcn/ui components | Speed, accessible components, central colour tokens |
| Validation | Zod, from `@nolie/shared` | The same schemas validate forms and server answers |
| Signal chart | Own SVG or uPlot | Light; it is one chart |
| Maps | Links to a route in the maps app | No map library; the card shows the address and "Ver rota" |

### Folders

The app lives in `web/` (package `@nolie/web`, added to `pnpm-workspace.yaml`), organised by feature:

| Folder | Contents |
|---|---|
| `web/src/routes` | One folder per screen (entrada, pulseira, painel, agente, alerta) |
| `web/src/features/alertas` | Alert card, step-by-step escalation, signal chart |
| `web/src/features/agente` | Week summary, filters, task card, help cards (pharmacies, appointment place, health) |
| `web/src/features/conversa` | Chat with the agent and the simulated WhatsApp |
| `web/src/features/pulseira` | Sensor reading, listening, display and states; the phone's fall detector and its tests |
| `web/src/features/demo` | Anonymous session, QR code, scenarios, restart demo |
| `web/src/components/ui` | Base components with Nolie's tokens |
| `web/src/lib/api` | Server client; switches between fixtures and the real server |
| `shared/` | Zod shapes shared with the server (already exists) |

### Real time

The dashboard and the agent screens subscribe to `/ws/dashboard` (`incident_updated`, `device_status`). Each event updates the TanStack Query cache and the screen re-renders. On reconnect, or when the tab becomes visible again, the app refetches everything.

## Data the front end needs

Shapes that **exist** in `shared/src/` (incident view, timeline, escalation steps, device status, live messages): use them as they are.

Shapes that **do not exist yet** and must be agreed in `shared/` (additive PR, `14-work-split.md`): messages ("recados"), tasks, insights, practical help (places), week summary, agent conversations and their messages. Their content:

| Entity | Main fields | Used in |
|---|---|---|
| Message (recado) | id, created at, category (medication, appointment, health, request), audio, transcript, agent actions, help, status, owner, confidence | Agente, Painel |
| Task | id, message id, category, owner, status (open, in progress, done), taken at, done at | Agente, Painel |
| Help | kind (pharmacies, appointment place, health, urgent) and a list of places: name, address, distance, phone, route link | Message card |
| Week summary | agent text, counts by category, open tasks | Agente, Painel |
| Conversation message | id, author (caregiver or agent), text, time, action buttons | Conversation modal |

### Actions the front end sends

- Create a demo session and register the juror's WhatsApp number
- Send a virtual wristband event (fall, speech) and its audio
- Answer "Estou bem" on the virtual wristband
- "Falso alarme" and "Marcar como resolvido" on an alert (exists: `POST /api/incidents/:id/false-alarm`, `/resolve`)
- "Eu cuido disso", "Pedir para alguém", "Marcar como feito" on a task
- Send a message in the conversation with the agent
- Trigger a scenario and restart the demo

## Virtual wristband: technical notes

The virtual wristband is the riskiest part of the front end, because it depends on the sensor, the microphone and each browser's permissions. Test on a real iPhone and a real Android early.

| Topic | How to solve it |
|---|---|
| Permissions | The "Começar" button asks for the motion sensor (`DeviceMotionEvent.requestPermission()` on iPhone) and the microphone (`getUserMedia`) in the same tap. HTTPS only |
| In-app browser | Detect from the user agent whether the link opened inside WhatsApp or Instagram and show "Abra este link no Safari ou no Chrome." (a copy-link button is not built) |
| Sensor reading | Listen to `devicemotion`, keep the last seconds in a ring buffer and pass them to the detector. The rate varies by phone, so the algorithm uses each sample's real time |
| Detection | Same idea as the wristband: free fall, impact and stillness. A phone in the hand has its own thresholds, separate from the wristband's: the detector `phone-v1` (`web/src/features/pulseira/motion.ts`, `03-fall-detection.md`) |
| Simulate fall | The button injects a synthetic signal into the same path as the sensor, so the rest of the flow is identical |
| Listening | The microphone stays open while the page is open and never stops on idle (D21); voice activity detection cuts a clip when the person speaks and the server transcribes it (speech-to-text) into a recado or tarefa on `/agente`; a fall pauses the phrase segmenting but the microphone stays open and feeds the clip. `MediaRecorder` with the format chosen by `isTypeSupported`: MP4 (AAC) on Safari, WebM (Opus) on Chrome; the format travels with the file. After a fall, 30 s are recorded for the triage; listening resumes when the recording stops, without waiting for the upload ack, and a clip with no samples is not sent |
| Beep and vibration | Beep through the Web Audio API, unlocked on the first tap. `navigator.vibrate` only works on Android |
| Screen on | Screen Wake Lock API, requested again when the tab becomes visible. In the background the sensor and microphone stop, so the screen says "Mantenha esta tela aberta" |
| No connection | The event stays in the page's memory and is resent on reconnect; the screen shows the offline state |

**Decided:** the phone is a device on `/ws/device`, same protocol as the wristband (`web/src/features/pulseira/device.ts`), so the server does not care where the fall came from; no `virtual_phone` kind was built. Events are resent every 3 s and on reconnect until acknowledged. The page resyncs its incident when it returns to the foreground or reconnects, and every 20 s while help is called. The phone reaches the server through one HTTPS origin (`28-test-on-a-phone.md`).

## Development, tests and deploy

- **Start from fixtures.** The client in `web/src/lib/api` has two modes, fixtures and the real server, switched by an environment variable. In fixture mode a layer such as MSW answers with Seu José's synthetic data and simulates live events. For incidents, the real server already runs locally with the fake wristband (`api/README.md`).
- **The server's CORS** allows `WEB_ORIGIN` (default `http://localhost:3000`). Vite serves on `5173`, so set `WEB_ORIGIN=http://localhost:5173` in development.
- **Tests:** the phone's fall detector with unit tests (Vitest) on sample signals of a fall, a false alarm and normal movement; one end-to-end test (Playwright) from the entry page until the alert appears on the dashboard; a manual run on an iPhone and an Android before each video recording.
- **Deploy:** the app is static, so any host with HTTPS works, with a preview link per pull request. The final link must stay online during the whole evaluation. **[Open]** the host (Q6).
- **Out of scope:** PWA, dark theme, other languages, several people per caregiver.
