# Onboarding do avaliador (um Seu José por avaliador) — Implementation Plan (v2)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cada avaliador faz um cadastro curto, confirma o WhatsApp mandando um código para a Nolie, ganha o próprio Seu José isolado dos outros, conecta o celular como pulseira e testa tudo de verdade.

**Architecture:** No modo avaliador (`ONBOARDING_REQUIRED=1`) a API bloqueia tudo por padrão e só libera com o código de acesso do avaliador, que aponta para um idoso de demonstração criado no cadastro. A verificação é invertida: o avaliador manda "NOLIE <código>" pelo WhatsApp e o webhook liga o número ao cadastro. A web lê a sessão (ids + código) do navegador no carregamento e recarrega a página sempre que a sessão muda.

**Tech Stack:** API Fastify 5 + Zod + MongoDB (vitest; Mongo com `MONGO_MEMORY=1`); web React 19 + Vite + Tailwind v4 (vitest sem jsdom); shared Zod.

**Spec:** `docs/superpowers/specs/2026-11-29-avaliador-onboarding-design.md` (decisões 1–32; 23–32 prevalecem sobre as anteriores onde conflitam).

## Global Constraints

- Worktree `/Users/roberiof/Dev/nolie-wt-onboarding`, branch `feat/onboarding-avaliador` (base `feat/cadastros`). Ler `AGENTS.md`. Código/commits em inglês; textos de tela em pt-BR; nunca inferir gênero.
- Tudo novo atrás de `ONBOARDING_REQUIRED=1` (padrão "0"). Com "0" o comportamento atual é idêntico e toda suíte existente fica verde. Cada tarefa traz um teste de regressão do modo "0".
- Variáveis novas (`api/src/config.ts`): `ONBOARDING_REQUIRED` ("0"|"1"), `AGENT_WHATSAPP_NUMBER` (número público da Nolie, E.164; obrigatório no modo "1"), `DEMO_MAX_ACTIVE` (20), `DEMO_TTL_DAYS` (14), `SIGNUPS_PER_HOUR` (30, global), `SIGNUPS_PER_IP_PER_HOUR` (5), `DEMO_ADMIN_TOKEN` (opcional, Parte 2), `ACCESS_SECRET` (obrigatório no modo "1": HMAC de códigos e links assinados). `WEB_PUBLIC_URL` já existe.
- Na partida, modo "1" recusa: sem módulo de voz, sem `ACCESS_SECRET`/`AGENT_WHATSAPP_NUMBER`, com `DEV_ENDPOINTS=1`, `TWILIO_ALLOW_UNSIGNED=1` ou `DEV_TOOLS` ligado.
- Código de verificação: 6 dígitos, 10 min, guardado como HMAC; mensagem aceita: `NOLIE 123456` (sem diferenciar maiúsculas/espaços).
- Código de acesso: 128 bits base32 sem ambiguidade; guardado como HMAC; vários ativos por idoso (`access_hashes[]`); nunca aparece em logs (redigir `access`, `c`, `Authorization`).
- Telefones: `phoneFieldSchema` / `samePhone` / `phoneKey`.
- Comandos: pnpm scripts falham aqui; usar `node_modules/.bin/vitest` e `tsc --noEmit` direto.
- **Parte 1 = Tasks 0–10. Parte 2 = Tasks 11–13.** Task 14 (verificação final) e 15 (relatório do Eric) fecham cada parte que for entregue.

## Review Focus

1. Avaliador B com o próprio código acessando qualquer rota, link, áudio, `.ics`, canal ao vivo ou pulseira do avaliador A → 403/recusa. → Tasks 5, 6.
2. B escrevendo no WhatsApp com um número que A colocou como "outra pessoa" → nunca cai no Seu José de A. → Task 7.
3. O mesmo WhatsApp tentando outro cadastro ativo → recusa só depois da verificação, com caminho de volta ao cadastro existente. → Task 4.
4. A sessão morre (sair, expirar, limpeza) → a web limpa e volta a `/comecar?motivo=expirou`, sem mostrar dados de exemplo. → Task 8.
5. Modo "0" → tudo igual a hoje (web, pulseira, WhatsApp do Seu José fixo, testes). → todas.

---

### Task 0: Checklist curta para o Eric (antes do código)

**File:** `docs/setup/2026-11-29-onboarding-checklist-eric.md`.
- [ ] Uma página: o que é a feature em 3 linhas; o que ele precisa fazer já, por ordem de demora: (1) número próprio na Meta (registro, PIN, nome exibido, verificação do negócio, forma de pagamento, token permanente de System User, app em Live e inscrito na WABA, webhook `https://<api>/api/webhooks/whatsapp` com o verify token, campo `messages`); (2) templates com nome, categoria, idioma e texto exatos já usados pelo código (`queda_detectada` só corpo, `{{1}}` pessoa, `{{2}}` local, `{{3}}` hora; `agente_novidade` e `agente_pergunta` via `pnpm --filter api agent-templates --create`); (3) Twilio fora do trial, Geo Permissions Brasil, saldo, número (EUA é o caminho rápido; BR exige bundle), `TWILIO_ALLOW_UNSIGNED=0`; (4) Google OAuth: em modo Testing só e-mails listados conectam; (5) variáveis novas com exemplo; (6) o ambiente do palco separado (modo "0").
- [ ] Commit `docs: setup checklist for the evaluator onboarding`. O controlador entrega ao Robério para repassar ao Eric.

### Task 1: Telas no Paper (aprovação antes da web)

Controlador, com o Paper (página "Telas", visual atual: Onest, branco, roxo escuro, papel lilás claro, sem sidebar), em 1280 e 375:
- [ ] `/comecar` (três blocos; "outra pessoa" fechada/aberta; ajuste de tempo; aviso de mesmo número na outra pessoa); passo "Confirmar pelo WhatsApp" (código grande, botão que abre o WhatsApp, "aguardando sua mensagem…", confirmado, expirou, "já tenho cadastro com este número" após confirmar); modal do Seu José (remédios, médicos com "seu número, para teste", Editar, Continuar); "Pronto" (QR + link + "Abrir a pulseira neste celular" quando aberto no celular; "Fale com a Nolie no WhatsApp"; roteiro de 4 passos; Abrir o Painel; Google opcional com aviso); pulseira sem sessão; sessão expirada; vagas esgotadas; landing com "Entrar na plataforma".
- [ ] Screenshots ao Robério até aprovar; nomes dos artboards no ledger. **Tasks 8–10 só começam com aprovação.**

### Task 2: API — idoso de demonstração, configuração e partida

**Files:** `api/src/config.ts`; `api/src/db/types.ts`; `db/repository.ts`, `db/memory.ts`, `db/mongo/repository.ts`, `db/mongo/models.ts` (incluir `demo` no `personSchema`); `api/test/db/repository.contract.ts`; `api/src/server.ts` (checagens de partida); `api/test/config.test.ts`.
**Produces:**
- `Person.demo?: { access_hashes: string[]; owner_phone_key: string; created_at: Date; last_used_at: Date; active: boolean; deactivated_at?: Date }`
- `Repository`: `findDemoPersonByAccessHash(h)`, `listActiveDemoPersonIds()`, `findActiveDemoPersonByOwnerPhone(phone)`, `addDemoAccessHash(personId, h)`, `touchDemoPerson(personId, at)`, `deactivateDemoPerson(personId, at)` (também troca nome/telefone dos cuidadores por "Avaliador removido"/vazio), `listDemoPersonsIdleSince(before)`, `deletePersonData(personId)` (incidentes, pulseiras, vínculos, política).
- Índice único parcial em `demo.owner_phone_key` com `demo.active: true` (Mongo).
- [ ] Testes de contrato (memory e mongo) por método; teste de config e das recusas de partida.
- [ ] Commit `feat(api): demo persons with access codes and evaluator mode settings`.

### Task 3: API — semear um Seu José completo para qualquer id

**Files:** `api/src/db/seed.ts`; `api/src/voice/seed.ts`; `api/src/voice/store.ts` (`ElderRow.doctors_seeded`, `setDoctorsSeeded`, e `getElder` incluindo o campo); `api/test/db/seed.test.ts`; `api/test/voice/seed.test.ts`.
**Produces:**
- `seedDemoPersonFamily(repo, p: { personId; owner: { caregiverId; name; phone }; callee: { caregiverId; name; phone } | null; waitS: number; address: string; deviceId: string; now: Date }): Promise<void>` — Person "Seu José" (78), dono (`owner`, WhatsApp; ligação + `accepts_ai_calls` se `callee` null; `consented_at: now`, `consented_by: "whatsapp_verified"`), outra pessoa só ligação, ordem `[owner/whatsapp_message/waitS, (callee ?? owner)/phone_call/waitS]`, `samu_guidance_after_s: 120`, `triage_wait_s: 20`, pulseira (`token_hash` aleatório não usado no modo "1").
- `seedVoiceDemo(store, personId, opts: { address?: boolean; doctorPhone?: string })`: remédios como hoje; médicos uma vez (`doctors_seeded`): "Dra. Helena Costa" cardiologista e "Dr. Carlos Lima" clinico geral, telefone = `doctorPhone` (o do avaliador) ou, sem ele, nenhum médico.
- `seedVoiceHome(store, personId, { address, city })`.
- [ ] Testes: família/ordem/pulseira nos dois casos; remédios/médicos uma vez; Seu José fixo igual a hoje.
- [ ] Commit `feat(api): seed a complete Seu José for any demo person`.

### Task 4: API — cadastro com verificação invertida

**Files:** Create `api/src/onboarding/{codes.ts,limits.ts,routes.ts}`; Modify `api/src/app.ts` (`AppOptions.onboarding`, `trustProxy: true` no modo "1"), `api/src/agent/channels/whatsapp/router.ts` (antes de tudo: mensagem `NOLIE <6 dígitos>` → `onboarding.confirm(from, code)`), `api/src/server.ts`; `api/test/voice/boot.ts` (opções de onboarding e de seed fixo); Tests `api/test/onboarding/{codes,routes}.test.ts`.
**Produces (sem bearer; `/api/onboarding/*` só no modo "1", exceto `config`):**
- `GET /api/onboarding/config` → `{ required, slots_left, whatsapp_number }`.
- `POST /api/onboarding/start` `{ name 1–80, callee: {name, phone} | null, wait_s ∈ {30,60,120,180,300}, address 3–200, city 2–80 }` → `{ pending_id, code, wa_link, expires_in_s: 600 }`; 429 `too_many_signups` (IP ou global), 503 `slots_full`.
- Webhook: `NOLIE <code>` de um número → acha o pendente; se o número já é dono de cadastro ativo, marca o pendente como `phone_in_use` e responde no WhatsApp "Você já tem um cadastro. Volte à tela e toque em Entrar no meu cadastro."; senão cria tudo (Tasks 2–3, `doctorPhone` = número verificado, callee igual ao dono → tratado como null) e responde "Pronto! Pode voltar para a tela." Mensagem com código errado/expirado → "Esse código não vale mais. Gere um novo na tela.".
- `GET /api/onboarding/pending/:pending_id` → `{ status: "waiting" | "done" | "expired" | "phone_in_use" }`; com `done` (uma vez só, depois some) → `{ person_id, caregiver_id, device_id, access_code }`; com `phone_in_use` → `{ can_enter: true }`.
- `POST /api/onboarding/enter/:pending_id` (só se `phone_in_use` e verificado há < 10 min) → nova `access_code` adicionada ao idoso existente → mesma forma de `done`.
- `POST /api/onboarding/session` (Bearer access) → `{ person_id, caregiver_id, device_id }` + touch; 401.
- `POST /api/onboarding/leave` (Bearer access) → `deactivateDemoPerson` + `deletePersonData` + fecha canais ao vivo do idoso.
- [ ] Testes puros: código, HMAC, parse de `NOLIE 123456` (variações), limites por IP/global.
- [ ] Testes de rota/webhook com gateway falso: fluxo feliz; código errado/expirado; mesmo número com cadastro ativo → `phone_in_use` → `enter`; callee igual ao dono; 21º → `slots_full`; modo "0" → 404.
- [ ] Commit `feat(api): evaluator signup confirmed by a WhatsApp message to Nolie`.

### Task 5: API — bloqueio por padrão com o código de acesso

**Files:** Create `api/src/routes/access.ts` (hook global `preHandler` em `buildApp` no modo "1"); Modify `routes/clips.ts` (dono via `clip.device_id`; `ClipStore` com chave `device_id:clip_id`), `voice/routes.ts` (`.ics` e TTS; `check_token` com 128 bits), `routes/location.ts`, `alerts/incident` view (`clip.url` assinado); `web`-facing: nenhuma; Test `api/test/access.test.ts` (Mongo, `boot()` com 2 cadastros).
**Produces:**
- `resolveAccess(request): Promise<{ personId } | null>` (Bearer ou `?sig=` assinado para áudio/`.ics`, válidos 30 min).
- Regra: modo "1" → todo `/api/*` e `/ws/*` exige acesso, exceto a lista pública (`/api/onboarding/*`, `/health`, webhooks, `/api/voice/c/`, `/api/voice/v1/check/`, callback do Google); rotas com `:personId`, `/v1/elders/:id`, ou recursos por id (incidente, clipe, frase, evento, ação, consulta, `.ics`, tarefa, conversa) só respondem se o dono = idoso do acesso; corpo com `elder_id` checado no `preHandler`; rota desconhecida → 403. `DEMO_TOKEN` e `LOCATION_TOKEN` → 401 no modo "1". Desativação fecha os sockets do idoso.
- `signedUrl(path, personId, ttlS)` para `clip.url` e links de `.ics`.
- [ ] Teste de matriz por grupo de rota (A 2xx, B 403, sem acesso 401), áudio por `<audio src>` com `?sig=`, modo "0" igual.
- [ ] Commit `feat(api): evaluator mode denies everything but the evaluator's own Seu José`.

### Task 6: API — canais ao vivo e pulseira

**Files:** `api/src/ws/{dashboard,device,phone}.ts`; Test `api/test/ws-isolation.test.ts`.
**Produces:** no modo "1": `/ws/dashboard` e `/ws/phone` recebem o código na primeira mensagem `{type:"auth", access}` (nada antes disso; recusa e fecha com 4401); o dashboard entrega só mensagens do idoso (`incident_updated`, `voice_updated`, `device_status`/eventos/`clip_ready` pelo dono do `device_id`, `location` marcada) e descarta tipos desconhecidos; `/ws/device` exige `{type:"auth", access}` e só aceita a pulseira daquele idoso, presa ao `device_id` do auth.
- [ ] Testes: dois cadastros sem vazamento; troca de `device_id` recusada; sem auth → 4401; modo "0" com `ws.test.ts` etc. sem mudança.
- [ ] Commit `feat(api): live channels and the wristband speak only for the evaluator's Seu José`.

### Task 7: API — vários idosos, WhatsApp só para verificados

**Files:** `api/src/voice/index.ts`; `agent/channels/whatsapp/router.ts`; `agent/proactive/engine.ts`; `agent/clarify/engine.ts` (`personIds` vira `() => Promise<string[]>`); `agent/channels/whatsapp/gateway.ts`; `voice/whatsapp-notifier.ts`; `alerts/escalation/conductor.ts` (pulo de canal para não verificados); `voice/google-config.ts` (sem `GOOGLE_CALENDAR_ID` para demo); Tests nos arquivos existentes + `api/test/onboarding/serving.test.ts`.
**Produces:** `personIds()` = modo "1" ? ativos : `[DEMO_PERSON_ID]`; lab desligado no modo "1"; no modo "1" o remetente é resolvido só por `findActiveDemoPersonByOwnerPhone`; o dono não muda telefone por `PUT .../profile` nem `/family` (409 `owner_phone_locked`); membro com telefone de dono de outro cadastro → 409 `phone_in_use`; WhatsApp sai só para o dono verificado (gateway/notifier/escalada; outros membros ficam "Sem consentimento"); limite de envios por idoso/dia (WhatsApp 200, ligação 20).
- [ ] Testes: WhatsApp de B não cai em A mesmo com o número de B como "outra pessoa" de A; recados/alerta chegam ao dono; limites; modo "0" igual.
- [ ] Commit `feat(api): serve every demo Seu José and message only verified owners`.

### Task 8: Web — sessão, 401 e trava (após Task 1 aprovada)

**Files:** Create `web/src/lib/session.ts` (+ test), `web/src/features/onboarding/gate.ts` (+ test); Modify `web/src/lib/api.ts` (constantes no load, `TOKEN`, `wsUrl` sem código na URL, envio do `auth` nos sockets, 401/4401 → `clearSession` + `location.replace('/comecar?motivo=expirou')`), `features/pulseira/{device.ts,location.ts}`, `routes/pulseira.tsx`, `main.tsx`/`router.tsx` (boot: `config` → se `required` valida a sessão com `/session` antes de montar o router; `required=false` ignora sessão salva), `components/layout.tsx` (guarda fora do `AgenteProvider`), `features/alerta/data.ts`, `features/settings/profile-link.tsx` (sem fallback "Maria").
**Produces:** `Session = { personId; caregiverId; deviceId; accessCode }`; `readSession/saveSession/clearSession` (`nolie-session-v1`); `gateTarget(required, sessionValid, path)` com `?next=` preservado; listener de `storage` que recarrega outras abas; sem `API_URL` → `required=false` sem chamada.
- [ ] Testes puros; navegador nos dois modos (sessão inválida → `/comecar?motivo=expirou`; nenhum dado de exemplo aparece no modo "1").
- [ ] Commit `feat(web): the evaluator's session drives the platform`.

### Task 9: Web — `/comecar` e confirmação pelo WhatsApp (após Task 1)

**Files:** Create `web/src/routes/comecar.tsx`, `web/src/features/onboarding/{form.ts,form.test.ts,confirm-step.tsx}`; Modify `web/src/router.tsx`, `routes/landing.tsx`, `features/landing/{family.tsx,hero.tsx}`, `features/entrada/qr-modal.tsx`, `routes/entrada.tsx` (CTAs "Entrar na plataforma" → `/comecar` ou `/painel`).
**Produces:** `validateSignup(form)`, `toStartBody(form)` (puros). Fluxo: formulário → `POST /start` → passo de confirmação (código grande, botão `wa_link`, consulta `pending` a cada 2 s até 10 min) → `done` → `saveSession` → `location.replace('/pronto')`; `phone_in_use` → "Entrar no meu cadastro" (`/enter`); `expired` → "Gerar novo código". Endereço digitado (geolocalização é Parte 2).
- [ ] Testes puros; navegador 1280/375 seguindo o Paper; fluxo completo com um WhatsApp real.
- [ ] Commit `feat(web): evaluator signup confirmed through WhatsApp`.

### Task 10: Web — modal do Seu José, "Pronto", pulseira pareada, sair (após Task 1)

**Files:** Create `web/src/routes/pronto.tsx`, `web/src/features/onboarding/seu-jose-modal.tsx`; Modify `web/src/router.tsx` (`/pronto` permitido pela trava), `routes/pulseira.tsx` (com `?c=`: troca pela sessão via `/session`, remove o parâmetro com `history.replaceState`, recarrega, e só monta a pulseira depois; em navegador embutido não consome `?c=`), `routes/config.tsx` ("Sair e recomeçar" → `/leave`).
**Produces:** `/pronto` (lê a sessão do load fresco): modal do Seu José (remédios e médicos do idoso) → tela com QR para `${WEB_PUBLIC_URL || origin}/pulseira?c=<código>`, "Abrir a pulseira neste celular" em tela pequena, "Fale com a Nolie no WhatsApp" (`wa.me/<número>?text=Oi`), roteiro de 4 passos, "Abrir o Painel", Google opcional com aviso (retorno em `/config?tab=apps`).
- [ ] Navegador 1280/375; celular pareado conecta e recebe a queda; "Sair e recomeçar" volta a `/comecar`.
- [ ] Commit `feat(web): Seu José summary, the ready screen and phone pairing`.

### Task 11 (Parte 2): Expiração

`api/src/onboarding/expiry.ts` + `server.ts`: `expireIdleDemoPersons(repo, now, ttlDays)` a cada hora; desativa, apaga dados e fecha canais. Testes: 15 dias expira, 13 não; vaga e telefone liberados. Commit `feat(api): idle demo Seu José expire`.

### Task 12 (Parte 2): Limpeza geral

`POST /api/admin/demo/reset` (Bearer `DEMO_ADMIN_TOKEN`, rota só existe com a variável): desativa e apaga todos os idosos de demonstração. Só por curl (sem tela). Testes de autorização e efeito. Commit `feat(api): admin reset of every demo Seu José`.

### Task 13 (Parte 2): Endereço pela localização

`POST /api/onboarding/geocode` `{lat, lon}` (Nominatim, User-Agent `nolie-demo`, 1 req/s global, 5 s timeout) e o botão "Usar minha localização atual" em `/comecar` (do Paper). Testes da rota com fetch falso. Commit `feat: fill the address from the current location`.

### Task 14: Verificação de ponta a ponta (fecha cada parte)

- [ ] API modo "1", `TWILIO_CALLS=off`, banco próprio, `DEMO_MAX_ACTIVE=2`. Avaliador A no navegador do app, B no Claude in Chrome (armazenamentos separados). Pulseira em aba com `?dev=1` (enviar frase, simular queda); a parte com celular real é do Robério.
- [ ] Conferir: confirmação pelo WhatsApp com número real (Robério manda a mensagem); A não acessa nada de B (Painel, `/alerta/:id` por URL, áudio, canal ao vivo); escalada de cada queda nas linhas do alerta e no log da API só com os números do próprio cadastro; terceiro cadastro → vagas esgotadas; "Sair e recomeçar" libera; modo "0" igual a hoje.
- [ ] Docs curtos (`docs/07`, `docs/26`). Commit `docs: evaluator onboarding`.

### Task 15: Relatório completo para o Eric

**File:** `docs/setup/2026-11-29-onboarding-meta-twilio.md`.
- [ ] Autocontido para quem não conhece a feature: o que faz e por quê; tudo da checklist da Task 0 com o passo a passo; que a verificação é o avaliador mandando "NOLIE <código>" (sem template); variáveis novas e alteradas com exemplo; o ambiente do palco separado; roteiro de teste com resultado esperado; diagnóstico (template não aprovado, fora da janela de 24 h, número não registrado, webhook sem assinatura, Google em Testing, limites de envio).
- [ ] Revisão do Robério; commit `docs: Meta and Twilio setup for the evaluator onboarding`.
