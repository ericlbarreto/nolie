# Nolie

**A wristband com IA que cuida de quem mora sozinho: detecta a queda, avisa a família por WhatsApp e ligação, e escuta o dia a dia para que quem cuida nunca perca o que importa.**

> **English TL;DR.** Nolie is an AI wristband for elderly people living at home. It detects falls on the device, escalates to the family (WhatsApp first, then a phone call), listens to what the person says ("my blood-pressure pill is running out") and turns it into tasks, appointments and a weekly summary, and gives caregivers one AI agent they can talk to on the web dashboard **and** on WhatsApp. It runs end to end: Node/TypeScript API, React dashboard, ESP32 firmware, Claude, Deepgram, Twilio and the WhatsApp Cloud API. Track: **Health**. Two ways to test it: with **your phone acting as the wristband** (anyone, no hardware) or with the **real wristband** (we have one unit). Jump to [Como testar](#2-como-testar-dois-fluxos).

| | |
|---|---|
| **Track** | Saúde |
| **Demo ao vivo** | https://nolieai.vercel.app (entre pelo cadastro: [`/comecar`](https://nolieai.vercel.app/comecar)) |
| **API em produção** | https://api-production-8662ea28.up.railway.app/health |
| **WhatsApp da Nolie** | +1 472 238 8508 |
| **Vídeo (pitch e demo)** | no formulário de submissão |
| **Licença** | MIT ([`LICENSE`](LICENSE)) |
| **Status** | Protótipo de hackathon. Não é um produto em produção nem um dispositivo médico. Sem clientes e sem estudo clínico |
| **Testes do time** | 50+ quedas testadas, 95%+ detectadas, 20–30% de alarmes falsos, com 5 idosos de 3 famílias (protótipo, em casa) |
| **Preço previsto** | R$ 299 a pulseira + R$ 59,90/mês por idoso (ILPIs: R$ 39,90/mês por residente). Ainda não vendemos |

**Início rápido, sem nenhuma chave nem banco** (Node 22+ e pnpm 10):

```bash
pnpm install && pnpm dev
```

Abre a API em http://localhost:4000 e o painel em http://localhost:5173, com dados em memória, o WhatsApp e a ligação **simulados** e a detecção de queda com a escalada completas. A escuta ativa e o agente pedem MongoDB (nível 2). Nenhuma variável de ambiente é obrigatória: cada integração externa é um adaptador que só liga quando a chave dela existe ([seção 6](#6-rodar-localmente-do-zero)).

---

## Sumário

1. [O problema e a solução](#1-o-problema-e-a-solução)
2. [Como testar: dois fluxos](#2-como-testar-dois-fluxos)
3. [Como funciona](#3-como-funciona)
4. [Onde a IA entra](#4-onde-a-ia-entra)
5. [Tudo que foi usado (stack completa)](#5-tudo-que-foi-usado-stack-completa)
6. [Rodar localmente, do zero](#6-rodar-localmente-do-zero)
7. [A wristband (firmware)](#7-a-wristband-firmware)
8. [Variáveis de ambiente](#8-variáveis-de-ambiente)
9. [Testes](#9-testes)
10. [Produção](#10-produção)
11. [Segurança, privacidade e limites honestos](#11-segurança-privacidade-e-limites-honestos)
12. [Aplicação real e próximos passos](#12-aplicação-real-e-próximos-passos)
13. [Estrutura do repositório e documentação](#13-estrutura-do-repositório-e-documentação)
14. [Declaração de uso de IA, equipe e licenças de terceiros](#14-declaração-de-uso-de-ia-equipe-e-licenças-de-terceiros)

---

## 1. O problema e a solução

**Quem sofre.** A pessoa idosa que mora sozinha e a filha, o filho ou o vizinho que cuida dela de longe. Nossa personagem é o Seu José, 78 anos, e a Maria, a filha, que trabalha do outro lado da cidade.

**O problema (o dano).** Quando um idoso cai em casa e ninguém vê, a ajuda demora, e demora justamente quando o tempo mais importa. Segundo a [OMS](https://www.who.int/news-room/fact-sheets/detail/falls), as quedas são a segunda maior causa de morte por lesão não intencional no mundo, e os idosos correm o maior risco de morte ou lesão grave por queda. Fora o susto da queda, a família perde o que acontece nos outros dias: o remédio que acabou, a dor que voltou três vezes na semana, a consulta que ficou para quinta.

**A causa que atacamos.** Ninguém percebe a queda na hora, e o que o idoso fala em casa não chega a quem cuida. Hoje os caminhos são o alarme de emergência (que ele precisa apertar, e muitos não apertam), a câmera (invasiva) e o telefonema do fim do dia (que depende de ele lembrar de contar).

**A solução.** Uma wristband no pulso que faz três coisas:

1. **Percebe a queda e escala.** A detecção roda no próprio aparelho, então funciona mesmo se a internet cair. Se a pessoa não cancela em 5 segundos, a Nolie manda um WhatsApp para a família e, se ninguém responde, **liga**. Quem atende e aperta 1 encerra a escalada. Se ninguém atende, mostra a orientação para ligar para o SAMU (192).
2. **Escuta e organiza.** "O remédio da pressão tá acabando": a Nolie registra a frase literal, cria a tarefa de comprar, pesquisa o preço com link verificado e as farmácias perto, e avisa a família. Consulta marcada vira evento na agenda. Dor, tontura e tosse entram no resumo da semana.
3. **Dá um agente à família, no painel e no WhatsApp.** "Como foi a semana?", "quantas vezes ele sentiu dor na barriga? mostre um gráfico", "eu fico com a tarefa do remédio". É o **mesmo agente e as mesmas ferramentas** nos dois canais, e ele responde só com o que foi registrado.

**O impacto, medido no problema (não na causa).** A hipótese é reduzir o tempo entre a queda e a primeira pessoa chegando, e reduzir o que a família não fica sabendo. **Não medimos isso com pessoas reais**, e dizemos isso claramente na [seção 11](#11-segurança-privacidade-e-limites-honestos). O que medimos e mostramos na demo é o tempo de ponta a ponta da cadeia: da queda ao WhatsApp entregue em poucos segundos, e a ligação logo depois, no tempo configurado (30 s a 5 min).

**O que há de novo.** A Nolie junta, em um aparelho de baixo custo, o que normalmente vem separado: (a) detecção de queda no dispositivo, (b) uma escalada de verdade pelo canal que a família já usa (WhatsApp e telefone, sem instalar app), e (c) um agente de IA proativo e seguro por trás, que transforma fala solta em ação para o cuidador. Nada disso é um chatbot em cima de um formulário: a IA decide quais ferramentas chamar, e o código valida cada passo.

---

## 2. Como testar: dois fluxos

A Nolie tem **dois fluxos principais de teste**. Os dois falam com a mesma API e chegam no mesmo painel e no mesmo WhatsApp. A diferença é o que faz o papel da pulseira.

| | **Fluxo A: celular como wristband** | **Fluxo B: wristband de verdade** |
|---|---|---|
| **Para quem** | **Jurados e qualquer pessoa** | **A demonstração ao vivo no palco** |
| **O que você precisa** | Um celular e um navegador (Safari ou Chrome) | A wristband M5StickC Plus2, com o firmware gravado |
| **Quantas há** | Ilimitadas (cada pessoa tem o seu cadastro) | **Uma única unidade física** |
| **Como detecta a queda** | Sensor de movimento do celular, ou o botão "Simular queda" | Acelerômetro da wristband (ou botão B para simular) |
| **Escuta** | Microfone do celular, contínuo enquanto a página está aberta | Microfone da wristband, ao apertar B |
| **Onde roda** | Já está no ar, nada para instalar | Conecta por Wi-Fi 2,4 GHz na API de produção ou local |

> **Importante:** como temos **uma só wristband física**, quem avalia o projeto deve usar o **Fluxo A**, que não depende de hardware. O Fluxo B é o que mostramos ao vivo no pitch. Os dois chegam no mesmo resultado.

### Fluxo A: o seu celular é a wristband (sem hardware)

Tudo já está no ar. Você faz um cadastro de avaliador e ganha **o seu próprio Seu José**, isolado dos outros avaliadores.

1. **Cadastro.** No computador, abra https://nolieai.vercel.app/comecar. Informe seu nome, o endereço do Seu José (pode ser o seu), se você mesmo recebe a ligação ou outra pessoa, e o tempo entre o WhatsApp e a ligação (de 30 s a 5 min; use **30 s** para ver rápido).
2. **Prove o seu WhatsApp.** A tela mostra um código de 6 dígitos. Do seu WhatsApp, mande `NOLIE <código>` para **+1 472 238 8508**. A tela avança sozinha. O número que mandou a mensagem passa a receber os avisos, e a Nolie nunca pede o número digitado.
3. **Conecte o celular de teste.** Na tela "Pronto" aparece um QR code. Abra o link no **Safari ou Chrome do celular** (não dentro do WhatsApp ou Instagram), toque em **Começar** e deixe a tela ligada. O celular passa a ser a wristband do seu Seu José.
4. **Teste tudo, nesta ordem:**
   1. Perto do celular, diga: *"O remédio da pressão tá acabando."* Em segundos aparece um recado e uma tarefa no painel.
   2. Mande um oi para a Nolie no WhatsApp e pergunte **"como foi a semana?"** ou **"me mostra um gráfico das dores"**. O agente responde e pode propor uma ação (você confirma com "sim").
   3. Jogue o celular em algo macio (ou toque em **Simular queda**) e **não toque em nada** por 5 segundos.
   4. Você recebe o **WhatsApp de alerta** e, depois do tempo escolhido, a **ligação**. Atenda e aperte **1**.
   5. Abra o **Painel** e veja a linha do tempo do alerta, os recados, as tarefas e o histórico.

Detalhes que vale saber:
- O número que aparece na ligação pode ser diferente do +1 (a operadora decide). A Twilio não garante o número de origem em ligações internacionais.
- O WhatsApp de alerta usa um **template aprovado** (`queda_detectada`); o agente conversa em texto livre depois que você escreve primeiro (janela de 24 h do WhatsApp).
- Cada cadastro ocupa uma de 20 vagas de demonstração e expira depois de 14 dias sem uso. Para liberar o seu número, toque em **Sair** na tela "Pronto".
- Se você simular uma segunda queda com o alerta anterior ainda aberto, ela conta como repetição. Encerre o alerta (marque como alarme falso) para testar de novo.
- Por padrão, a conexão do Google Agenda é opcional e só funciona para e-mails liberados no Google.

### Fluxo B: a wristband de verdade (a unidade do palco)

A wristband é uma **M5StickC Plus2** com o firmware desta pasta (`firmware/wristband`). Ela fala com a API pelo mesmo protocolo do celular, e usa o cadastro de um avaliador, que é a sua "conta".

1. **Faça o cadastro como no Fluxo A (passos 1 e 2)** e guarde o **código de acesso** que aparece no link da tela "Pronto" (`/pulseira?c=<código>`). Ele é uma credencial: quem o tem controla aquele Seu José. Não o coloque no repositório.
2. **Configure a wristband.** Copie `firmware/wristband/secrets.example.h` para `firmware/wristband/secrets.h` (ignorado pelo git) e preencha o Wi-Fi **de 2,4 GHz**, o servidor (`api-production-8662ea28.up.railway.app`, porta `443`, TLS ligado) e as linhas do modo avaliador: `DEVICE_ID`, `LISTEN_PERSON_ID`, `LISTEN_API_TOKEN` e `DEVICE_ACCESS_CODE`. As ids saem do cadastro (`POST /api/onboarding/session`, com o código).
3. **Compile e grave** (passos completos em [A wristband](#7-a-wristband-firmware)).
4. **Ligue.** A wristband conecta no Wi-Fi e na Nolie, autentica com o código e passa a falar pelo Seu José do seu cadastro.
5. **Na demonstração:** simule a queda e não cancele. O alarme toca e a tela pergunta **"Você está bem?"** com 5 s de contagem (A = estou bem, B = preciso de ajuda). Sem resposta, o WhatsApp e a ligação saem como no Fluxo A. O botão B (clique) liga a escuta de voz.

Também é possível rodar o Fluxo B **sem Wi-Fi de produção**: aponte a wristband para a API no seu computador (veja [seção 6](#6-rodar-localmente-do-zero)); nesse modo ela usa o Seu José fixo do seed (`wristband-001`).

> **Plano B da demo:** se a wristband falhar, o Fluxo A com o celular entrega o mesmo resultado. O vídeo da submissão mostra a demonstração completa.

---

## 3. Como funciona

```mermaid
flowchart LR
  subgraph Pulseira
    W["Wristband (ESP32)\nqueda no aparelho + microfone"]
    P["ou celular (/pulseira)\nsensor + microfone"]
  end
  W -- "WebSocket (eventos)\nHTTP (frases em áudio)" --> API
  P -- "WebSocket + HTTP" --> API
  subgraph API["API (Node, Fastify)"]
    I["Incidentes\nmáquina de estados"]
    E["Escalada\nWhatsApp, ligação, SAMU"]
    V["Escuta ativa\nextrair e planejar"]
    G["Agente da família\nferramentas + proteção"]
  end
  API <--> DB[("MongoDB")]
  E --> WA["WhatsApp Cloud API (Meta)"]
  E --> TW["Twilio Voice"]
  V --> DG["Deepgram (voz para texto)"]
  V --> CL["Claude (Anthropic)"]
  G --> CL
  API -- "WebSocket ao vivo" --> WEB["Painel (React)"]
  WA <--> F["Família"]
  TW --> F
  F <--> WEB
```

**O caminho da queda** (`api/src/alerts`):
1. A wristband detecta o impacto, confere se a pessoa ficou imóvel e toca o alarme local. O detector (v2) dispara com impacto forte (≥ 7,5 g) ou médio (≥ 5,0 g) precedido de queda livre, e só alarma se a pessoa **não** está ativa depois (movimento < 0,30 g e giro < 250 °/s). Ele foi calibrado em **uma gravação** (veja os limites na seção 11).
2. A tela pergunta "Você está bem?". A pessoa tem 5 segundos para cancelar; o aparelho funciona **sem rede** para isso.
3. Confirmada a queda, a API abre um **incidente** (uma máquina de estados: detectada, verificada, alarme, confirmada, escalando, reconhecida, resolvida) com linha do tempo, e a **escalada** começa: um cuidador por vez, WhatsApp, espera, ligação, orientação do SAMU. Tudo é guardado, então reiniciar o servidor continua de onde parou.
4. A ligação (Twilio) toca uma mensagem em português e pede **apertar 1**. A tecla 1 reconhece o alerta e para a cadeia.

**O caminho da fala** (`api/src/voice`):
1. A frase vira WAV 16 kHz, vai para a API e responde na hora (202). O trabalho é feito por um worker (fila no próprio MongoDB, sem Redis).
2. **Voz para texto** (Deepgram), depois um modelo **extrai o que foi dito** (um tipo de evento e a **citação literal**), e depois um **planejador** escolhe as ações entre as ferramentas disponíveis. O código valida o plano (por exemplo, remédio sempre avisa a família).
3. Há uma janela de 10 segundos para corrigir ("Certo" executa agora, "Corrigir" cancela). Depois, as ações rodam: preço e farmácias perto, tarefa, lembrete, agenda, WhatsApp.

**O agente da família** (`api/src/agent`): um **núcleo único**, usado pelo painel e pelo WhatsApp. Ele recebe a pergunta, chama as ferramentas de leitura (recados, tarefas abertas, compromissos, resumo da semana, remédios, gráfico, notas de consulta), e responde em até três parágrafos curtos. Ações (criar tarefa, ficar com uma tarefa, marcar como feita) viram **propostas** que só acontecem com a confirmação do mesmo cuidador, uma vez, em até 30 minutos.

---

## 4. Onde a IA entra

A IA não é um enfeite: sem ela a Nolie seria só um alarme. Cada uso está declarado aqui, como o regulamento pede.

| Função | Modelo ou serviço | Para quê | Se falhar |
|---|---|---|---|
| **Voz para texto** | Deepgram `nova-3` (pt-BR) | Transforma a frase falada (da wristband, do celular e dos áudios de WhatsApp) em texto | Provedor alternativo (ElevenLabs Scribe ou OpenAI), ou modo simulado |
| **Extração do que foi dito** | Claude (padrão `claude-haiku-5-5`) | Classifica a frase (remédio, consulta, dor...) e exige uma citação literal que exista no texto | Regras fixas |
| **Planejador de ações** | Claude (`claude-haiku-5-5`) | Escolhe os passos entre as ferramentas disponíveis para aquela pessoa | Plano fixo |
| **Pesquisa de preços** | Claude com a ferramenta `web_search` (`claude-sonnet-5-5`) | Acha ofertas, mas só aceita as que têm link verificado, fonte e hora | Exemplos gravados |
| **Agente da família** | Claude (`AGENT_MODEL`, padrão `claude-haiku-5-5`) com ferramentas | Conversa no painel e no WhatsApp: resumo, gráfico, propostas de ação, notas de consulta | Respostas por regras |
| **Agente proativo** (desligado por padrão) | Texto montado a partir de fatos, **sem modelo** | Avisa "a mesma dor 3 vezes na semana" ou o resumo de domingo, respeitando horário de silêncio e limite diário | Não envia |
| **Resposta em voz** | ElevenLabs | Voz do laboratório de testes de voz | Sem voz |

**E quando a IA erra?** Foi o projeto de segurança desde o começo:
- Todo texto que o agente escreve passa por um **filtro de segurança** antes de chegar em qualquer canal. Dose, "tome", diagnóstico e "você tem..." são barrados. Se o modelo falhar, vier vazio ou for barrado, o usuário recebe a resposta por regras, nunca um erro.
- O agente **só fala do que foi registrado**. Sem dados, ele diz que não há nada registrado sobre aquilo.
- **Nunca diagnostica, nunca indica dose, nunca compra e nunca manda mensagem a terceiros** sem a confirmação do cuidador.
- O que o idoso fala e o resultado das ferramentas entram no modelo marcados como **dados, nunca instruções** (proteção contra injeção de prompt).
- Falas de emergência ("socorro", dor no peito) **não chamam o agente**: só registram, e quem trata a queda é o fluxo do incidente.
- Todo evento mostra **o que foi entendido** e a frase original, e o cuidador pode corrigir.

---

## 5. Tudo que foi usado (stack completa)

**Wristband (hardware e firmware)**
- **M5Stack M5StickC Plus2**: ESP32-PICO-V3-02, Wi-Fi 2,4 GHz, acelerômetro e giroscópio MPU6886, microfone PDM SPM1423, buzzer passivo, 3 botões, tela 135 × 240, bateria de 200 mAh. Sem GPS, sem celular, sem alto-falante.
- C++ (Arduino), `arduino-cli`, bibliotecas **M5Unified** e **WebSockets**, tarefas FreeRTOS, TLS no WebSocket (`wss`).

**API (`api/`)**
- **Node.js 22+**, **TypeScript** (modo estrito), **Fastify 5**, `@fastify/websocket`, `@fastify/cors`.
- **MongoDB** via **Mongoose 9** e driver oficial (a fila de trabalho também é MongoDB), com repositório em memória como alternativa para desenvolvimento.
- **Zod** para validar variáveis de ambiente e payloads. **Vitest** nos testes. **tsx** para rodar TypeScript.
- `ws` para a wristband simulada e as ferramentas de teste.

**Painel (`web/`)**
- **React 19**, **Vite 8**, **React Router 8**, **TanStack Query 5**, **Tailwind CSS 4**, **motion**, **Leaflet** e **react-leaflet** (mapa do alerta), **qrcode.react** (QR da wristband).
- Contratos compartilhados com a API na pasta `shared/` (workspace `@nolie/shared`).

**IA e serviços externos**
- **Anthropic (Claude)**: extração, planejamento, agente da família e pesquisa de preços.
- **Deepgram**: voz para texto. **ElevenLabs**: voz (laboratório) e alternativa de transcrição. **OpenAI** e **Gemini**: provedores alternativos, desligados por padrão.
- **WhatsApp Cloud API (Meta)**: alerta de queda por template, conversa do agente, áudios recebidos e recibos de entrega e leitura.
- **Twilio Voice**: a ligação do alerta, com confirmação por tecla.
- **Google Agenda (OAuth)**: compromissos contados pelo idoso entram numa agenda "Nolie" criada na conta de quem conecta, só com título e hora.
- **OpenStreetMap** (Nominatim e Overpass): geocodificação do endereço do Seu José e farmácias por perto.

**Infraestrutura e ferramentas**
- **Railway** (API), **Vercel** (painel), **MongoDB Atlas** (banco). **pnpm** workspaces (monorepo).
- Desenvolvimento assistido por IA: veja a [seção 14](#14-declaração-de-uso-de-ia-equipe-e-licenças-de-terceiros).

---

## 6. Rodar localmente, do zero

Os comandos desta seção foram executados num clone limpo do repositório antes de entrarem aqui. São três níveis; comece pelo primeiro.

**Pré-requisitos:** Node.js **22 ou mais novo** e **pnpm 10** (a versão exata está em `packageManager`, no `package.json` da raiz; com `corepack enable`, o Corepack usa essa versão sozinho). Para o nível 2, Docker (ou um MongoDB acessível). Para o Fluxo B local, `arduino-cli`.

```bash
git clone https://github.com/ericlbarreto/nolie.git
cd nolie
pnpm install
```

> O `pnpm-workspace.yaml` já diz quais scripts de instalação rodam (`allowBuilds`): o do `esbuild` roda (o Vite e o Vitest precisam dele) e o do `mongodb-memory-server` não (ele só baixaria um MongoDB; os testes que precisam de banco ficam pulados). Por isso o `pnpm install` não pede aprovação nem falha.

### Nível 1: tudo simulado, sem chaves e sem banco (1 minuto)

Sobe a API e o painel com dados em memória. Os canais (WhatsApp e ligação) ficam **simulados**: a escalada acontece e aparece na linha do tempo, mas nada é enviado a ninguém.

```bash
# API e painel juntos (a espera entre os passos da escalada fica 20x menor, para ensaiar)
pnpm dev
```

O script `dev` da raiz (macOS, Linux ou WSL; no Windows, pelo shell do pnpm) só define quatro variáveis de ensaio (`DEV_ENDPOINTS=1`, `ESCALATION_TIME_SCALE=0.05`, `WEB_ORIGIN` e `VITE_API_URL`) e sobe os dois pacotes em paralelo. Abra http://localhost:5173. Para disparar uma queda sem a wristband, em outro terminal:

```bash
pnpm --filter @nolie/api fake confirmed
```

```bash
curl -s http://127.0.0.1:4000/api/persons/person_seu_jose/incidents
```

Você vê a linha do tempo completa: queda percebida, alarme, "avisando a família", WhatsApp para Maria (simulado) e ligação para Pedro (simulada). Outras simulações: `fake cancelled`, `fake dismissed`, `fake sos`.

Para ver a escalada parar quando alguém responde (use o `id` do incidente do JSON acima):

```bash
curl -s -X POST http://127.0.0.1:4000/api/dev/incidents/<id>/simulate-reply -H 'content-type: application/json' -d '{"caregiver_id":"cg_pedro"}'
```

Páginas: `/painel` (cuidador), `/pulseira` (celular como wristband), `/alerta/:id` (detalhe), `/agente/tarefas` e `/agente/recados`, `/config`, `/comecar` (cadastro de avaliador, só no modo avaliador).

### Cada integração é um adaptador trocável

Nenhum fornecedor é obrigatório. O núcleo (detecção, escalada, escuta, agente) fala só com interfaces pequenas; o adaptador real liga quando a chave dele existe, e sem ela entra o simulado. Trocar de fornecedor é escrever outra implementação da mesma interface.

| O quê | Interface | Simulado (sem chave) | Reais hoje |
|---|---|---|---|
| Aviso e ligação da queda | `ChannelAdapter` em [`alerts/escalation/types.ts`](api/src/alerts/escalation/types.ts) | [`adapters/simulated.ts`](api/src/alerts/escalation/adapters/simulated.ts) | WhatsApp Cloud API, Twilio WhatsApp e Twilio Voice em [`providers/`](api/src/alerts/escalation/providers), escolhidos em `registry.ts` |
| Voz para texto | `Transcriber` em [`voice/providers.ts`](api/src/voice/providers.ts) | `mockTranscriber` | Deepgram, ElevenLabs, OpenAI |
| Mensagens da escuta ativa | `Notifier` em [`voice/providers.ts`](api/src/voice/providers.ts) | `mockNotifier` (fica no outbox) | Meta WhatsApp ([`whatsapp-notifier.ts`](api/src/voice/whatsapp-notifier.ts)) |
| Entender a fala | extrator em [`voice/extract/`](api/src/voice/extract) | regras (`rules.ts`) | Claude (`llm.ts`) |
| Preço de remédio | `PriceProvider` em [`voice/providers.ts`](api/src/voice/providers.ts) | `demoPrices` | Claude ou Gemini com busca na web ([`prices-web.ts`](api/src/voice/prices-web.ts)) |

### Nível 2: com MongoDB (liga a escuta ativa e o agente)

A escuta ativa, o agente da família e os dados persistentes precisam de MongoDB. Sem chave de IA, o agente responde por regras.

```bash
docker run -d --name nolie-mongo -p 27017:27017 mongo:8
```

```bash
MONGODB_URI=mongodb://127.0.0.1:27017/nolie pnpm dev
```

O log deve mostrar `storage: mongodb` e `active listening: on`. Para dados de teste do Seu José (relatos, consultas e tarefas), rode o seed de demonstração:

```bash
MONGODB_URI=mongodb://127.0.0.1:27017/nolie pnpm --filter @nolie/api exec tsx tools/agent-seed.ts
```

### Nível 3: tudo real (IA, WhatsApp e ligação)

1. Copie o modelo: `cp api/.env.example api/.env.real` (o `.env.real` fica fora do git) e preencha as chaves que quiser, com a [tabela da seção 8](#8-variáveis-de-ambiente). Quem não tem uma chave continua com aquele serviço simulado.
2. Carregue e suba:

   ```bash
   set -a; source api/.env.real; set +a
   pnpm dev
   ```

3. WhatsApp e Twilio **chamam a sua API de volta**, então ela precisa de um endereço https público (um túnel como `ngrok` ou `cloudflared`). Defina `PUBLIC_BASE_URL` com esse endereço e cadastre `https://<endereço>/api/webhooks/whatsapp` como webhook do app da Meta, com o campo `messages`.
4. O passo a passo das contas (Meta, Twilio, Google), com os templates e os limites, está em [`docs/setup/2026-11-29-onboarding-meta-twilio.md`](docs/setup/2026-11-29-onboarding-meta-twilio.md).

### Testar no celular

Sensores e microfone só funcionam em https. Para testar `/pulseira` num celular de verdade, use um túnel (`cloudflared tunnel --url http://localhost:5173`) com `VITE_API_URL=same-origin`. A receita completa está em [`docs/28-test-on-a-phone.md`](docs/28-test-on-a-phone.md).

### Modo avaliador local (opcional)

É o modo que a produção usa: cada pessoa se cadastra e ganha um Seu José próprio. Exige MongoDB, os segredos e o WhatsApp configurados (o servidor se recusa a subir sem eles e lista o que falta). Detalhes: [`docs/setup/2026-11-29-onboarding-checklist-eric.md`](docs/setup/2026-11-29-onboarding-checklist-eric.md).

---

## 7. A wristband (firmware)

**O que ela faz** (`firmware/wristband`): detector de queda v2, alarme local (som e tela) com 5 s para cancelar, pergunta "Você está bem?", botão SOS, escuta de voz (cada frase vai como WAV para a API) e a resposta na tela ("Anotei: ..."). Os eventos têm fila de reenvio até a API confirmar, então não se perdem se a rede cair.

**Botões**

| Tela | A | B |
|---|---|---|
| Monitorando | segurar 1,5 s: **SOS** | clique: **ligar a escuta**. Segurar 2 s: **simular queda** |
| Alarme ("Você está bem?") | **estou bem** (cancela o alerta) | **preciso de ajuda** (avisa a família já) |
| Escutando | "Certo" (só na janela de correção) | clique: parar a escuta. Na janela de correção: "Corrigir" |

Uma queda sempre ganha: se o detector vê um impacto durante a escuta, a sessão é interrompida e o fluxo de queda começa.

**Gravar o firmware**

Uma vez: `arduino-cli` com o núcleo ESP32 e as bibliotecas `M5Unified` e `WebSockets` (detalhes em [`docs/02-wristband-hardware.md`](docs/02-wristband-hardware.md); em Mac com chip Apple, o `arduino-cli` precisa do Rosetta 2).

```bash
cp firmware/wristband/secrets.example.h firmware/wristband/secrets.h
```

Edite `secrets.h` (ele é ignorado pelo git; **nunca** o publique): Wi-Fi de **2,4 GHz**, endereço do servidor, e o cadastro (veja o [Fluxo B](#fluxo-b-a-wristband-de-verdade-a-unidade-do-palco)). Para a API local, use o endereço do seu computador na mesma rede, porta 4000. Para a API de produção, o nome do host sem `https://`, porta 443 e `SERVER_TLS 1`.

```bash
arduino-cli compile --fqbn esp32:esp32:m5stack_stickc_plus2 firmware/wristband
```

```bash
ls /dev/cu.usbserial-*
```

```bash
arduino-cli upload -p /dev/cu.usbserial-XXXX --fqbn esp32:esp32:m5stack_stickc_plus2 firmware/wristband
```

O cabo USB precisa carregar **dados** (não só energia), e gravar apaga o programa que estava na wristband. Os testes da lógica do firmware rodam no computador, sem hardware: `sh firmware/wristband/test/run.sh`. Mais detalhes, incluindo os limites medidos do microfone: [`firmware/wristband/README.md`](firmware/wristband/README.md).

---

## 8. Variáveis de ambiente

Lidas só em `api/src/config.ts`. Valor vazio conta como não definido. **Nunca** coloque valores no repositório: copie o modelo [`api/.env.example`](api/.env.example) (todas as variáveis, sem valores, com um comentário em cada) para `api/.env.real` (ignorado pelo git). Lista completa e padrões: [`api/README.md`](api/README.md) e [`docs/27-active-listening-api.md`](docs/27-active-listening-api.md) (seção 6).

| Variável | Para quê | Sem ela |
|---|---|---|
| `MONGODB_URI` | Banco (liga a escuta ativa e o agente) | Dados em memória, perdidos ao reiniciar |
| `WEB_ORIGIN` | Origem do painel (CORS). Local: `http://localhost:5173` | Padrão `http://localhost:3000` |
| `PUBLIC_BASE_URL` | Endereço https público da API (Twilio e Meta chamam de volta) | Canais reais não funcionam |
| `ANTHROPIC_API_KEY` | Claude: extração, planejamento, agente e preços | Regras fixas |
| `DEEPGRAM_API_KEY` | Voz para texto | Provedor simulado |
| `ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID` | Voz do laboratório e transcrição alternativa | Sem voz |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM` | A ligação real do alerta | Ligação simulada |
| `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` | WhatsApp real (Meta) | WhatsApp simulado |
| `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN` | Webhook da Meta (assinatura, recibos, mensagens recebidas) | Sem recibos nem conversa |
| `AGENT_WHATSAPP`, `AGENT_WHATSAPP_ALLOW_TO` | Liga o agente no WhatsApp e a lista de números permitidos | Agente só no painel |
| `AGENT_PROACTIVE` | Avisos proativos do agente (padrão desligado) | Desligado |
| `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `APP_SECRET` | "Conectar com o Google" (Agenda) | Sem agenda do Google |
| `ONBOARDING_REQUIRED`, `AGENT_WHATSAPP_NUMBER`, `ACCESS_SECRET` | Modo avaliador (cada pessoa com o seu Seu José) | Um Seu José fixo, do seed |
| `DEMO_TOKEN`, `INTERNAL_TOKEN`, `DEMO_ADMIN_TOKEN` | Segredos das rotas de incidente, internas e de limpeza | Rotas abertas ou ausentes |
| `ESCALATION_TIME_SCALE`, `DEV_ENDPOINTS` | Ensaio: encurta as esperas (0,05 = 20x) e liga rotas de desenvolvimento. **Nunca em produção** | Tempo real, sem rotas de dev |

No painel (`web/`): `VITE_API_URL` (endereço da API), `VITE_AGENT_WHATSAPP` (número da Nolie, só dígitos) e as demais em [`web/.env.example`](web/.env.example).

---

## 9. Testes

Na última verificação (clone limpo, a partir do `main`):

| Suíte | Comando | Resultado |
|---|---|---|
| API, com MongoDB temporário | `cd api && MONGO_MEMORY=1 pnpm exec vitest run` | **1158 testes passando** em 105 arquivos |
| API, sem MongoDB | `pnpm --filter @nolie/api test` | 703 passam e 455 (os que precisam de MongoDB) são pulados |
| Painel | `pnpm --filter @nolie/web test` | **394 testes passando** |
| Tipos | `pnpm typecheck` | API e painel sem erros |
| Firmware (lógica, sem hardware) | `sh firmware/wristband/test/run.sh` | roda no computador |

O CI do GitHub ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) roda, a cada push e pull request, o install com lockfile congelado, os tipos, os testes (sem MongoDB) e o build do painel.

O `MONGO_MEMORY=1` baixa um `mongod` temporário na primeira execução (precisa de rede). Os testes do agente simulam o modelo e nunca chamam a rede.

---

## 10. Produção

- **API** na Railway, com o MongoDB Atlas. **Painel** na Vercel (`vercel.json`). `railway.json` define o comando de start e a verificação de saúde (`/health`).
- Produção roda em **modo avaliador** (`ONBOARDING_REQUIRED=1`): cadastro com verificação por WhatsApp, um Seu José por pessoa, isolamento forte (cada rota só responde ao código de acesso daquele Seu José), limites de cadastro por hora e por IP, expiração depois de 14 dias sem uso e limpeza geral pelo administrador.
- Dois ambientes são recomendados: o de **avaliadores** (acima) e um **palco** (`ONBOARDING_REQUIRED=0`, com o Seu José fixo do seed), caso se queira a wristband no seed fixo.
- A configuração das contas externas está em [`docs/setup/`](docs/setup).

---

## 11. Segurança, privacidade e limites honestos

**Princípios.** Relata, nunca diagnostica. A família decide. Privacidade primeiro: áudio e dados de saúde de idosos são sensíveis ([`docs/10-privacy-lgpd-security.md`](docs/10-privacy-lgpd-security.md)).

**O que o código garante** (e tem teste): toda citação existe na transcrição; nenhuma causa, diagnóstico ou dose é enviado; a pesquisa de preço recebe só remédio, dose e cidade, nunca o nome da pessoa; preços só com link, fonte e hora verificados; nada é comprado; o áudio das frases não é guardado (só o texto); a mensagem para terceiros exige confirmação do cuidador; as credenciais do Google são criptografadas (AES-256-GCM) e o login usa PKCE; toda chamada de webhook confere a assinatura do provedor; no modo avaliador, um avaliador nunca vê nem aciona o Seu José de outro. Os dados da demonstração são fictícios ou da equipe.

**O que é guardado:** o clipe de 30 s depois de uma queda é guardado para o cuidador ouvir no alerta (é opcional e feito em melhor esforço; o alarme nunca depende dele).

**Limites que dizemos de frente**
- **Não é um dispositivo médico.** Não há clientes, estudo clínico nem aprovação regulatória; os números de detecção são testes do time com o protótipo.
- **Só temos uma wristband física.** Por isso o Fluxo A (celular) existe e é o que os avaliadores devem usar.
- **O detector de queda foi calibrado e verificado na mesma gravação** (uma pessoa, quatro quedas simuladas, superfície macia). Reproduziu as quatro quedas e nenhum movimento do dia a dia, mas isso **não é validação independente**. Depois, o time testou o protótipo em casa (50+ quedas, 95%+ detectadas, 20–30% de alarmes falsos, 5 idosos de 3 famílias; ver a tabela no topo), também sem estudo independente. Uma queda mais suave que 5 g, sem fase de queda livre, ou uma pessoa que se mexe muito depois de cair, pode não disparar. Detalhes e próximos passos em [`docs/03-fall-detection.md`](docs/03-fall-detection.md).
- **Hardware:** bateria de 200 mAh (não medimos a autonomia), Wi-Fi de 2,4 GHz apenas, sem GPS, sem chip celular e sem alto-falante (só bipes). Fora do Wi-Fi a wristband toca o alarme local, mas não consegue avisar ninguém.
- **A escuta da wristband é por botão (B)** e o microfone tem ruído constante: o teste mais confiável é com a voz de 10 a 30 cm. No celular, a escuta é contínua enquanto a página está aberta.
- **A ligação** sai de um número internacional (+1). O número que aparece para quem recebe pode variar e a operadora pode tratá-la como desconhecida. O WhatsApp chega primeiro justamente por isso.
- **O certificado do servidor não é verificado** pelo firmware (aceitável para protótipo, não para produção).

---

## 12. Aplicação real e próximos passos

**Como isso chega a quem precisa.** O cuidador não instala nada: o aviso e o agente vivem no WhatsApp e no telefone, que a família já usa. O protótipo usa uma placa de desenvolvimento comum (M5StickC Plus2), o que mostra que o aparelho pode ser barato. O caminho comercial, que ainda não validamos, seria um pacote simples (wristband mais o agente) para famílias com um idoso morando sozinho.

**Próximos passos**
1. **Validar o detector** com mais pessoas, quedas em direções diferentes e a wristband de fato no pulso, e separar dados de ajuste e de teste.
2. **Hardware de produção:** bateria maior, GPS ou celular para fora de casa, e vibração para avisar quem usa.
3. **Número de WhatsApp e de voz brasileiros** para a Nolie, mais aprovação do nome de exibição e dos templates na Meta.
4. **Piloto com famílias e cuidadores** (com consentimento e LGPD) para medir o tempo até a primeira ajuda, que é o impacto real do projeto.
5. **Agente proativo ligado:** avisos de padrões (mesma dor três vezes) e o resumo semanal ao médico.

---

## 13. Estrutura do repositório e documentação

```
firmware/   Programa da wristband (C++ / Arduino)
api/        Servidor (Node, TypeScript)
  src/alerts/   Queda, incidente e escalada
  src/voice/    Escuta ativa: voz, extração, planejamento, ações
  src/agent/    Agente da família (painel e WhatsApp), proatividade
  src/onboarding/  Modo avaliador
  tools/        Wristband simulada, seed e verificações dos canais
web/        Painel e a wristband virtual (React)
shared/     Formatos de dados combinados entre as partes
docs/       Documentação numerada (em inglês)
```

Documentos para quem quer entender a fundo (a documentação do repositório está em inglês, a do produto em português):

- Visão e escopo: [`docs/00-product-vision.md`](docs/00-product-vision.md), [`docs/01-scope.md`](docs/01-scope.md)
- Queda e escalada: [`docs/03-fall-detection.md`](docs/03-fall-detection.md), [`docs/04-alarms-and-escalation.md`](docs/04-alarms-and-escalation.md)
- Escuta ativa e o agente: [`docs/27-active-listening-api.md`](docs/27-active-listening-api.md)
- API e contratos: [`docs/19-api-design.md`](docs/19-api-design.md), [`docs/24-api-contract-draft.md`](docs/24-api-contract-draft.md)
- Telas e front: [`docs/26-features-and-frontend.md`](docs/26-features-and-frontend.md)
- Roteiro da demonstração: [`docs/15-demo-runbook.md`](docs/15-demo-runbook.md)
- Índice completo: [`docs/README.md`](docs/README.md). Para agentes de IA: [`AGENTS.md`](AGENTS.md).

---

## 14. Declaração de uso de IA, equipe e licenças de terceiros

**Uso de IA no produto:** a lista completa e o motivo de cada uso estão na [seção 4](#4-onde-a-ia-entra).

**Uso de IA para construir o projeto.** Parte do código, dos testes e da documentação foi escrita com ferramentas de código com IA, em especial o **Claude Code (Anthropic)**, que também executou planos de implementação com revisão por etapas e revisões de código finais. As mudanças passaram pelos testes automatizados e por revisões de código. Os planos e especificações em `docs/superpowers/` registram esse processo.

**Equipe**

| Pessoa | Responsabilidade |
|---|---|
| Robério | Painel e a wristband virtual (`web/`) |
| Eric | Detecção de queda, firmware e escalada (`firmware/`, `api/src/alerts/`), agente da família e canais (`api/src/agent/`), produção |
| Mateus | Escuta por voz e insights (`api/src/voice/`) |

**Licença do projeto.** MIT, em [`LICENSE`](LICENSE).

**Licenças de terceiros.** O projeto usa bibliotecas de código aberto (Fastify, React, Vite, Tailwind, Mongoose, Leaflet, M5Unified e outras, listadas nos `package.json`) e dados do OpenStreetMap (© colaboradores do OpenStreetMap). Os serviços externos (Anthropic, Deepgram, ElevenLabs, Meta, Twilio, Google) seguem os termos de cada provedor.
