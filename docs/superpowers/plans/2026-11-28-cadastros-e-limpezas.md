# Cadastros (Remédios, Médicos, Família), responsividade e limpezas — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A família cadastra remédios (com "para que serve"), médicos e as pessoas da família com seus canais e a ordem dos avisos pela tela de Configurações; as telas da família funcionam em 375 px; somem as sobras (ligação pelo WhatsApp, categorias Sono/Pedido, textos errados).

**Architecture:** Cada cadastro ganha rotas em `/api/persons/:personId/...` (mesmo guarda, erro Zod e `changed()` das rotas de pessoa) e uma aba nova em `/config`. O match de fala passa a reconhecer o remédio pela finalidade, além do nome e do apelido. A família usa o repositório de incidentes (caregiver + membership + policy), que já alimenta a escalada.

**Tech Stack:** API Fastify 5 + Zod + MongoDB (vitest; suítes Mongo com `MONGO_MEMORY=1`). Web React 19 + Vite + Tailwind v4 + React Query (vitest sem jsdom: só lógica pura em `.test.ts`).

**Spec:** sem documento de spec. Fonte: decisões do Robério em 2026-11-28 (itens P3, P4, P7, P8, P9 da lista priorizada): remédios com "para que serve" e match exato; família 100% (adicionar/remover, Receber WhatsApp, Receber ligação, ordem dos avisos); telas responsivas; tela de médicos; limpezas (tirar `whatsapp_call`, Sono/Pedido, texto "ligação com IA", FAQ da escuta). Fora: interações novas de WhatsApp, alerta de rotina, acesso/login. Rulings sem spec são provisórios e vão no PR.

## Global Constraints

- Branch `feat/cadastros`, worktree `/Users/roberiof/Dev/nolie-wt-cadastros`, base `origin/main` (5d1270b). PR para `main` no fim.
- Ler `AGENTS.md` antes de começar; seguir as regras dele (texto de UI em pt-BR, código e commits em inglês).
- Rotas novas ficam em `/api/persons/:personId/...`, com o bearer hook, o erro Zod → 400 `invalid_request`, `known(personId)` → 404 `person_not_found` e `changed(deps, personId)` depois de toda escrita.
- Telefone: mesma regra do perfil (`ProfilePatch.phone` em `api/src/voice/person-routes.ts`): guardado em E.164; 10–11 dígitos sem "+" ganham 55. Na web, reusar `phoneDigits`, `formatPhone`, `isSendablePhone` de `web/src/features/settings/phone.ts`.
- Formulários seguem `home-form.tsx`: classe `input`, `Field`, `note {tone:"ok"|"bad"}`, botões Salvar (`rounded-full bg-ink`) e Descartar, mensagens "Confira os campos: o servidor não aceitou." (400) e "Não consegui salvar agora." (resto). Extrair `input` e `Field` para `web/src/features/settings/ui.tsx` na primeira tarefa web e reusar.
- Toda aba nova precisa funcionar em 375 px sem rolagem horizontal da página.
- Nada de mock novo: tudo lê e grava na API.
- Testes: `cd api && MONGO_MEMORY=1 pnpm test`, `cd api && pnpm typecheck`, `cd web && pnpm test`, `cd web && pnpm typecheck`. Todos verdes no fim de cada tarefa.
- Eric e Mateus não precisam aprovar; o PR traz um aviso das mudanças em `api/src/voice`, `api/src/db` e `shared`.

## Review Focus

1. Remover a dona (role `owner`) ou o último cuidador com WhatsApp: a API recusa com código claro, a tela explica. → testes na Task 6.
2. Desligar "Receber ligação" de alguém que está na ordem dos avisos com `phone_call`: o passo sai da policy na mesma gravação, para a escalada não falhar com "Sem consentimento". → teste na Task 6.
3. Dois remédios com a mesma finalidade ("pressão"): a fala fica ambígua e vai para conferência, nunca escolhe um ao acaso. → teste na Task 2.
4. Remédio apagado que ainda aparece num recado antigo: o recado mostra o nome guardado nele, sem quebrar. → teste na Task 1.
5. Banco já existente com `whatsapp_call` na membership do Pedro: depois do seed, o canal some e a tela da família não mostra canal desconhecido. → teste na Task 9.

---

### Task 1: API — remédios com "para que serve" e CRUD por pessoa

**Files:**
- Modify: `api/src/voice/store.ts` (`MedRow` ~59, `medsOf`/`insertMed` ~201, `seedDemo` ~450)
- Modify: `api/src/voice/seed.ts:9-13`
- Modify: `api/src/voice/person-routes.ts` (rotas novas, perto das de perfil)
- Test: `api/test/voice/wiring.test.ts` (novo `describe("medications")`, usa `boot()`)

**Interfaces:**
- Produces:
  - `MedRow` ganha `purpose: string | null` ("para que serve"; texto livre, termos separados por vírgula: "pressão alta, hipertensão").
  - `Store.updateMed(elderId: string, id: string, patch: Partial<Pick<MedRow,"name"|"dose"|"purpose"|"alias"|"stock_status">>): Promise<MedRow | null>`
  - `Store.deleteMed(elderId: string, id: string): Promise<boolean>`
  - `GET /api/persons/:personId/medications` → `{ items: MedView[] }`, `MedView = { id, name, dose: string|null, purpose: string|null, alias: string, stock_status }`
  - `POST /api/persons/:personId/medications` body `{ name: 1–60, dose?: ≤30, purpose?: ≤80, alias?: ≤40 }` → `{ ok: true, item: MedView }`. Sem `alias`, ele vira `o da ${primeiro termo de purpose}` quando há purpose, senão `name`.
  - `PUT /api/persons/:personId/medications/:medId` mesmo body, todos opcionais, `.strict()` → `{ ok: true, item }` ou 404 `medication_not_found`.
  - `DELETE /api/persons/:personId/medications/:medId` → `{ ok: true }` ou 404 `medication_not_found`.
  - Nome repetido (normalizado com `norm`) na mesma pessoa → 409 `medication_exists`.

- [ ] **Step 1: Write the failing tests** em `wiring.test.ts`: `"lists the seeded medicines with their purpose"` (Losartana tem `purpose: "pressão"`, Metformina `"diabetes"`); `"creates, edits and deletes a medicine"` (POST `{name:"Sinvastatina", dose:"20 mg", purpose:"colesterol"}` → `alias: "o de colesterol"`; PUT `{dose:"40 mg"}` → dose 40 mg; DELETE → some do GET); `"refuses a repeated name"` (POST `losartana` → 409 `medication_exists`); `"unknown medicine is 404"`; `"an old message keeps its medicine after it is deleted"` (recado com `medication_name` Losartana, apaga o remédio, `GET` do recado ainda mostra Losartana).
- [ ] **Step 2: Run** `cd api && MONGO_MEMORY=1 pnpm vitest run test/voice/wiring.test.ts` → FAIL (rotas 404).
- [ ] **Step 3: Implement** o campo, os dois métodos do store (`updateOne`/`deleteOne` por `{id, elder_id}`), as quatro rotas e o `purpose` nos dois seeds (`"pressão"`, `"diabetes"`). Seed de banco existente: se o remédio do seed existe sem `purpose`, preencher (mesma semântica fill-missing do seed). Alias padrão: `"o de " + primeiro termo` (`aliasMatches` ignora "de").
- [ ] **Step 4: Run** o mesmo comando → PASS; depois `MONGO_MEMORY=1 pnpm test` e `pnpm typecheck` → verdes.
- [ ] **Step 5: Commit** `feat(api): medicines get a purpose and can be edited per person`

### Task 2: API — a fala acha o remédio pela finalidade

**Files:**
- Modify: `api/src/voice/text.ts:30-40`
- Modify: `api/src/voice/ingest.ts:25-46, 89-122`
- Modify: `api/src/voice/extract/rules.ts:4-10,45-51`, `api/src/voice/extract/llm.ts:30`
- Modify: `api/src/agent/tools.ts:135-144`, `api/src/agent/clarify/choice.ts:20`
- Test: `api/test/voice/text.test.ts` (criar se não existir), `api/test/voice/flow.test.ts`, `api/test/agent/tools.test.ts`

**Interfaces:**
- Consumes: `MedRow.purpose` (Task 1).
- Produces:
  - `purposeTerms(purpose: string | null): string[]` — termos separados por vírgula, mais sinônimos fixos de `PURPOSE_SYNONYMS`.
  - `PURPOSE_SYNONYMS: Record<string, string[]>` com exatamente: `pressao: ["pressao alta","hipertensao"]`, `diabetes: ["acucar","glicose","diabete"]`, `colesterol: ["gordura no sangue"]`, `dor: ["dores"]`, `dormir: ["sono","insonia"]`, `tireoide: ["tiroide"]`. Chaves e valores já normalizados (`norm`).
  - `medMatches(med: Pick<MedRow,"alias"|"purpose">, hayNorm: string): boolean` = `aliasMatches(med.alias, hay)` ou algum termo de `purposeTerms` casa por `aliasMatches`.
  - `MedRef` ganha `purpose?: string | null`.

- [ ] **Step 1: Write the failing tests**
  - `text.test.ts`: `medMatches({alias:"o de pressão", purpose:"pressão"}, norm("acabou o remédio de pressão alta"))` → true; `...norm("acabou o da hipertensão")` → true; `{alias:"o de colesterol", purpose:"colesterol"}` com `"acabou o da pressão"` → false.
  - `flow.test.ts`: `"o remedio da pressao acabou preenche a Losartana"` → evento `medication_out` com `details.medication_id === "md_pressao_…"`, `medication_name "Losartana"`, `medication_dose "50 mg"`, não retido; `"dois remedios para pressao ficam para conferencia"` (cadastra um segundo com purpose "pressão"; a mesma fala fica retida, `ambiguous`); `"remedio de hipertensao acha a Losartana"`.
  - `tools.test.ts`: a saída da ferramenta `medications` traz `para: pressão` na linha da Losartana.
- [ ] **Step 2: Run** `cd api && MONGO_MEMORY=1 pnpm vitest run test/voice/text.test.ts test/voice/flow.test.ts test/agent/tools.test.ts` → FAIL.
- [ ] **Step 3: Implement**
  - `describedMed` usa `medMatches`. **Ruling (muda o desenho atual):** com exatamente um remédio casando por apelido ou finalidade, preencher `medication_id`, `alias`, `medication_name`, `medication_dose` (como o nome falado faz) e manter `medication_spoken` com as palavras dele. O cadastro é da família, então o casamento é confiável; a dúvida continua indo para conferência. Atualizar o comentário das duas funções.
  - `rules.ts`: `mentionsMed` usa `medMatches`. `llm.ts`: linha do prompt `"${alias} -> ${name}${purpose ? ` (para ${purpose})` : ""}"`. `ingest.ts:91` passa `purpose`.
  - `tools.ts`: linha `- alias → nome dose (para: purpose; estoque: …)` quando há purpose.
  - `choice.ts`: além do nome, aceita a resposta que casa com `medMatches` de uma opção única (opções passam a carregar `purpose`).
- [ ] **Step 4: Run** o mesmo comando → PASS; `MONGO_MEMORY=1 pnpm test`, `pnpm typecheck` → verdes. Teste antigo que exigia "alias nunca preenche o remédio" muda de expectativa: ajustar e citar no commit.
- [ ] **Step 5: Commit** `feat(api): a spoken purpose finds the registered medicine`

### Task 3: Web — aba Remédios

**Files:**
- Create: `web/src/features/settings/ui.tsx` (extrai `input`, `Field`, `Note`, `SaveBar` de `home-form.tsx`)
- Modify: `web/src/features/settings/home-form.tsx`, `profile-form.tsx` (passam a importar de `ui.tsx`)
- Create: `web/src/features/settings/meds.ts`, `meds.test.ts`, `meds-form.tsx`
- Modify: `web/src/routes/config.tsx:9-14, 51, 70-94`

**Interfaces:**
- Consumes: rotas da Task 1.
- Produces:
  - `type Tab = "perfil" | "familia" | "remedios" | "medicos" | "casa" | "apps"` (ordem das abas nessa sequência). Rótulos: Perfil, Família, Remédios, Médicos, Casa, Apps.
  - `medsKey = ["voice","medications"] as const`
  - `validateMed(form: {name:string; dose:string; purpose:string}): string | null` → mensagem de erro em pt-BR ou null.
  - `toMedBody(form) : {name; dose?; purpose?}` (tira espaços; campos vazios não vão).

- [ ] **Step 1: Write the failing test** `meds.test.ts`: `validateMed({name:"",dose:"",purpose:""})` → `"Digite o nome do remédio."`; nome com 61 letras → `"Nome muito longo."`; ok → null; `toMedBody({name:" Losartana ",dose:"",purpose:"pressão"})` → `{name:"Losartana", purpose:"pressão"}`.
- [ ] **Step 2: Run** `cd web && pnpm vitest run src/features/settings/meds.test.ts` → FAIL.
- [ ] **Step 3: Implement**
  - `ui.tsx` e troca dos imports (sem mudança visual).
  - `meds-form.tsx`: lista de remédios (nome em negrito, dose, "Para: pressão" em `text-ink-muted`), cada linha com Editar e Remover. Editar abre a mesma linha como formulário (Nome, Dose, Para que serve com hint "Ex.: pressão, diabetes. Ajuda a Nolie a entender quando ele fala “o remédio da pressão”."). Remover pede confirmação inline ("Remover Losartana? Os recados antigos continuam.") antes do DELETE. Botão "Adicionar remédio" no fim abre o formulário vazio. 409 → "Esse remédio já está cadastrado.". Estado vazio: "Nenhum remédio cadastrado ainda.". Depois de gravar: `invalidateQueries(medsKey)`.
  - `config.tsx`: abas novas; título da aba "Remédios", subtítulo "O que ele toma e para que serve. A Nolie usa isso para saber qual remédio ele quis dizer.". Lista de abas no celular: `flex gap-1 overflow-x-auto md:flex-col` com `shrink-0` em cada botão (6 abas não cabem em 375 px).
- [ ] **Step 4: Run** `pnpm test`, `pnpm typecheck` → verdes. Verificar no navegador (preview "wt" apontando para esta worktree ou `pnpm -C web dev`): adicionar, editar, remover em 1280 px e 375 px; `document.documentElement.scrollWidth <= innerWidth`.
- [ ] **Step 5: Commit** `feat(web): Remédios tab to register medicines and what they are for`

### Task 4: API — médicos por pessoa

**Files:**
- Modify: `api/src/voice/store.ts:195-196` (novo `updateDoctor`)
- Modify: `api/src/voice/person-routes.ts`
- Test: `api/test/voice/wiring.test.ts`

**Interfaces:**
- Produces:
  - `Store.updateDoctor(elderId: string, doctorId: string, patch: Partial<Pick<Doctor,"name"|"specialty"|"phone">>): Promise<Doctor | null>` (`$set` com `doctors.$`).
  - `GET /api/persons/:personId/doctors` → `{ items: Doctor[] }`
  - `POST` body `{ name: 1–80, specialty?: ≤40, phone }` (phone na regra global) → `{ ok: true, item }`
  - `PUT /api/persons/:personId/doctors/:doctorId` (campos opcionais, `.strict()`) → `{ ok: true, item }` ou 404 `doctor_not_found`
  - `DELETE /api/persons/:personId/doctors/:doctorId` → `{ ok: true }` ou 404 `doctor_not_found`

- [ ] **Step 1: Write the failing tests** `"doctors: create, edit, delete"` (POST `{name:"Dra. Helena", specialty:"Cardiologia", phone:"81999990009"}` → phone `"+5581999990009"`; PUT specialty; DELETE); `"a registered doctor makes message_doctor available"` (depois do POST, uma fala "preciso marcar o cardiologista" gera passo `message_doctor` com `doctor_id`); `"invalid phone is 400"`.
- [ ] **Step 2: Run** `cd api && MONGO_MEMORY=1 pnpm vitest run test/voice/wiring.test.ts` → FAIL.
- [ ] **Step 3: Implement** o método e as rotas, reusando a normalização de telefone do `ProfilePatch` (extrair para `const PhoneField` no mesmo arquivo e usar nos dois).
- [ ] **Step 4: Run** → PASS; suíte e typecheck verdes.
- [ ] **Step 5: Commit** `feat(api): doctors can be listed, added, edited and removed per person`

### Task 5: Web — aba Médicos

**Files:**
- Create: `web/src/features/settings/doctors.ts`, `doctors.test.ts`, `doctors-form.tsx`
- Modify: `web/src/routes/config.tsx`

**Interfaces:**
- Consumes: rotas da Task 4, `ui.tsx` e `Tab` da Task 3.
- Produces: `doctorsKey = ["voice","doctors"] as const`; `validateDoctor(form:{name;specialty;phone}): string | null`; `toDoctorBody(form)`.

- [ ] **Step 1: Write the failing test** `doctors.test.ts`: nome vazio → `"Digite o nome do médico."`; telefone `"123"` → `"Telefone inválido. Use DDD e número."`; ok → null; `toDoctorBody` manda `phone: "+5581999990009"` para `"(81) 99999-0009"`.
- [ ] **Step 2: Run** `cd web && pnpm vitest run src/features/settings/doctors.test.ts` → FAIL.
- [ ] **Step 3: Implement** no mesmo padrão da aba Remédios (lista, editar inline, remover com confirmação, adicionar). Campos: Nome, Especialidade (opcional), Telefone (`formatPhone` ao digitar). Subtítulo: "Com um médico cadastrado, a Nolie pode pedir horário por mensagem quando ele precisar marcar consulta.". Vazio: "Nenhum médico cadastrado ainda.".
- [ ] **Step 4: Run** testes e typecheck; conferir no navegador em 1280 e 375 px.
- [ ] **Step 5: Commit** `feat(web): Médicos tab`

### Task 6: API — família: pessoas, canais e remoção

**Files:**
- Modify: `api/src/db/repository.ts:47-64`, `api/src/db/memory.ts`, `api/src/db/mongo/repository.ts`
- Test: `api/test/db/repository.contract.ts`
- Create: `api/src/routes/family.ts`
- Modify: `api/src/app.ts:141` (registrar ao lado de `registerPolicyRoutes`)
- Modify: `shared/src/dashboard.ts` (schemas novos)
- Test: `api/test/family.test.ts` (padrão de `test/policy.test.ts`: `InMemoryRepository` + `seedDemoData` + `buildApp` + `app.inject`, sem Mongo)

**Interfaces:**
- Produces:
  - `Repository.deleteMembership(personId: string, caregiverId: string): Promise<boolean>` (o caregiver fica; só o vínculo some).
  - `familyMemberSchema` em `shared/src/dashboard.ts`: `{ caregiver_id, name, phone, label, role: "owner"|"caregiver"|"viewer", receive_whatsapp: boolean, receive_call: boolean }`.
  - `familyInputSchema`: `{ name: 1–80, phone (regra global), label: ≤30, receive_whatsapp: boolean, receive_call: boolean }`; no PUT tudo opcional, `.strict()`.
  - `GET /api/persons/:personId/family` → `{ members: FamilyMember[] }` (ordem: owner primeiro, depois ordem de cadastro).
  - `POST /api/persons/:personId/family` → `{ ok: true, member }`. Cria `caregiver_id = "cg_" + 8 hex aleatórios`, membership `role:"caregiver", kind:"family"`.
  - `PUT /api/persons/:personId/family/:caregiverId` → `{ ok: true, member }` ou 404 `caregiver_not_found`.
  - `DELETE /api/persons/:personId/family/:caregiverId` → `{ ok: true }`; 404 `caregiver_not_found`; 409 `cannot_remove_owner`.
  - Mapeamento canais: `receive_whatsapp` ⇔ `"whatsapp_message"` em `channels`; `receive_call` ⇔ `"phone_call"` em `channels` **e** `accepts_ai_calls = true`. `consented_at = now` quando um canal liga.
  - Regras: ao desligar um canal ou remover alguém, os passos da policy que dependem dele saem na mesma operação (`upsertPolicy`); se a policy ficar sem passos, ela fica vazia (a escalada já cai na orientação do SAMU) e a resposta traz `warning: "no_steps"`. Recusar 409 `last_whatsapp` quando a operação deixaria a pessoa sem nenhum membro com `receive_whatsapp`.
  - Depois de escrever: o mesmo `changed`/broadcast que o `PUT` de perfil usa, para Painel e Agente atualizarem.

- [ ] **Step 1: Write the failing tests**
  - contrato: `"deleteMembership removes only the link"` (rodando em memory e mongo).
  - `family.test.ts`: `"lists Maria, Pedro and Ana with their toggles"` (Maria owner, `receive_whatsapp: true, receive_call: false`; Pedro `receive_call: true`); `"adds a caregiver"`; `"turning off Pedro's calls drops his step from the policy"` (PUT `{receive_call:false}` → `GET escalation-policy` só tem o passo da Maria); `"cannot remove the owner"` → 409 `cannot_remove_owner`; `"cannot leave nobody on WhatsApp"` (desligar WhatsApp da Maria e da Ana → a segunda dá 409 `last_whatsapp`); `"removing Ana keeps her old tasks readable"` (DELETE Ana → 200; `GET /members` não traz Ana); `"bad phone is 400"`.
- [ ] **Step 2: Run** `cd api && pnpm vitest run test/family.test.ts test/db/memory.test.ts` e `MONGO_MEMORY=1 pnpm vitest run test/db/mongo.test.ts` → FAIL.
- [ ] **Step 3: Implement** o método nas três camadas, os schemas no shared, `family.ts` com o mesmo `bearerAuthorizer(demoToken)` de `policy.ts`, registro no `app.ts`. Conferir que `directory.caregivers()` ignora vínculos apagados (ele lista por membership, então já ignora; o teste prova).
- [ ] **Step 4: Run** → PASS; `MONGO_MEMORY=1 pnpm test`, `pnpm typecheck` (api e shared) → verdes.
- [ ] **Step 5: Commit** `feat(api): family members can be added, removed and choose WhatsApp or calls`

### Task 7: Web — aba Família (pessoas e ordem dos avisos)

**Files:**
- Create: `web/src/features/settings/family.ts`, `family.test.ts`, `family-form.tsx`, `escalation-order.tsx`
- Modify: `web/src/routes/config.tsx`

**Interfaces:**
- Consumes: rotas da Task 6; `GET/PUT /api/persons/:personId/escalation-policy` existentes (`policyUpdateSchema`: `steps` 1–6 de `{caregiver_id, channel, wait_s 10–900}`, `samu_guidance_after_s` 0–900).
- Produces:
  - `familyKey = ["voice","family"] as const`, `policyKey = ["voice","policy"] as const`.
  - `moveStep(steps: Step[], index: number, dir: -1 | 1): Step[]`
  - `allowedChannels(m: FamilyMember): ("whatsapp_message"|"phone_call")[]`
  - `validatePolicy(steps: Step[]): string | null` (vazio → `"Escolha pelo menos uma pessoa para ser avisada."`; canal não permitido → `"Maria não recebe ligação. Ligue o interruptor dela ou troque o canal."`).
  - `CHANNEL_LABEL = { whatsapp_message: "WhatsApp", phone_call: "Ligação" }`.

- [ ] **Step 1: Write the failing test** `family.test.ts`: `moveStep` sobe e desce sem sair dos limites; `allowedChannels` de Pedro → `["phone_call"]`; `validatePolicy([])` e o caso de canal não permitido com os textos exatos acima.
- [ ] **Step 2: Run** `cd web && pnpm vitest run src/features/settings/family.test.ts` → FAIL.
- [ ] **Step 3: Implement**
  - Seção **Pessoas**: um cartão por pessoa (nome, rótulo, telefone formatado), interruptores **Receber WhatsApp** e **Receber ligação** (gravam na hora com PUT; erro volta o interruptor e mostra a nota), Editar (nome, rótulo, telefone) e Remover (confirmação inline "Remover Ana? Ela deixa de receber avisos."). A dona mostra "Responsável" e não tem Remover. "Adicionar pessoa" abre o formulário (nome, rótulo "Ex.: filho, vizinha", telefone, os dois interruptores). Erros: 409 `cannot_remove_owner` → "A responsável não pode ser removida."; 409 `last_whatsapp` → "Alguém precisa receber o WhatsApp dos avisos."; `warning:"no_steps"` → nota "Ninguém está na ordem dos avisos. Monte a ordem abaixo.".
  - Seção **Ordem dos avisos** (`escalation-order.tsx`): lista numerada de passos "1. Maria · WhatsApp · espera 2 min", com subir/descer, trocar canal (só os permitidos), espera (select 30 s, 1, 2, 3, 5 min), remover passo, "Adicionar passo"; campo "Orientar a ligar para o SAMU depois de" (select 1, 2, 3, 5 min). Salvar faz o PUT da policy; mostra `validatePolicy` antes.
  - Subtítulo da aba: "Quem recebe os avisos, por onde, e em que ordem quando ele precisar de ajuda.".
  - Invalidar `familyKey`, `policyKey`, `["voice","overview"]`, `["voice","members"]`, `["voice","profile"]` depois de gravar.
- [ ] **Step 4: Run** testes e typecheck; no navegador (1280 e 375 px): desligar a ligação do Pedro e ver o passo sumir da ordem; adicionar uma pessoa, pôr na ordem, salvar; simular uma queda pela pulseira (`/pulseira?dev=1`) e ver no Painel a escalada seguir a ordem nova.
- [ ] **Step 5: Commit** `feat(web): Família tab with people, channels and the order of alerts`

### Task 8: Web — telas da família em 375 px

**Files (os que quebram hoje, segundo o mapeamento):**
- Modify: `web/src/routes/quem-cuida.tsx:164, 173-181`
- Modify: `web/src/features/agente/recados.tsx:139-148`
- Modify: `web/src/features/agente/pages.tsx:227, 253`
- Modify: `web/src/routes/insights.tsx:101, 175, 204` (se quebrar)
- Modify: qualquer outro que a verificação abaixo apontar em `/painel`, `/painel/quem-cuida`, `/insights`, `/agente/tarefas`, `/agente/tarefas/:id`, `/agente/recados`, `/agente/recados/:id`, `/alerta/:id`, modal de conversa e `/config` (todas as abas).

**Interfaces:** nenhuma nova; só classes.

- [ ] **Step 1: Medir.** No navegador em 375×812, para cada rota acima: `document.documentElement.scrollWidth - innerWidth` (tem que ser 0) e screenshot. Anotar as que falham.
- [ ] **Step 2: Corrigir** sem mudar o desktop (`md:` mantém o layout atual): linhas com 3–4 itens viram duas linhas no celular (`flex-wrap` ou bloco empilhado: título em cima, data/autor/chip embaixo); larguras fixas (`w-[110px]`, `w-24`) só a partir de `md:`; `whitespace-nowrap` dos links só a partir de `md:`. Rolagens horizontais de propósito (linha do tempo `min-w-[760px]`, dias da semana, categorias dos insights) continuam, desde que só o bloco role.
- [ ] **Step 3: Medir de novo** todas as rotas em 375 e em 1280 (desktop igual a antes por screenshot). `pnpm test`, `pnpm typecheck` verdes.
- [ ] **Step 4: Commit** `fix(web): family screens fit a 375 px phone`

### Task 9: Limpezas

**Files:**
- Modify: `api/src/db/seed.ts:73` (Pedro `channels: ["phone_call"]`) e o caminho fill-missing do seed
- Modify: `api/test/dashboard.test.ts:66`
- Modify: `web/src/features/agente/data.ts:9, 111, 210, 225`, `web/src/features/agente/category.tsx:7-16`, `api/src/voice/person-routes.ts:17-18`
- Modify: `web/src/features/alerta/data.ts:83`
- Modify: `web/src/features/landing/faq.tsx:6-9`
- Test: `api/test/db/seed.test.ts` (criar se não existir)

**Decisões:**
- `whatsapp_call` **sai do seed e de qualquer escrita nova**; o tipo `Channel` e os schemas do shared continuam aceitando o valor para ler bancos antigos (comentário `@deprecated` no union). O seed remove `whatsapp_call` das memberships existentes da pessoa de demo. A aba Família (Task 7) nunca mostra esse canal.
- `Category` vira `"Remédio" | "Consulta" | "Saúde"` na web e na API; os recados de demo com Pedido/Sono saem ou viram Saúde; `CATEGORY_STYLE` perde as duas; o fallback de categoria desconhecida passa a ser Saúde.
- `alerta/data.ts:83`: `"Chamando há 40 s, ligação com IA"` → `"Chamando há 40 s"`.
- FAQ, pergunta "Ela fica ouvindo o tempo todo?", resposta exata: `"Sim, ela escuta enquanto está ligada, para entender quando ele fala de um remédio, de uma consulta ou de como está se sentindo. Só fica guardado o que vira recado para a família; o resto é descartado."`
- Fica como está: "A IA ouve a resposta." (triagem, é verdade), "Se ele apertar o botão…" (botão de confirmar, é verdade), "Imagens geradas por IA".

- [ ] **Step 1: Write the failing test** `seed.test.ts`: `"the demo seed never gives anyone whatsapp_call"` — repositório em memória com uma membership antiga do Pedro `["phone_call","whatsapp_call"]`, roda `seedDemoData`, espera `["phone_call"]`; e num repositório vazio, nenhuma membership tem `whatsapp_call`.
- [ ] **Step 2: Run** `cd api && pnpm vitest run test/db/seed.test.ts` → FAIL.
- [ ] **Step 3: Implement** as decisões acima.
- [ ] **Step 4: Run** `cd api && MONGO_MEMORY=1 pnpm test && pnpm typecheck`; `cd web && pnpm test && pnpm typecheck` → verdes. `grep -rn "ligação com IA\|\"Sono\"\|\"Pedido\"" web/src api/src` → nada.
- [ ] **Step 5: Commit** `chore: drop WhatsApp calls, the Sono and Pedido categories and copy that no longer holds`

### Task 10: Validação de ponta a ponta, docs e PR

**Files:**
- Modify: `docs/26-features-and-frontend.md` (telas de Configurações: Família, Remédios, Médicos; Agente responsivo), `docs/27-active-listening-api.md` (rotas novas e o match por finalidade), `docs/07-family-and-contacts.md` (canais e ordem pela tela)

- [ ] **Step 1: Validar no Claude in Chrome** com a API real (banco privado) e a web desta worktree: cadastrar Sinvastatina "colesterol"; na pulseira virtual `?dev=1` enviar "acabou o remédio do colesterol" → Agente mostra a tarefa "Comprar Sinvastatina 20 mg"; cadastrar um médico e falar "preciso marcar o cardiologista" → passo de mensagem ao médico; na Família desligar a ligação do Pedro, adicionar uma pessoa, montar a ordem, simular queda → Painel mostra a escalada na ordem nova; todas as rotas em 375 px.
- [ ] **Step 2: Docs** curtos nos três arquivos acima (o que a tela faz e as rotas novas).
- [ ] **Step 3: Commit** `docs: settings for family, medicines and doctors`
- [ ] **Step 4: Push e PR** para `main`, título "Family, Medicines and Doctors Settings, Phone Layout, Cleanups". O corpo lista os itens, o plano de teste e um aviso para Eric e Mateus: o match de remédio agora preenche o remédio do cadastro quando a finalidade ou o apelido casam com um só (antes só guardava as palavras dele); `MedRow.purpose`; `Repository.deleteMembership`; rotas `/family`; `whatsapp_call` fora do seed (tipo mantido por compatibilidade); `Category` sem Sono/Pedido.
