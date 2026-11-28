# Cadastros (Família, Remédios, Médicos), telas no celular e limpezas — Implementation Plan (v2)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A família gerencia pela tela as pessoas que recebem avisos (canais e ordem), os remédios do Seu José (com "para que serve", para a Nolie saber qual remédio ele quis dizer) e os médicos; as telas da família funcionam em 375 px; somem as sobras (ligação pelo WhatsApp, categorias Sono/Pedido, textos que não valem mais).

**Architecture:** As rotas de família, remédios e médicos ficam no módulo de voz (`api/src/voice/`), que já tem o repositório de incidentes (via `repositoryDirectory`), o store de voz, o guarda das rotas de pessoa, o tratamento de erro Zod e o `changed()` que atualiza Painel e Agente ao vivo. A escalada continua lendo memberships e policy do repositório; uma trava por pessoa serializa as escritas de família e de policy. A web ganha três abas em `/config` e atalhos a partir de onde o conteúdo já aparece (Quem cuida, tarefas de remédio).

**Tech Stack:** API Fastify 5 + Zod + MongoDB (vitest; suítes Mongo com `MONGO_MEMORY=1`). Web React 19 + Vite + Tailwind v4 + React Query (vitest sem jsdom: só lógica pura em `.test.ts`).

**Spec:** sem documento de spec. Fonte: decisões do Robério em 2026-11-28 (P3 remédios com "para que serve" e match exato; P4 família 100%; P7 telas responsivas; P8 médicos; P9 limpezas). Fora: interações novas pelo WhatsApp (botões, pedir para o grupo, aviso de teste), alerta de rotina, login. Revisado por 3 revisores independentes (API, web, produto) em 2026-11-28; esta versão incorpora os achados.

## Global Constraints

- Branch `feat/cadastros`, worktree `/Users/roberiof/Dev/nolie-wt-cadastros`, base `origin/main` (5d1270b). PR para `main` no fim.
- Ler `AGENTS.md` antes; texto de UI em pt-BR, código e commits em inglês.
- Rotas novas: `/api/persons/:personId/{family,medications,doctors}`, registradas pelo `registerPersonRoutes` (ou plugin irmão chamado de `registerVoice`), com bearer hook, erro Zod → 400 `invalid_request`, `known(personId)` → 404 `person_not_found`, `changed(deps, personId)` após toda escrita.
- Telefone: regra do perfil (E.164; 10–11 dígitos sem "+" ganham 55). Extrair `PhoneField` em `person-routes.ts` e reusar. Na web: `phoneDigits` + "+" na frente (como `profile-form.tsx:42`), `formatPhone`, `isSendablePhone`; erro de telefone com o texto do perfil: "Informe o telefone com DDD, por exemplo +55 81 99999-0001.".
- Formulários seguem `home-form.tsx` (dirty guard: só re-preencher do servidor quando não há edição local; `note {tone}`; Salvar `rounded-full bg-ink`; Descartar; 400 → "Confira os campos: o servidor não aceitou."; resto → "Não consegui salvar agora.").
- Query keys novas fora de `["voice"]` (eventos ao vivo invalidam `["voice"]` e apagariam edições): `["settings","family"]`, `["settings","medications"]`, `["settings","doctors"]`, `["painel","policy"]`. Depois de gravar família/ordem, invalidar também `["painel"]` e `["voice"]`.
- Nada de dado inventado na tela: tudo lê e grava na API.
- Uma API por processo: a trava por pessoa é em memória.
- Testes por tarefa: `cd api && MONGO_MEMORY=1 pnpm test && pnpm typecheck`; `cd web && pnpm test && pnpm typecheck`. **Uma tarefa só é concluída depois de testada de verdade na sua área**: API com testes + chamada real (`curl` na API da worktree, porta 4008); web com testes + navegador (preview `wt-cadastros:web`, porta 5184) em 1280 px e 375 px, checando `document.documentElement.scrollWidth <= innerWidth`.
- Corte se faltar tempo: Médicos (Tasks 8–9) é o primeiro a sair.

## Review Focus

1. Reiniciar a API depois de remover alguém, mudar um telefone ou apagar um remédio: nada volta. → Task 1.
2. "Minha pressão acabou de subir", "acabou o açúcar", "acabou o remédio. A dor voltou": nenhum vira compra de remédio errado. → Task 5.
3. Desligar o último canal da última pessoa da ordem, remover a única pessoa com WhatsApp, ou dois toques ao mesmo tempo: a API recusa e ninguém fica sem aviso. → Task 2.
4. Alguém é removido ou tem a ligação desligada durante uma queda em andamento: o passo dele é pulado e o próximo segue. → Task 2.
5. Mudar a finalidade de "pressão" para "colesterol": "o da pressão" deixa de achar esse remédio. → Task 4.

---

### Task 1: Limpeza de base — `whatsapp_call` fora, seed que não ressuscita

**Files:**
- Modify: `api/src/db/seed.ts` (`seedDemoData`, `seedCaregiver` 110-113, `seedMembership` 115-118, Pedro em 73)
- Modify: `api/src/voice/seed.ts:9-13`, `api/src/voice/store.ts` (`ElderRow`, novo `setMedsSeeded`)
- Modify: `api/src/alerts/escalation/adapters/simulated.ts:6,37`, `api/src/db/types.ts:23` (comentário `@deprecated` em `whatsapp_call`)
- Modify: `api/test/dashboard.test.ts:66`
- Test: `api/test/db/seed.test.ts` (já existe), `api/test/voice/wiring.test.ts`

**Interfaces:**
- Produces:
  - `seedDemoData` cria as memberships do seed **só quando a pessoa ainda não tem nenhuma**; com memberships existentes, não recria quem falta. Remove `whatsapp_call` de todas as memberships e passos de policy da pessoa de demo (migração explícita; comentário diz que isso vai contra o "o salvo vence" do `fillMissing`, de propósito).
  - `DEMO_PHONE_*` só sobrescreve o telefone quando o caregiver é novo ou o telefone salvo ainda é o falso do seed.
  - `ElderRow.meds_seeded?: boolean`; `Store.setMedsSeeded(elderId: string): Promise<void>`. `seedVoiceDemo` só insere os remédios quando `meds_seeded` não está marcado; marca depois (e marca sem inserir quando já há remédios).
  - Pedro no seed: `channels: ["phone_call"]`. Adaptador simulado sem `whatsapp_call`. `Channel` mantém o valor só para ler banco antigo; textos em `web/src/features/alerta/data.ts:136` e `painel/map.ts:51` ficam (rótulo de dado antigo).

- [ ] **Step 1: Failing tests** em `seed.test.ts` (o teste de membro removido fica na Task 2, que cria `deleteMembership`): `"the demo seed never gives anyone whatsapp_call"` (membership antiga do Pedro `["phone_call","whatsapp_call"]` + passo de policy com `whatsapp_call` → depois do seed, nenhum dos dois); `"DEMO_PHONE does not overwrite a phone edited in the app"`. Em `wiring.test.ts`: `"deleted medicines are not seeded back on restart"` (apaga os dois remédios, roda `seedVoiceDemo` de novo, `medsOf` vazio).
- [ ] **Step 2: Run** `cd api && pnpm vitest run test/db/seed.test.ts` e `MONGO_MEMORY=1 pnpm vitest run test/voice/wiring.test.ts -t "seeded back"` → FAIL (no teste de remédios, apagar direto na coleção `voice_medications`; a Task 3 troca por `deleteMed`).
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Verify** suíte e typecheck verdes; reiniciar a API da worktree (`preview_stop`/`preview_start wt-cadastros:api`) e conferir `GET /api/persons/person_seu_jose/overview`: Pedro só com `phone_call`.
- [ ] **Step 5: Commit** `fix(api): demo seed no longer brings back removed data or WhatsApp calls`

### Task 2: API — família (pessoas, canais, remoção) e policy consistente

**Files:**
- Modify: `api/src/db/repository.ts:47-64`, `api/src/db/memory.ts`, `api/src/db/mongo/repository.ts`, `api/test/db/repository.contract.ts`
- Modify: `api/src/db/types.ts` (`Membership.created_at?: Date`, `consented_by?: string`)
- Create: `api/src/db/person-lock.ts`
- Create: `api/src/voice/family-routes.ts` (registrado em `api/src/voice/index.ts` ao lado de `registerPersonRoutes`)
- Modify: `api/src/routes/policy.ts:27-47` (usa a trava; `phone_call` exige `accepts_ai_calls`)
- Modify: `shared/src/dashboard.ts` (schemas)
- Modify: `api/src/voice/store.ts` (novo `unassignTasksOf(elderId, caregiverId): Promise<number>`)
- Test: `api/test/voice/family.test.ts` (usa `boot()` de `wiring.test.ts` — extrair `boot` para `api/test/voice/boot.ts` e importar nos dois), `api/test/policy.test.ts`, `api/test/db/seed.test.ts`

**Interfaces:**
- Produces:
  - `Repository.deleteMembership(personId: string, caregiverId: string): Promise<boolean>` (o caregiver fica; só o vínculo some).
  - `withPersonLock<T>(personId: string, fn: () => Promise<T>): Promise<T>` (fila por pessoa, em memória).
  - `familyMemberSchema = { caregiver_id, name, phone, label, is_owner: boolean, receive_whatsapp: boolean, receive_call: boolean }` (sem `role` na tela).
  - `familyCreateSchema = { name: 1–80, phone, label: ≤30, receive_whatsapp: boolean, receive_call: boolean }`; `familyPatchSchema` = mesmos campos opcionais, `.strict()`.
  - `GET /api/persons/:personId/family` → `{ members }`, dona primeiro, depois `created_at` (sem data = ordem do seed: Maria, Pedro, Ana), depois nome.
  - `POST` → `{ ok, member }`; `caregiver_id = "cg_" + 8 hex`; membership `role:"caregiver", kind:"family", created_at: now`.
  - `PUT /family/:caregiverId` → `{ ok, member }`; 404 `caregiver_not_found`.
  - `DELETE /family/:caregiverId` → `{ ok, unassigned_tasks: number }`; 404; 409 `cannot_remove_owner`.
  - Canais: `receive_whatsapp` ⇔ `"whatsapp_message"`; `receive_call` ⇔ `"phone_call"` **e** `accepts_ai_calls`. O PUT reconstrói `channels` só a partir dos dois interruptores (some qualquer `whatsapp_call` antigo). Ligar um canal grava `consented_at = now` e `consented_by = <caregiver da sessão = CAREGIVER do header ou "app">`.
  - Recusas (409, antes de gravar, dentro da trava): `last_whatsapp` (ninguém mais com WhatsApp), `last_step` (a policy ficaria sem passos), `phone_in_use` (telefone já é de outra pessoa da família).
  - Efeitos colaterais na mesma trava: passos da policy que dependem de um canal desligado ou de quem saiu são removidos (`upsertPolicy`); ao remover, as tarefas abertas da pessoa voltam para "sem responsável" (`unassignTasksOf`). Depois, `changed(deps, personId)`.
  - `PUT /escalation-policy` passa a recusar `phone_call` sem `accepts_ai_calls` (400 `channel_not_allowed`, mesmo código de hoje).

- [ ] **Step 1: Failing tests**
  - contrato (memory e mongo): `"deleteMembership removes only the link"`.
  - `family.test.ts`: `"lists Maria, Pedro and Ana with their toggles"` (Maria `is_owner`, `receive_whatsapp:true, receive_call:false`; Pedro `receive_call:true`); `"adds a caregiver"`; `"turning off Pedro's calls drops his step"` (policy do seed tem Maria + Pedro → 200 e só o passo da Maria); `"cannot empty the order"` (depois disso, desligar o WhatsApp da Maria → 409 `last_step`); `"cannot leave nobody on WhatsApp"` (desligar Ana, depois Maria → 409 `last_whatsapp`); `"two toggles at once never leave nobody on WhatsApp"` (`Promise.all` de dois PUTs; exatamente um 409); `"cannot remove the owner"`; `"removing Ana unassigns her open tasks"` (tarefa com dono Ana → depois do DELETE, `owner.kind === "none"`; `GET /members` sem Ana); `"same phone twice is 409 phone_in_use"`; `"bad phone is 400 invalid_request"`.
  - `seed.test.ts`: `"a removed member stays removed after seeding again"`.
  - `policy.test.ts`: `"a phone_call step needs consent to automated calls"`; `"a step skipped mid-escalation lets the next one run"` (incidente aberto, desliga a ligação do Pedro, o passo dele termina `skipped` e a orientação do SAMU vem no tempo).
- [ ] **Step 2: Run** `cd api && MONGO_MEMORY=1 pnpm vitest run test/voice/family.test.ts test/db test/policy.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Verify** suíte + typecheck (api e shared); `curl` na API 4008: listar, adicionar uma pessoa de teste, desligar a ligação do Pedro, ver `GET /escalation-policy`, religar, remover a pessoa de teste.
- [ ] **Step 5: Commit** `feat(api): manage family members, their channels and removal without breaking the alert order`

### Task 3: API — remédios com "para que serve" e CRUD

**Files:**
- Modify: `api/src/voice/store.ts` (`MedRow` ~59, métodos ~201, `seedDemo` ~450)
- Modify: `api/src/voice/seed.ts`, `api/src/voice/routes.ts:209-214` (lab POST passa `purpose`), `api/src/voice/person-routes.ts`
- Modify: `api/test/agent/tools.test.ts:89`, `api/test/agent/clarify/port.test.ts` (literais de `MedRow`)
- Test: `api/test/voice/medications.test.ts` (usa `boot()`)

**Interfaces:**
- Produces:
  - `MedRow.purpose?: string | null` (opcional: bancos antigos não têm).
  - `autoAlias(purpose: string | null | undefined, name: string): string` em `api/src/voice/text.ts` = `"o de " + primeiro termo` quando há purpose, senão `name`.
  - `Store.updateMed(elderId, id, patch: Partial<Pick<MedRow,"name"|"dose"|"purpose"|"stock_status">>): Promise<MedRow | null>` — **sempre** recalcula `alias = autoAlias(purpose, name)` quando `purpose` ou `name` mudam.
  - `Store.deleteMed(elderId, id): Promise<boolean>`.
  - `GET /api/persons/:personId/medications` → `{ items: MedView[] }`, `MedView = { id, name, dose, purpose, stock_status }`.
  - `POST` `{ name: 1–60, dose?: ≤30, purpose?: ≤80 }` → `{ ok, item }`; 409 `medication_exists` (nome normalizado repetido).
  - `PUT /medications/:medId` (opcionais, `.strict()`) → `{ ok, item }`; 404 `medication_not_found`.
  - `DELETE /medications/:medId` → `{ ok: true }`; 404.
  - Seeds: Losartana `purpose: "pressão"`, Metformina `purpose: "diabetes"`; preencher `purpose` só quando o campo **não existe** (nunca sobre um `null` gravado pela família).

- [ ] **Step 1: Failing tests** `"lists the seeded medicines with their purpose"`; `"creates, edits and deletes a medicine"` (POST Sinvastatina 20 mg colesterol → GET mostra; PUT dose 40 mg; DELETE some); `"refuses a repeated name"` (`" losartana "` → 409); `"unknown medicine is 404"`; `"an old message keeps its medicine after it is deleted"`.
- [ ] **Step 2: Run** `cd api && MONGO_MEMORY=1 pnpm vitest run test/voice/medications.test.ts` → FAIL.
- [ ] **Step 3: Implement.** Completar o teste de Task 1 `"deleted medicines are not seeded back on restart"` com `deleteMed`.
- [ ] **Step 4: Verify** suíte + typecheck; `curl` POST/PUT/DELETE na 4008; reiniciar a API e ver que nada volta.
- [ ] **Step 5: Commit** `feat(api): medicines get a purpose and can be managed per person`

### Task 4: API — a fala acha o remédio pela finalidade, com segurança

**Files:**
- Modify: `api/src/voice/text.ts:30-40`, `api/src/voice/ingest.ts:25-46, 89-122, ~171`, `api/src/voice/extract/rules.ts:4-10,45-51`, `api/src/voice/extract/llm.ts:30`, `api/src/voice/routes.ts:119` (dicas de fala)
- Modify: `api/src/agent/tools.ts:135-144`, `api/src/agent/clarify/port.ts:29`, `api/src/voice/check.ts:23`, `api/src/agent/clarify/choice.ts:20`
- Test: `api/test/voice/text.test.ts`, `api/test/voice/flow.test.ts` (ajustar `:72`), `api/test/voice/async.test.ts` (ajustar `:150-160`), `api/test/agent/tools.test.ts`

**Interfaces:**
- Consumes: `MedRow.purpose`, `autoAlias` (Task 3).
- Produces:
  - `PURPOSE_SYNONYMS` (normalizados) exatamente: `pressao: ["pressao alta","hipertensao"]`, `diabetes: ["diabete","acucar","glicose"]`, `colesterol: []`, `tireoide: ["tiroide"]`. Sem `dor`/`sono` (genéricos demais).
  - `purposeTerms(purpose?: string | null): string[]` (termos por vírgula + sinônimos).
  - `MED_CUE = /\b(remedio|remedios|comprimido|comprimidos|medicamento|pilula|o d[aeo]s?|a d[aeo]s?)\s+(?:d[aeo]s?\s+|pra\s+|pro\s+|para\s+)?$/` aplicado ao texto **antes** do termo: um termo de finalidade só conta quando vem logo depois de uma palavra de remédio ou de "o da/do".
  - `purposeMatches(med: Pick<MedRow,"purpose">, textNorm: string): boolean` (termo + `MED_CUE`).
  - `medMatches(med: Pick<MedRow,"alias"|"purpose">, textNorm: string): boolean` = `aliasMatches(alias)` ou `purposeMatches`.
  - `MedRef` ganha `purpose?: string | null`.

- [ ] **Step 1: Failing tests**
  - `text.test.ts`: `medMatches(losartana, norm("acabou o remédio de pressão alta"))` true; `norm("acabou o da hipertensão")` true; `norm("minha pressão acabou de subir")` false; `medMatches(metformina, norm("acabou o açúcar"))` false; colesterol vs "acabou o da pressão" false.
  - `flow.test.ts`: `"o remedio da pressao acabou preenche a Losartana"` (evento com `medication_id "md_pressao"`, `medication_name "Losartana"`, `medication_dose "50 mg"`, `medication_source "purpose"`, `medication_spoken` com as palavras dele, ação `price_quote` presente); `"dois remedios para pressao ficam para conferencia"`; `"a pressao acabou de subir nao vira compra"` (nenhum `medication_out`); `"acabou o remedio. A dor voltou nao preenche remedio de dor"`.
  - ajustar `flow.test.ts:72` e `async.test.ts:150-160` para a regra nova (o nome do cadastro aparece junto com as palavras dele) e citar no commit.
  - `tools.test.ts`: linha da Losartana traz `para: pressão`.
- [ ] **Step 2: Run** `cd api && MONGO_MEMORY=1 pnpm vitest run test/voice/text.test.ts test/voice/flow.test.ts test/voice/async.test.ts test/agent/tools.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
  - `describedMed` casa com `medMatches` **só** contra `e.raw_quote` + `e.medication_text` (não contra a transcrição inteira). Com exatamente um remédio, preenche `medication_id`, `alias`, `medication_name`, `medication_dose`, `medication_source: "purpose"` (ou `"alias"`) e mantém `medication_spoken`. Dois ou mais → retido como hoje. Atualizar os comentários das duas funções (a regra antiga "nunca preenche" sai, com o motivo: o cadastro agora é da família e diz para que serve cada remédio).
  - `ingest.ts:~171`: `medicationNamed: !!details.medication_name` (assim a busca de preço volta).
  - O rótulo continua `medLabel` (`engine.ts:111-117`): "remédio da pressão (Losartana 50 mg)" — a família vê as palavras dele e o remédio do cadastro.
  - `rules.ts`: `mentionsMed` usa `medMatches`. `llm.ts`: `"${alias} -> ${name}${purpose ? ` (para ${purpose})` : ""}"`. `routes.ts:119`: dicas de fala incluem termos de finalidade.
  - `tools.ts`: `- alias → nome dose (para: purpose; estoque: …)`. `port.ts:29` e `check.ts:23`: opções levam `purpose`; `choice.ts`: resposta que casa com `medMatches` de uma única opção escolhe ela.
- [ ] **Step 4: Verify** suíte + typecheck; ponta a ponta na 4008 com a pulseira virtual (`/pulseira?dev=1` na 5184, "Enviar como fala"): "acabou o remédio da pressão" → Agente mostra "Comprar remédio da pressão (Losartana 50 mg)" com preços; "minha pressão subiu hoje" → recado de saúde, sem compra.
- [ ] **Step 5: Commit** `feat(api): the medicine's purpose tells which registered medicine he meant`

### Task 5: Web — aba Família (pessoas e ordem dos avisos) e atalho no Quem cuida

**Files:**
- Create: `web/src/features/settings/ui.tsx` (extrai `input` e `Field` de `home-form.tsx` e `profile-form.tsx`; cria `Note` e `SaveBar` a partir do JSX inline de `home-form.tsx:69-73`)
- Modify: `home-form.tsx`, `profile-form.tsx` (importam de `ui.tsx`, sem mudança visual)
- Create: `web/src/features/settings/family.ts`, `family.test.ts`, `family-form.tsx`, `escalation-order.tsx`
- Modify: `web/src/routes/config.tsx` (`:9-14` Tab/TABS, `:16` comentário, `:26` `?tab=` validado contra os ids de `TABS`, `:36` subtítulo, `:50-51` lista de abas, `:70-94` painéis)
- Modify: `web/src/routes/quem-cuida.tsx` (link "Editar família" → `/config?tab=familia`, perto do contador "pessoas da família", `:99`)

**Interfaces:**
- Consumes: rotas da Task 2; `GET/PUT /api/persons/:personId/escalation-policy` (erros reais: 400 `invalid body`, 404 `unknown person`, 400 `channel_not_allowed`).
- Produces:
  - `type Tab = "perfil" | "familia" | "remedios" | "medicos" | "casa" | "apps"`; rótulos Perfil, Família, Remédios, Médicos, Endereço, Apps. Subtítulo da página: "Seu perfil, a família e os cadastros do Seu José." (nome vindo de `profile.person.name`). Lista de abas: `flex gap-1 overflow-x-auto md:flex-col`, botões `shrink-0`.
  - `familyKey = ["settings","family"]`, `policyKey = ["painel","policy"]`.
  - `moveStep(steps, index, dir: -1|1)`, `allowedChannels(m: FamilyMember): ("whatsapp_message"|"phone_call")[]` (a partir de `receive_whatsapp`/`receive_call`), `validatePolicy(steps, members): string | null`, `CHANNEL_LABEL = { whatsapp_message: "WhatsApp", phone_call: "Ligação" }`, `familyError(code: string): string`.

- [ ] **Step 1: Failing test** `family.test.ts`: `moveStep` nos limites; `allowedChannels({receive_whatsapp:false, receive_call:true})` → `["phone_call"]`; `validatePolicy([])` → `"Escolha pelo menos uma pessoa para ser avisada."`; passo de ligação para quem não recebe ligação → `"Maria não recebe ligação. Ligue o interruptor dela ou troque o canal."`; `familyError("cannot_remove_owner")` → `"Quem é responsável pelo cadastro não pode ser removido."`; `"last_whatsapp"` → `"Alguém da família precisa receber os avisos no WhatsApp."`; `"last_step"` → `"Essa pessoa é a única na ordem dos avisos. Coloque outra pessoa na ordem antes."`; `"phone_in_use"` → `"Esse telefone já é de outra pessoa da família."`.
- [ ] **Step 2: Run** `cd web && pnpm vitest run src/features/settings/family.test.ts` → FAIL.
- [ ] **Step 3: Implement**
  - Subtítulo da aba: "Quem recebe os avisos do Seu José, por onde, e em que ordem."
  - **Pessoas**: cartão por pessoa (nome, rótulo, telefone formatado). Interruptores **Receber WhatsApp** e **Receber ligação automática** (hint: "Ligue só se a pessoa concordou em receber ligação da Nolie."); gravam na hora; erro volta o interruptor e mostra `familyError`. Editar (nome, rótulo, telefone) e Remover (confirmação inline "Remover Ana? Ela deixa de receber avisos e as tarefas dela voltam para sem responsável."). Dona: selo "Responsável", sem Remover. "Adicionar pessoa": nome, rótulo ("Ex.: filho, vizinha"), telefone, os dois interruptores.
  - **Ordem dos avisos**: lista numerada "1. Maria · WhatsApp · espera 2 min", subir/descer, canal (só os de `allowedChannels`), espera (30 s, 1, 2, 3, 5 min), remover passo, "Adicionar passo"; "Orientar a ligar para o SAMU depois de" (1, 2, 3, 5 min). Salvar valida com `validatePolicy` e faz o PUT. Dirty guard no editor e nos formulários.
  - Invalidar `familyKey`, `policyKey`, `["painel"]`, `["voice"]` depois de gravar.
- [ ] **Step 4: Verify** testes + typecheck; navegador 1280 e 375 px: desligar a ligação do Pedro (passo some da ordem), tentar desligar o WhatsApp da Maria (mensagem de `last_step`), adicionar e remover uma pessoa de teste, mudar a ordem e salvar; o link do Quem cuida abre a aba; simular queda na pulseira virtual e ver no alerta a escalada na ordem nova e com os nomes certos.
- [ ] **Step 5: Commit** `feat(web): Família tab with people, channels and the order of alerts`

### Task 6: Web — aba Remédios e atalho na tarefa de remédio

**Files:**
- Create: `web/src/features/settings/meds.ts`, `meds.test.ts`, `meds-form.tsx`
- Modify: `web/src/routes/config.tsx`, `web/src/features/agente/pages.tsx` (na página de tarefa de remédio, link "Remédios cadastrados" → `/config?tab=remedios`)

**Interfaces:**
- Consumes: rotas da Task 3; `ui.tsx` da Task 5.
- Produces: `medsKey = ["settings","medications"]`; `validateMed(form:{name;dose;purpose}): string | null`; `toMedBody(form)`.

- [ ] **Step 1: Failing test** `meds.test.ts`: nome vazio → `"Digite o nome do remédio."`; 61 letras → `"Nome muito longo."`; ok → null; `toMedBody({name:" Losartana ",dose:"",purpose:"pressão"})` → `{name:"Losartana", purpose:"pressão"}`.
- [ ] **Step 2: Run** `cd web && pnpm vitest run src/features/settings/meds.test.ts` → FAIL.
- [ ] **Step 3: Implement** lista (nome em negrito, dose, "Para: pressão" em `text-ink-muted`), Editar inline, Remover com confirmação ("Remover Losartana? Os recados antigos continuam como estão."), "Adicionar remédio". Campo "Para que serve" com hint "Ex.: pressão, diabetes. É assim que a Nolie entende “o remédio da pressão”.". 409 → "Esse remédio já está cadastrado.". Vazio: "Nenhum remédio cadastrado ainda.". Subtítulo: "Os remédios do Seu José e para que serve cada um.".
- [ ] **Step 4: Verify** testes + typecheck; navegador 1280/375: cadastrar Sinvastatina 20 mg "colesterol", editar, remover; depois cadastrar de novo e, pela pulseira virtual, "acabou o remédio do colesterol" → tarefa "Comprar remédio de colesterol (Sinvastatina 20 mg)".
- [ ] **Step 5: Commit** `feat(web): Remédios tab to register medicines and what they are for`

### Task 7: Web — telas da família em 375 px

**Files (quebras conhecidas):**
- `web/src/routes/quem-cuida.tsx:47-62` (linha "Dar para" sem quebra), `:164`, `:173-181`
- `web/src/features/agente/recados.tsx:139-148`, `web/src/features/agente/pages.tsx:227,253`
- `web/src/features/diario/conversar.tsx:35-127` (escolha WhatsApp ou aqui), `web/src/routes/painel.tsx:139` (fila de botões), `web/src/features/diario/ui.tsx:80` (ajuda "O que é cada categoria"), `web/src/features/agente/conversation-modal.tsx:534`
- `web/src/routes/insights.tsx:101,175,204` (se quebrar)

**Rotas a medir:** `/painel`, `/painel/quem-cuida`, `/insights`, `/alerta/:id`, `/agente/tarefas`, `/agente/tarefas/:id`, `/agente/recados`, `/agente/recados/:id`, modal de conversa, `/config` (todas as abas).

- [ ] **Step 1: Medir** em 375×812 cada rota: `document.documentElement.scrollWidth - innerWidth` (tem que dar 0) + screenshot.
- [ ] **Step 2: Corrigir** sem mudar o desktop: linhas com 3–4 itens empilham no celular; larguras fixas e `whitespace-nowrap` só a partir de `md:`; "Dar para" quebra linha. Rolagens horizontais de propósito (linha do tempo `min-w-[760px]`, dias, categorias dos insights) continuam, só o bloco rola.
- [ ] **Step 3: Verify** todas as rotas de novo em 375 (0 de sobra) e em 1280 (igual a antes, por screenshot); testes + typecheck.
- [ ] **Step 4: Commit** `fix(web): family screens fit a 375 px phone`

### Task 8: API — médicos por pessoa (cortável)

**Files:** `api/src/voice/store.ts:195-196` (`updateDoctor`), `api/src/voice/person-routes.ts`, `api/src/voice/planner.ts:34-42`. Test: `api/test/voice/doctors.test.ts` (usa `boot()`).

**Interfaces:**
- Produces: `Store.updateDoctor(elderId, doctorId, patch: Partial<Pick<Doctor,"name"|"specialty"|"phone">>): Promise<Doctor | null>`; `GET/POST/PUT/DELETE /api/persons/:personId/doctors[/:doctorId]` (`{name 1–80, specialty?: uma das SPECIALTIES, phone}`; 404 `doctor_not_found`); `SPECIALTIES` exportado de `rules.ts` como lista (as mesmas do regex `SPECIALTY`, forma "cardiologista"), usado pela validação e pela web.

- [ ] **Step 1: Failing tests** `"doctors: create, edit, delete"` (phone `"81999990009"` → `"+5581999990009"`); `"specialty must be one of the known ones"` (400); `"a doctor makes message_doctor wait for a caregiver"` (fala "preciso marcar o cardiologista" → passo `message_doctor` com `doctor_id`, status `needs_confirmation`; nada enviado ao número do médico até confirmar).
- [ ] **Step 2: Run** `cd api && MONGO_MEMORY=1 pnpm vitest run test/voice/doctors.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Verify** suíte + typecheck; `curl` na 4008.
- [ ] **Step 5: Commit** `feat(api): doctors can be managed per person`

### Task 9: Web — aba Médicos (cortável)

**Files:** `web/src/features/settings/doctors.ts`, `doctors.test.ts`, `doctors-form.tsx`, `web/src/routes/config.tsx`.

**Interfaces:** `doctorsKey = ["settings","doctors"]`; `validateDoctor(form:{name;specialty;phone}): string | null`; `toDoctorBody(form)` (telefone com "+").

- [ ] **Step 1: Failing test**: nome vazio → `"Digite o nome do médico."`; telefone `"123"` → `"Informe o telefone com DDD, por exemplo +55 81 99999-0001."`; `toDoctorBody({..., phone:"(81) 99999-0009"}).phone` → `"+5581999990009"`.
- [ ] **Step 2: Run** `cd web && pnpm vitest run src/features/settings/doctors.test.ts` → FAIL.
- [ ] **Step 3: Implement** no padrão da aba Remédios. Especialidade é um select com `SPECIALTIES` (rótulos com inicial maiúscula). Subtítulo: "Com um médico cadastrado, a Nolie pode pedir horário por mensagem, sempre com a confirmação de alguém da família.". Vazio: "Nenhum médico cadastrado ainda.".
- [ ] **Step 4: Verify** testes + typecheck; navegador 1280/375: cadastrar, editar, remover.
- [ ] **Step 5: Commit** `feat(web): Médicos tab`

### Task 10: Limpezas de interface e texto

**Files:**
- `web/src/features/agente/data.ts:9,110-115,210,225`, `web/src/features/agente/category.tsx:7-16` (fallback vira Saúde), `api/src/voice/person-routes.ts:17-18`: `Category = "Remédio" | "Consulta" | "Saúde"`; tarefa de demo "lampada" e recados Sono/Pedido saem.
- `web/src/routes/quem-cuida.tsx:25`: categoria da própria tarefa (fallback Saúde) em vez de "tudo que não é Remédio é Consulta".
- `web/src/features/alerta/data.ts:83`: `"Chamando há 40 s, ligação com IA"` → `"Chamando há 40 s"`.
- `web/src/features/landing/faq.tsx:6-9`, resposta exata: `"Sim, ela escuta enquanto está ligada, para entender quando ele fala de um remédio, de uma consulta ou de como está se sentindo. O áudio não fica guardado; a família vê o que virou recado."`
- `web/src/features/landing/faq.tsx:19-21`, resposta exata: `"Os familiares que vocês cadastrarem, na ordem que vocês montarem: mensagem no WhatsApp, ligação, ou os dois."`
- Ficam (são verdade): "A IA ouve a resposta.", "Se ele apertar o botão…", "Imagens geradas por IA", rótulos de `whatsapp_call` para dados antigos.

- [ ] **Step 1: Failing test** em `web/src/features/agente/` (novo `category.test.ts`): `categoryStyle("Qualquer")` cai no estilo de Saúde; `diario/model.test.ts:26` continua passando.
- [ ] **Step 2: Implement.**
- [ ] **Step 3: Verify** testes + typecheck (web e api); `grep -rn --exclude=*.test.ts "ligação com IA\|\"Sono\"\|\"Pedido\"" web/src api/src` → vazio; navegador: landing FAQ, Quem cuida, uma tarefa.
- [ ] **Step 4: Commit** `chore: drop the Sono and Pedido categories and copy that no longer holds`

### Task 11: Teste completo no front, docs e PR

- [ ] **Step 1: Passada completa no navegador** (API 4008 + web 5184, banco privado), em 1280 e 375 px:
  1. Família: adicionar pessoa de teste, ligar/desligar canais, montar a ordem, remover; reiniciar a API e conferir que nada voltou.
  2. Remédios: cadastrar Sinvastatina 20 mg "colesterol"; pulseira virtual: "acabou o remédio do colesterol" → tarefa com o remédio certo e preços; "minha pressão subiu" → só recado de saúde.
  3. Médicos: cadastrar um cardiologista; "preciso marcar o cardiologista" → mensagem ao médico aguardando confirmação.
  4. Queda simulada na pulseira → alerta no Painel com a escalada na ordem nova e nomes certos; "Estou bem" encerra.
  5. Todas as rotas da Task 7 em 375 px sem sobra.
  6. Console sem erros.
- [ ] **Step 2: Docs** curtos: `docs/07-family-and-contacts.md` (tela, canais, ordem, recusas), `docs/27-active-listening-api.md` (rotas novas, match por finalidade), `docs/26-features-and-frontend.md` (abas novas, celular).
- [ ] **Step 3: Commit** `docs: settings for family, medicines and doctors`
- [ ] **Step 4: Push e PR** para `main`: "Family, Medicines and Doctors Settings, Phone Layout, Cleanups". Corpo: itens, plano de teste, e aviso para Eric e Mateus: match por finalidade preenche o remédio do cadastro (regra antiga mudou; ambíguo continua retido); `MedRow.purpose`; `Repository.deleteMembership` + `Membership.created_at/consented_by`; seed não recria dados apagados e não sobrescreve telefone editado; trava por pessoa; policy exige `accepts_ai_calls` para ligação; `whatsapp_call` fora do seed (tipo mantido); `Category` sem Sono/Pedido. Em aberto: o "aceitou receber ligação" é registrado pela família, não pela própria pessoa; números novos só recebem WhatsApp real se estiverem na lista de teste (`VOICE_WHATSAPP_ALLOW`/`AGENT_WHATSAPP_ALLOW_TO`); sem login, qualquer cuidador com o token edita tudo.
