# Onboarding do avaliador (um Seu José por avaliador) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cada avaliador faz um cadastro curto (com o WhatsApp verificado por código), ganha o próprio Seu José isolado dos outros, conecta o celular como pulseira e testa tudo de verdade.

**Architecture:** A API ganha "pessoas de demonstração" criadas pelo cadastro, cada uma com um código de acesso que vira a credencial de todas as rotas do idoso e dos canais ao vivo quando `ONBOARDING_REQUIRED=1`. O seed passa a criar um Seu José completo para qualquer id. A web lê a sessão do avaliador (ids + código) do navegador no carregamento, no lugar das constantes fixas, e ganha `/comecar`, o modal do Seu José, a tela "Pronto", `/entrar/:code` e o pareamento da pulseira por `?c=`.

**Tech Stack:** API Fastify 5 + Zod + MongoDB (vitest; Mongo suites com `MONGO_MEMORY=1`); web React 19 + Vite + Tailwind v4 (vitest sem jsdom: só lógica pura); shared Zod.

**Spec:** `docs/superpowers/specs/2026-11-29-avaliador-onboarding-design.md` (decisões 1–22).

## Global Constraints

- Worktree `/Users/roberiof/Dev/nolie-wt-onboarding`, branch `feat/onboarding-avaliador` (base `feat/cadastros`). Ler `AGENTS.md`. Código/commits em inglês; textos de tela em pt-BR. Nunca inferir gênero de nomes nos textos.
- Tudo novo fica atrás de `ONBOARDING_REQUIRED=1` (padrão desligado). Desligado = comportamento atual idêntico (Seu José fixo, `DEMO_TOKEN`, constantes da web). Toda suíte existente continua verde.
- Variáveis novas (api/src/config.ts): `ONBOARDING_REQUIRED` ("0"|"1", padrão "0"), `DEMO_ADMIN_TOKEN` (opcional), `WHATSAPP_ALLOW_FAMILY` ("0"|"1", padrão "0"), `WHATSAPP_TEMPLATE_AUTH` (padrão `"nolie_codigo"`), `WHATSAPP_TEMPLATE_AUTH_LANG` (padrão `"pt_BR"`), `ONBOARDING_DEV_CODE` ("0"|"1", padrão "0": devolve o código na resposta para teste sem template aprovado; recusado se `NODE_ENV=production`), `DEMO_MAX_ACTIVE` (padrão 20), `DEMO_TTL_DAYS` (padrão 7).
- Limites do código de verificação: 6 dígitos, válido 10 min, até 5 tentativas, até 3 envios por número por hora. Guardado só como hash.
- Código de acesso: ≥ 128 bits aleatórios em base32 sem ambiguidade; guardado só como hash (sha256) no idoso.
- Telefone: regra existente (`phoneFieldSchema` / `samePhone` / `phoneKey`).
- Comandos: pnpm scripts falham nesta worktree; usar `api/node_modules/.bin/vitest` e `tsc --noEmit` direto (api, web, shared).
- Cada tarefa termina com testes verdes e verificação real na sua área (API: `curl`/inject; web: navegador em 1280 e 375 px).

## Review Focus

1. Avaliador B tentando ler o Painel, um alerta (`/api/incidents/:id`), um áudio, uma frase (`/api/voice/v1/utterances/:id`) ou o canal ao vivo do avaliador A com o próprio código → 403 / nenhum evento. → Tasks 4, 5.
2. Pulseira conectando com `device_id` de outro avaliador ou trocando de `device_id` no meio da conexão → recusada. → Task 5.
3. O mesmo WhatsApp tentando o segundo cadastro → recusa clara com opção de reabrir o existente, nunca dois idosos. → Task 3.
4. A 21ª pessoa chegando → mensagem de vagas esgotadas; um idoso expirado libera vaga e telefone. → Tasks 3, 7.
5. Com `ONBOARDING_REQUIRED=0`, nada muda (testes existentes, web, pulseira, WhatsApp do Seu José fixo). → Tasks 4, 5, 6, 8 (teste de regressão em cada uma).

---

### Task 0: Telas no Paper (aprovação do Robério antes da web)

Feita pelo controlador com as ferramentas do Paper (não por subagente).
- [ ] Ler o guia do Paper; usar a página "Telas"; visual atual (Onest, branco, roxo escuro, papel lilás claro, sem sidebar), referência: Configurações e landing atuais.
- [ ] Desenhar, em computador (1280) e celular (375): `/comecar` (três blocos; "Outra pessoa recebe a ligação" fechada e aberta; ajuste de tempo aberto); passo do código de 6 dígitos (enviado, erro, reenviar); modal "O idoso integrado para você é o Seu José" (remédios, médicos, Editar, Continuar); tela "Pronto" (QR, link, Abrir o Painel, Conectar Google Agenda opcional); tela da pulseira sem sessão ("Termine o cadastro no computador para conectar"); aviso de vagas esgotadas.
- [ ] Screenshots para o Robério; ajustar até aprovar. Registrar o nome dos artboards aprovados no ledger. **Tasks 9–10 só começam após aprovação.**

### Task 1: API — idoso de demonstração e configuração

**Files:** `api/src/config.ts`; `api/src/db/types.ts` (Person); `api/src/db/repository.ts`, `db/memory.ts`, `db/mongo/repository.ts`, `db/mongo/models.ts`; `api/test/db/repository.contract.ts`; `api/test/config.test.ts` (ou o existente).

**Interfaces — Produces:**
- `Person.demo?: { access_hash: string; owner_phone: string; created_at: Date; last_used_at: Date; active: boolean; deactivated_at?: Date }`
- `Repository.findDemoPersonByAccessHash(hash: string): Promise<Person | undefined>` (só ativos)
- `Repository.listActiveDemoPersonIds(): Promise<string[]>`
- `Repository.findActiveDemoPersonByOwnerPhone(phone: string): Promise<Person | undefined>` (comparação por `phoneKey`)
- `Repository.touchDemoPerson(personId: string, at: Date): Promise<void>`
- `Repository.deactivateDemoPerson(personId: string, at: Date): Promise<void>`
- `Repository.listDemoPersonsIdleSince(before: Date): Promise<string[]>`
- As variáveis da seção Global Constraints em `Config`.

- [ ] Testes de contrato (memory e mongo) para cada método: inativo não é achado; `listActiveDemoPersonIds` não inclui o Seu José fixo; telefone achado com e sem o 9 extra.
- [ ] Teste de config: padrões; `ONBOARDING_DEV_CODE=1` com `NODE_ENV=production` falha no load.
- [ ] Implementar; suíte + tsc verdes. Commit `feat(api): demo persons with an access code and onboarding settings`.

### Task 2: API — semear um Seu José completo para qualquer id

**Files:** `api/src/db/seed.ts`; `api/src/voice/seed.ts`; `api/src/voice/store.ts` (`ElderRow.doctors_seeded`, `setDoctorsSeeded`); testes em `api/test/db/seed.test.ts`, `api/test/voice/seed.test.ts` (criar se faltar).

**Interfaces — Produces:**
- `seedDemoPersonFamily(repo: Repository, p: { personId: string; owner: { caregiverId: string; name: string; phone: string }; callee: { caregiverId: string; name: string; phone: string } | null; waitS: number; address: string; deviceId: string; deviceTokenHash: string; now: Date }): Promise<void>` — cria Person "Seu José" (idade 78), o dono (`role: "owner"`, WhatsApp, e ligação + `accepts_ai_calls` se `callee` for null), o "callee" só com ligação, a ordem `[{owner, whatsapp_message, waitS}, {callee ?? owner, phone_call, waitS}]`, `samu_guidance_after_s: 120`, `triage_wait_s: 20`, a pulseira; `consented_by: "verified_whatsapp"` no dono.
- `seedVoiceDemo(store, personId, opts)` passa a também inserir os médicos do seed uma vez (`doctors_seeded`): `Dra. Helena Costa` / `cardiologista` / `+5511900000001` e `Dr. Carlos Lima` / `clinico geral` / `+5511900000002`.
- `seedVoiceHome(store, personId, { address: string; city: string }): Promise<void>`.

- [ ] Testes: família/ordem/pulseira corretas nos dois casos de `callee`; remédios e médicos entram uma vez e não voltam depois de apagados; o seed do Seu José fixo continua igual.
- [ ] Implementar; commit `feat(api): seed a complete Seu José for any demo person`.

### Task 3: API — cadastro com código no WhatsApp

**Files:** Create `api/src/onboarding/codes.ts`, `api/src/onboarding/routes.ts`, `api/src/onboarding/geocode.ts`; Modify `api/src/app.ts`, `api/src/server.ts`; Test `api/test/onboarding/codes.test.ts`, `api/test/onboarding/routes.test.ts`.

**Interfaces — Consumes:** Task 1, Task 2, `WhatsAppClient.sendTemplate` (`alerts/escalation/providers/whatsapp-client.ts`).
**Produces (todas sem bearer; só existem com `ONBOARDING_REQUIRED=1`):**
- `GET /api/onboarding/config` → `{ required: boolean, slots_left: number }` (existe sempre; `required:false` quando desligado).
- `POST /api/onboarding/code` `{ phone }` → `{ ok: true, expires_in_s: 600, dev_code?: string }`; 409 `phone_in_use` (com `{ can_reopen: true }`), 429 `too_many_codes`, 503 `slots_full`, 502 `whatsapp_failed`.
- `POST /api/onboarding` `{ name 1–80, phone, code, callee?: { name, phone } | null, wait_s ∈ {30,60,120,180,300}, address 3–200, city 2–80 }` → `{ person_id, caregiver_id, device_id, device_token, access_code }`; 400 `code_invalid` (com `attempts_left`), 410 `code_expired`, 429 `too_many_attempts`, 409 `phone_in_use`, 503 `slots_full`. Idempotente: o mesmo telefone + código válido já consumido devolve o mesmo resultado em até 10 min.
- `POST /api/onboarding/reopen` `{ phone }` → manda ao WhatsApp do dono um link `${WEB_PUBLIC_URL}/entrar/<access_code novo>` (gira o código) → `{ ok: true }` (sempre 200, para não revelar quem existe).
- `POST /api/onboarding/geocode` `{ lat, lon }` → `{ address, city }` (Nominatim, User-Agent genérico `nolie-demo`, timeout 5 s; 502 `geocode_failed`).
- `POST /api/onboarding/session` (Bearer access_code) → `{ person_id, caregiver_id, device_id }` + `touchDemoPerson`; 401 se inválido/inativo.
- `POST /api/onboarding/leave` (Bearer access_code) → desativa o idoso.
- `POST /api/admin/demo/reset` (Bearer `DEMO_ADMIN_TOKEN`; rota só existe com a variável) → desativa todos os demo e apaga recados, tarefas, alertas, conversas deles.
- `sendVerificationCode(client, phone, code)` usa o template `WHATSAPP_TEMPLATE_AUTH` (`params: [code]`, botão de copiar código se o template tiver).

- [ ] Testes de `codes.ts` (puros): gera 6 dígitos; valida; expira em 10 min; 5 tentativas; 3 envios/h por número; guarda hash.
- [ ] Testes de rotas (inject, client WhatsApp falso): fluxo feliz cria tudo (Task 2) e devolve os 5 campos; cada erro listado; `phone_in_use` com outro cadastro ativo; o 21º → `slots_full`; com `ONBOARDING_REQUIRED=0` as rotas (menos `config`) dão 404; `dev_code` só com `ONBOARDING_DEV_CODE=1`.
- [ ] Implementar; verificação ao vivo com `ONBOARDING_DEV_CODE=1`; commit `feat(api): evaluator signup with a WhatsApp code`.

### Task 4: API — código de acesso como credencial das rotas do idoso

**Files:** Create `api/src/routes/access.ts`; Modify `routes/authorize.ts`, `routes/policy.ts`, `routes/dashboard.ts`, `routes/incidents.ts`, `routes/clips.ts`, `voice/person-routes.ts` (`guardPersonRoutes`), `voice/family-routes.ts`, `voice/conversation-routes.ts`, `agent/routes.ts`, `agent/consultations.ts`, `voice/routes.ts` (hook do prefixo); Test `api/test/access.test.ts` (Mongo suite com `boot()` + 2 cadastros).

**Interfaces — Produces:**
- `accessOf(request): Promise<{ personId: string } | "legacy" | null>` — com `ONBOARDING_REQUIRED=0`: comportamento atual (`DEMO_TOKEN`) → `"legacy"`/null; com 1: Bearer = access_code → idoso ativo (via hash) ou null; atualiza `last_used_at` no máximo 1×/min.
- `requirePerson(request, personId): Promise<boolean>` — usado pelas rotas com `:personId`.
- Resolução de dono para rotas sem `:personId`: incidente (`incident.person_id`), clipe (via incidente), `/api/voice/v1/utterances|events|actions|appointments/:id` (`elder_id` do registro), `/v1/elders/:id`, `/v1/ingest/*` e `/v1/dev/reset` (`elder_id` do corpo/consulta), `agent/preferences` e `consultations` (`caregiver_id` precisa ser membro do idoso). Públicos continuam públicos (`/c/`, `/v1/check/`, `/oauth/google/callback`, `/health`, webhooks).

- [ ] Teste de matriz: para cada grupo de rota acima, A com o próprio código → 2xx; B com o código de B na rota de A → 403; sem código → 401; com `ONBOARDING_REQUIRED=0` os testes de 401/200 existentes continuam passando.
- [ ] Implementar; suíte completa verde; commit `feat(api): the evaluator's access code guards every route of their Seu José`.

### Task 5: API — canais ao vivo isolados

**Files:** `api/src/ws/dashboard.ts`, `api/src/ws/device.ts`, `api/src/ws/phone.ts`, `routes/location.ts`; Test `api/test/ws-isolation.test.ts` (padrão de `ws.test.ts`).

**Interfaces — Produces:**
- `/ws/dashboard?access=<code>`: com a exigência, recusa sem código válido; entrega só mensagens do idoso: `incident_updated` (`incident.person_id`), `voice_updated` (`person_id`), `device_status` e eventos de pulseira (dono do `device_id`), `clip_ready` (dono do incidente), `location` (só se marcada com o idoso).
- `/ws/device?device_id=<id>&token=<t>`: com a exigência, confere `sha256(token) === device.token_hash` e o idoso ativo antes de aceitar; um socket fica preso ao `device_id` do handshake (mensagem com outro `device_id` é recusada com erro).
- `/ws/phone?access=<code>` e rotas de localização: com a exigência, a localização é marcada com o idoso do código.

- [ ] Testes: dois cadastros; incidente do A não chega ao dashboard do B; pulseira com token errado recusada; troca de `device_id` recusada; com a exigência desligada, `ws.test.ts` etc. passam sem mudança.
- [ ] Implementar; commit `feat(api): live channels only carry the evaluator's own Seu José`.

### Task 6: API — servir todos os idosos de demonstração e WhatsApp para os cadastrados

**Files:** `api/src/voice/index.ts` (providers `personIds`, lab), `api/src/server.ts` (seed fixo e condições de WhatsApp), `api/src/agent/channels/whatsapp/gateway.ts`, `api/src/voice/whatsapp-notifier.ts`; Tests nos arquivos de teste existentes de router/gateway/notifier + `api/test/onboarding/serving.test.ts`.

**Interfaces — Produces:**
- `personIds()` = `ONBOARDING_REQUIRED ? listActiveDemoPersonIds() : [DEMO_PERSON_ID]` (router, proativo, clarify; o lab segue o demo fixo).
- Com a exigência ligada o seed fixo não roda e o Seu José fixo não é servido.
- `isAllowedRecipient(phone): Promise<boolean>` = lista fixa OU (`WHATSAPP_ALLOW_FAMILY=1` e o telefone é de cuidador de um idoso ativo); gateway e notifier usam isso; com `WHATSAPP_ALLOW_FAMILY=1` listas vazias não desligam o agente nem os recados.
- Limite de envios por idoso: 100 (contador em memória por `personId`, zerado ao desativar).

- [ ] Testes: o WhatsApp de um avaliador cai no Seu José dele (dois cadastros); recados e alerta saem para o número cadastrado sem estar na lista fixa; número fora de tudo continua bloqueado; exigência desligada = como hoje.
- [ ] Implementar; commit `feat(api): serve every active demo Seu José and message their verified family`.

### Task 7: API — expiração

**Files:** Create `api/src/onboarding/expiry.ts`; Modify `api/src/server.ts`; Test `api/test/onboarding/expiry.test.ts`.
**Produces:** `expireIdleDemoPersons(repo, now, ttlDays): Promise<string[]>` rodando a cada hora (com relógio injetável) e desativando quem está parado há mais de `DEMO_TTL_DAYS`.
- [ ] Testes: parado há 8 dias expira; 6 dias não; expirado libera vaga e telefone (novo cadastro com o mesmo número funciona).
- [ ] Implementar; commit `feat(api): idle demo Seu José expire after a week`.

### Task 8: Web — sessão no lugar das constantes

**Files:** Create `web/src/lib/session.ts` + `session.test.ts`; Modify `web/src/lib/api.ts` (constantes, `TOKEN`, `wsUrl`/`connectLive`/`connectDashboard` com `?access=`), `web/src/features/pulseira/device.ts` + `routes/pulseira.tsx` (`device_id` e `token` na URL do WS), `features/alerta/data.ts` (literais).

**Interfaces — Produces:**
- `type Session = { personId: string; caregiverId: string; deviceId: string; deviceToken?: string; accessCode: string }`
- `readSession(storage: Pick<Storage,"getItem">): Session | null`, `saveSession(storage, s)`, `clearSession(storage)` (chave `nolie-session-v1`; try/catch).
- `PERSON_ID`, `CAREGIVER_ID`, `DEVICE_ID` continuam exportados, mas calculados **no carregamento do módulo**: sessão salva → valores da sessão; senão → os atuais. `TOKEN` = `session.accessCode ?? VITE_API_TOKEN`. Depois de criar/restaurar/limpar a sessão a web faz navegação completa (`location.assign`), para todos os módulos lerem os valores novos.
- `pairPhone(code: string): Promise<Session>` (chama `POST /api/onboarding/session`).

- [ ] Testes puros de `session.ts` (ler/salvar/limpar, storage que lança erro, sessão inválida ignorada) e da montagem de URLs com `access`/`token`.
- [ ] Implementar; navegador: sem sessão a web funciona como hoje (exigência desligada); commit `feat(web): the evaluator's session replaces the fixed demo ids`.

### Task 9: Web — trava e entradas (após Task 0 aprovada)

**Files:** `web/src/router.tsx`, `web/src/components/layout.tsx` (guarda), `web/src/routes/landing.tsx`, `features/landing/family.tsx`, `routes/entrada.tsx`, `routes/pulseira.tsx`; Create `web/src/features/onboarding/gate.ts` + teste.
**Produces:** `useOnboardingConfig()` (lê `/api/onboarding/config`, cache); `gateTarget(required: boolean, hasSession: boolean, path: string): string | null` (puro; testado): rotas da plataforma sem sessão → `/comecar`; `/comecar` com sessão → `/painel`. CTAs da landing para `/comecar` ou `/painel`. Pulseira sem sessão e sem `?c=` → tela "Termine o cadastro no computador para conectar" (do Paper); com `?c=` → `pairPhone` e recarrega.
- [ ] Testes de `gateTarget`; navegador nos dois modos (exigência ligada/desligada).
- [ ] Commit `feat(web): the platform asks for the evaluator signup first`.

### Task 10: Web — `/comecar`, código, modal, "Pronto", `/entrar/:code`, sair (após Task 0 aprovada)

**Files:** Create `web/src/routes/comecar.tsx`, `web/src/features/onboarding/{form.ts,form.test.ts,code-step.tsx,seu-jose-modal.tsx,ready.tsx}`, `web/src/routes/entrar.tsx`; Modify `web/src/router.tsx`, `web/src/routes/config.tsx` ("Sair e recomeçar" e, com `?admin=1`, o reset geral pedindo o token).
**Produces:** `validateSignup(form): Record<string,string>` e `toSignupBody(form)` (puros). Fluxo: formulário (Paper) → `POST /code` → passo do código (reenviar após 60 s; mensagens por erro) → `POST /api/onboarding` → `saveSession` → modal do Seu José (lê remédios e médicos) → "Pronto" (QR via biblioteca já usada em `features/entrada/qr-modal.tsx`, link `${origin}/pulseira?c=<access_code>`, Abrir o Painel, Google opcional) → navegação completa. `/entrar/:code` → `pairPhone` → `/painel`. "Usar minha localização" → `navigator.geolocation` → `POST /geocode` → preenche endereço/cidade editáveis. `phone_in_use` → oferece "Receber link de acesso no WhatsApp" (`/reopen`). Mesmo número para a "outra pessoa" → aviso e sugestão de "Você recebe a mensagem e a ligação".
- [ ] Testes puros de validação/corpo; navegador 1280/375 seguindo o Paper aprovado; fluxo completo com `ONBOARDING_DEV_CODE=1`.
- [ ] Commit `feat(web): evaluator signup, Seu José summary and the ready screen`.

### Task 11: Verificação de ponta a ponta com dois avaliadores

- [ ] API com `ONBOARDING_REQUIRED=1`, `ONBOARDING_DEV_CODE=1`, `TWILIO_CALLS=off`, banco próprio. Avaliador A no navegador do app; avaliador B no Chrome (perfil/aba anônima). Cada um: cadastro → modal → Pronto → pulseira no celular/aba (`?c=`) → frase de remédio → queda simulada.
- [ ] Conferir: A não vê nada de B (Painel, alerta por URL direta, canal ao vivo); cada queda escala só para os números do próprio cadastro; "Sair e recomeçar" libera; o 21º vê vagas esgotadas (com `DEMO_MAX_ACTIVE=2` no teste); com a exigência desligada a plataforma segue como hoje.
- [ ] Docs: `docs/07-family-and-contacts.md` e `docs/26-features-and-frontend.md` (seção curta do onboarding). Commit `docs: evaluator onboarding`.

### Task 12: Relatório de configuração para o Eric

**Files:** Create `docs/setup/2026-11-29-onboarding-meta-twilio.md`.
- [ ] Autocontido para quem não conhece a feature: o que ela faz e por quê; Meta: número próprio, verificação do negócio, templates com nome, categoria, idioma, texto e variáveis exatos (`nolie_codigo` autenticação com `{{1}}` e botão de copiar; o alerta de queda com os três botões e o link; mensagens do agente fora da janela), webhook (URL, verify token, campos `messages`), números e limites; Twilio: sair do trial, número, `TWILIO_CALLS`, webhooks que a API expõe; todas as variáveis novas e alteradas com exemplo e onde ficam; roteiro de teste passo a passo com o resultado esperado; diagnóstico das falhas mais prováveis (template não aprovado, fora da janela de 24 h, número não verificado, assinatura do webhook, `ONBOARDING_DEV_CODE` ligado por engano).
- [ ] Revisão do texto pelo Robério; commit `docs: Meta and Twilio setup for the evaluator onboarding`.
