# Modo avaliador: configuração completa de Meta WhatsApp, Twilio e Google (para o Eric)

Data: 2026-11-29. Este documento é autocontido: não exige conhecer a feature. A versão curta (checklist) está em `docs/setup/2026-11-29-onboarding-checklist-eric.md`; este relatório inclui tudo dela, com o passo a passo. Nenhum segredo vai neste arquivo nem no repositório: os valores vão só nas variáveis de ambiente do servidor, e para o Robério por canal seguro.

Onde algo do console da Meta, da Twilio ou do Google puder ter mudado de nome ou de lugar, está escrito **confirmar no console**. Não trate esses passos como definitivos.

## 1. O que a feature faz e por quê

Avaliadores do produto vão testar a Nolie sozinhos, cada um na sua casa, possivelmente ao mesmo tempo, sem a pulseira física. Cada avaliador:

1. Abre o site, entra em "Entrar na plataforma" e preenche um cadastro curto (nome, quem é avisado numa queda, endereço do Seu José).
2. A tela mostra um código de 6 dígitos e o botão "Confirmar pelo WhatsApp", que abre o WhatsApp no número da Nolie com a mensagem `NOLIE 482913` já digitada. O avaliador só aperta enviar.
3. O servidor recebe essa mensagem no webhook do WhatsApp, acha o código pendente e liga o cadastro ao número de quem mandou. Isso prova que o número é dele. A tela dele avança sozinha.
4. Ele ganha o próprio Seu José (idoso de demonstração, com remédios e médicos de exemplo), isolado dos de todos os outros avaliadores. Cada Seu José novo já chega com **uma semana sintética**: ontem, uma queda já resolvida (encerrada pelo próprio avaliador no fim da contagem, antes de qualquer aviso: nenhuma mensagem nem ligação foi enviada por ela) e um recado de consulta, um de remédio e um de saúde; nos dias anteriores, mais recados. Assim o Painel e os Insights já abrem preenchidos. A semana é **igual para todo avaliador** (mesmos textos, com as datas contadas a partir do dia do cadastro), mas cada um tem os próprios registros, e ela é apagada junto com o Seu José. O rodapé "Dados sintéticos. Não substitui o 192." cobre esses dados. O Seu José dura até o avaliador tocar em "Sair", até ficar `DEMO_TTL_DAYS` dias sem uso (expiração) ou até a limpeza do administrador (seção 10.1).
5. O celular dele faz o papel da pulseira (QR/link na tela "Pronto"). Ele simula uma queda e recebe de verdade: WhatsApp com o alerta, ligação, recados do agente, e pode conversar com o agente pelo WhatsApp.

Pontos importantes para quem configura:

- **Quem verifica é o avaliador, enviando a mensagem.** A Nolie não manda código nenhum, então **não existe template de autenticação** a criar. A mensagem do avaliador também abre a janela de 24 h do WhatsApp, o que permite responder e mandar o alerta de queda com botões sem template.
- **Só o dono verificado recebe WhatsApp.** Qualquer outra pessoa do cadastro (a "outra pessoa" que recebe a ligação) só recebe ligação, nunca WhatsApp.
- **Exige número próprio de WhatsApp na Meta** (não o número de teste da Meta, que só fala com números pré-cadastrados) e **Twilio fora do trial**.
- **Limite diário por Seu José:** 200 mensagens de WhatsApp e 20 ligações por dia de São Paulo (veja a seção 10).

## 2. Ordem de trabalho

O que demora mais para aprovar vem primeiro. Comece hoje pela seção 3.

1. Meta: verificação do negócio, número próprio, pagamento (seção 3).
2. Meta: templates (seção 4). Peça logo que o número existir.
3. Meta: webhook e token (seção 5).
4. Twilio (seção 6).
5. Google (seção 7).
6. Variáveis de ambiente e deploy (seções 8 e 9).
7. Roteiro de teste (seção 11).

## 3. Meta: número próprio na WABA

- [ ] Conta Meta Business com a **verificação do negócio** concluída (a etapa mais lenta).
- [ ] Um **número próprio**, que não esteja em uso no app WhatsApp, cadastrado na WABA: registro, PIN de duas etapas e **nome exibido** aprovado. Não use o número de teste da Meta.
- [ ] **Forma de pagamento** cadastrada na WABA (sem ela os templates não saem; confirmar no console).
- [ ] App da Meta em modo **Live** e **inscrito na WABA**.
- [ ] **Token permanente** de um System User com acesso à WABA e as permissões `whatsapp_business_messaging` e `whatsapp_business_management`. Vira `WHATSAPP_ACCESS_TOKEN`.
- [ ] Anotar:
  - **Phone number id** → `WHATSAPP_PHONE_NUMBER_ID`.
  - **WABA id** → `WHATSAPP_BUSINESS_ACCOUNT_ID` (usado só pelo script que cria templates; não é variável do servidor).
  - O número em formato internacional, só dígitos → `AGENT_WHATSAPP_NUMBER` (vira o link `wa.me` que o avaliador abre).
  - O **app secret** do app da Meta → `WHATSAPP_APP_SECRET`.

## 4. Meta: templates

Todos com idioma **pt_BR**. Template só é usado **fora da janela de 24 h**. Dentro da janela, o código manda mensagem livre (e, no alerta de queda, botões de resposta), sem template. Como o avaliador acabou de mandar `NOLIE <código>`, nos testes normais a janela está aberta; os templates cobrem o dia seguinte em diante.

O código usa três templates (nomes em `api/src/alerts/escalation/providers/whatsapp-message.ts`, `api/src/agent/proactive/engine.ts`, `api/src/agent/clarify/engine.ts`):

| Nome | Categoria | Idioma | Variáveis | Quem cria | Status |
|---|---|---|---|---|---|
| `queda_detectada` (padrão de `WHATSAPP_TEMPLATE_FALL`) | Utility (sugerida) | pt_BR | `{{1}}` nome, `{{2}}` local, `{{3}}` hora | à mão, no Gerenciador do WhatsApp | **PENDENTE: texto do corpo a combinar com o Robério** |
| `agente_novidade` | Utility | pt_BR | `{{1}}` | script `agent-templates` | texto definido no código |
| `agente_pergunta` | Utility | pt_BR | `{{1}}` | script `agent-templates` | texto definido no código |

### 4.1 `queda_detectada` (alerta de queda)

**PENDENTE: o texto exato do corpo ainda não foi definido.** O código não guarda o texto (ele só envia as três variáveis). Combine com o Robério antes de submeter à Meta; depois de aprovado, o texto não muda sem nova aprovação.

Regras para o texto:

- Só **corpo**: sem cabeçalho, sem rodapé, **sem botões** no template.
- As variáveis `{{1}}`, `{{2}}` e `{{3}}` têm que aparecer **nessa ordem**: `{{1}}` = nome da pessoa (Seu José), `{{2}}` = local (texto, com o link do mapa quando existe), `{{3}}` = hora no formato HH:MM, horário de São Paulo.
- A mensagem deve dizer que a pessoa pode ter caído naquele local e hora e pedir para verificar.
- A Meta pede um exemplo para cada variável ao submeter (confirmar no console).

**Sobre os botões:** os botões "Estou indo", "Alarme falso" e "Já foi resolvido" **não fazem parte do template**. Eles são uma mensagem interativa que o código manda sozinho quando o avaliador escreveu para o número da Nolie nas últimas 23 h 30. Fora desse prazo, o código manda o template `queda_detectada` (sem botões). Se a Meta aceitar os botões e recusar depois por janela fechada (erro 131047 no webhook de status), o código reenvia como template automaticamente.

### 4.2 `agente_novidade` e `agente_pergunta` (mensagens do agente fora da janela)

Não escreva à mão: o script cria os dois com o texto certo, categoria Utility, pt_BR, uma variável `{{1}}` em cada.

```
# ensaio: só mostra o que enviaria, não chama a Meta
pnpm --filter @nolie/api agent-templates

# cria de verdade (os templates ficam aguardando aprovação)
WHATSAPP_ACCESS_TOKEN=<token> WHATSAPP_BUSINESS_ACCOUNT_ID=<waba id> pnpm --filter @nolie/api agent-templates --create
```

Textos que o script submete:

- `agente_novidade`: `Nolie informa: {{1}} Se quiser, responda esta mensagem para conversar com o agente.` (exemplo enviado à Meta: "Seu José falou de dor 3 vezes nesta semana.")
- `agente_pergunta`: `Nolie precisa conferir uma coisa: {{1}} Responda esta mensagem.` (exemplo: uma pergunta de conferência de remédio)

Códigos de saída do script: 0 ok, 1 a Meta recusou ou não respondeu, 2 `--create` sem as credenciais.

### 4.3 Outros templates que o código conhece

`WHATSAPP_TEMPLATE_SYMPTOM` (padrão `sintoma_detectado`) e `WHATSAPP_TEMPLATE_WEEKLY` (padrão `resumo_semanal`) são das rotas internas de notificação (`/api/internal/notifications/*`), que **ficam desligadas no modo avaliador**. Não precisa criá-los para esta entrega.

### 4.4 Aprovação

Espere o status **Aprovado** dos três no Gerenciador do WhatsApp (de minutos a dias). Sem `queda_detectada` aprovado, o alerta de queda **fora da janela de 24 h** falha (dentro da janela sai pelos botões).

## 5. Meta: webhook

- **URL de callback:** `https://<api>/api/webhooks/whatsapp` (`<api>` é o endereço público da API, o mesmo de `PUBLIC_BASE_URL`).
- **Verify token:** um valor que você escolhe, mínimo 8 caracteres. Vira `WHATSAPP_VERIFY_TOKEN`. A Meta chama a URL uma vez com `hub.verify_token` ao salvar; a API só responde se for igual.
- **Campo assinado (subscribe):** **`messages`**. É ele que entrega as mensagens do avaliador (inclusive o `NOLIE <código>`) e os recibos de entrega/leitura.
- **Assinatura:** toda chamada POST vem com `X-Hub-Signature-256`, calculada com o app secret. A API **recusa com 403 "invalid signature"** qualquer chamada sem assinatura válida. Por isso `WHATSAPP_APP_SECRET` tem que ser o app secret do **mesmo app** que envia o webhook. Se `WHATSAPP_APP_SECRET` ou `WHATSAPP_VERIFY_TOKEN` faltarem, o webhook **não é registrado** e a API loga qual está faltando.
- O app pode ser compartilhado com outro número: a API só responde mensagens que chegaram no `WHATSAPP_PHONE_NUMBER_ID` configurado.
- Confirmar no console: onde se assina o campo (Configuração do WhatsApp > Webhooks) e se o número está inscrito no app.

## 6. Twilio (ligação de queda)

- [ ] Conta **fora do trial** (upgrade com cartão) e **saldo** carregado. O trial toca um aviso antes da ligação e só liga para números verificados; além disso, o proxy do trial chama o script da ligação sem assinatura (é para isso que existe `TWILIO_ALLOW_UNSIGNED`, que **não pode** ser usado no modo avaliador).
- [ ] **Geo Permissions** de Voice: **só Brasil** habilitado, **todos os outros países desligados** (confirmar no console onde fica). Sem Brasil a ligação para celular brasileiro é bloqueada. Os outros países desligados são proteção contra fraude de tarifa: a API liga para qualquer número que o avaliador digitar (a "outra pessoa" do cadastro, os familiares que ele adicionar), e um número internacional caro custaria caro mesmo com o limite de 20 ligações por dia por Seu José.
- [ ] **Comprar um número** que faça ligações. Número dos EUA é o caminho rápido; número brasileiro exige bundle regulatório (demora). Vira `TWILIO_FROM`, formato internacional (`+1...`).
- [ ] Anotar `TWILIO_ACCOUNT_SID` e `TWILIO_AUTH_TOKEN`.
- [ ] `TWILIO_CALLS=on` para ligar de verdade (`off` mantém a etapa "Ligando para..." na tela mas não disca; usado para economizar cota).
- [ ] `PUBLIC_BASE_URL`: https, sem barra no final. Ela é a base dos webhooks.

### 6.1 Webhooks da Twilio: nada a configurar à mão

A API monta os endereços sozinha, a partir de `PUBLIC_BASE_URL`, e os passa à Twilio **em cada ligação** (não se configura URL no console do número). O que a API expõe:

| Endereço | Para quê |
|---|---|
| `POST /api/webhooks/twilio/voice/twiml` | A Twilio busca aqui o roteiro da ligação (o que falar). |
| `POST /api/webhooks/twilio/voice/gather` | Recebe a tecla apertada pela pessoa. |
| `POST /api/webhooks/twilio/voice/status` | Estado da ligação (completou, não atendeu, falhou). |
| `POST /api/webhooks/twilio/whatsapp/status` | Estado de WhatsApp enviado pela Twilio (só se `TWILIO_WHATSAPP_FROM` estiver definido; no modo avaliador o WhatsApp vai pela Meta). |

### 6.2 Validação de assinatura

Todos esses endereços validam o cabeçalho `X-Twilio-Signature` com o `TWILIO_AUTH_TOKEN` e respondem **403 "invalid signature"** se não bater. A assinatura é calculada sobre a URL completa, então `PUBLIC_BASE_URL` tem que ser exatamente o endereço público (https, sem barra final) que a Twilio enxerga; se houver diferença (por exemplo `http` atrás de proxy), a assinatura não confere e a ligação não avança.

`TWILIO_ALLOW_UNSIGNED=1` faz a API aceitar chamadas **sem** assinatura. É só para conta trial em desenvolvimento. **No modo avaliador o servidor se recusa a subir com `TWILIO_ALLOW_UNSIGNED=1`.** Deixe `0` (é o padrão).

## 7. Google (Agenda)

- [ ] No Google Cloud, um cliente **OAuth (aplicativo Web)** com a URI de redirecionamento exata: `https://<api>/api/voice/oauth/google/callback`.
- [ ] **Escopos no modo avaliador:** só `openid`, `email` e `calendar.app.created` (modo `app_calendar`: a Nolie cria uma agenda "Nolie" própria na conta do avaliador e não vê as outras). O modo `primary` (`calendar.events`, agenda principal) é **recusado** pela API no modo avaliador (`mode_not_allowed`), e a agenda compartilhada da equipe (`GOOGLE_CALENDAR_ID`) não vale para os Seu José de demonstração.
- [ ] Tela de consentimento em modo **Testing**: só conectam os e-mails listados em "Usuários de teste", com limite de **100** (confirmar no console). Opções: (a) adicionar o e-mail de cada avaliador antes do teste dele; (b) publicar o app (o escopo de Agenda pode pedir verificação do Google, que demora). **Decisão pendente:** defina o caminho e avise o Robério. **Atualização 2026-12-01:** o Google Agenda virou o último passo obrigatório do cadastro (`/comecar/agenda`, logo depois do WhatsApp); sem a agenda conectada, nem "Pronto" nem a plataforma abrem. O redirect `<api>/api/voice/oauth/google/callback` de cada ambiente (produção e `http://localhost:4000` para testar local) precisa estar cadastrado no cliente OAuth.
- [ ] Valores: `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET` e `APP_SECRET` (16 caracteres ou mais; guarda a autorização do Google com segurança).

## 8. Variáveis de ambiente

Valores abaixo são exemplos com marcadores. **Não coloque segredo real aqui nem no repositório.** Padrões e nomes conferidos contra `api/src/config.ts`.

### 8.1 Novas do modo avaliador

```
ONBOARDING_REQUIRED=1                     # liga o modo avaliador (padrão 0)
AGENT_WHATSAPP_NUMBER=5511912345678       # número da Nolie, só dígitos (com ou sem +); obrigatório no modo
ACCESS_SECRET=<saída de: openssl rand -base64 48>   # mínimo 32 caracteres; obrigatório no modo
DEMO_MAX_ACTIVE=20                        # Seu José de demonstração ativos ao mesmo tempo (padrão 20)
DEMO_TTL_DAYS=14                          # dias sem uso até o Seu José expirar E validade dos links .ics por WhatsApp (padrão 14, mínimo 1)
SIGNUPS_PER_HOUR=30                       # cadastros CONFIRMADOS por hora, no total (padrão 30)
STARTS_PER_HOUR=300                       # cadastros INICIADOS (código exibido) por hora, no total (padrão 300)
SIGNUPS_PER_IP_PER_HOUR=5                 # inícios por hora por endereço IP (padrão 5)
TRUST_PROXY_HOPS=1                        # veja abaixo (padrão 1)
DEMO_ADMIN_TOKEN=<saída de: openssl rand -hex 32>  # opcional, recomendado; mínimo 16 caracteres; só no ambiente da API
```

- **`ACCESS_SECRET`**: chave que assina os códigos de acesso e os links temporários (áudio da queda, `.ics`). Gere com `openssl rand -base64 48` (dá 64 caracteres). **Se trocar, todos os códigos de acesso ativos deixam de valer** e os avaliadores precisam refazer o cadastro. Não reaproveite o de outro ambiente.
- **`TRUST_PROXY_HOPS`**: quantos proxies/balanceadores ficam **na frente da API** e acrescentam o IP ao cabeçalho `X-Forwarded-For`. O IP do cliente é o que está essa quantidade de posições contando da direita. **Tem que ser igual ao número real de proxies.** Se for maior que o real, um avaliador consegue forjar o próprio IP e esgotar o limite global; se for menor, todos aparecem com o IP do proxy e o limite por IP (5/h) trava todo mundo junto. Um proxy só (por exemplo, a plataforma de hospedagem): `1`. CDN mais balanceador: `2`. `0` = a API está exposta direto, sem proxy (o IP é o da conexão). Confirmar a topologia com quem faz o deploy.
- **`SIGNUPS_PER_HOUR` vs `STARTS_PER_HOUR`**: o primeiro conta só cadastros **confirmados**; o segundo conta cada código exibido, confirmado ou não, e deve ser bem maior. Assim um script que só inicia cadastros não consome a cota dos reais. Acima de qualquer um deles o avaliador vê "Muitos cadastros nesta hora".
- **`DEMO_TTL_DAYS`**: controla DUAS coisas: (1) por quantos dias sem uso um Seu José de demonstração expira (seção 10.1) e (2) por quantos dias vale o link de um `.ics` mandado por WhatsApp. Também entra na conta do teto geral de envios do processo (`DEMO_MAX_ACTIVE x 200 x DEMO_TTL_DAYS`, seção 10). Mínimo 1.
- **`DEMO_ADMIN_TOKEN`** (opcional, recomendado): senha da limpeza geral dos dados de demonstração. **É um segredo**: gere com `openssl rand -hex 32`, deixe só no ambiente da API, nunca no repositório. A rota `POST /api/admin/demo/reset` só existe no modo avaliador **e** com a variável definida; no modo `ONBOARDING_REQUIRED=0` com a variável definida, a API loga um aviso de que ela é ignorada. Uso na seção 10.2.

### 8.2 Já existentes, que precisam estar certas no deploy dos avaliadores

```
PUBLIC_BASE_URL=https://api.exemplo.com.br        # https, sem barra final
WEB_PUBLIC_URL=https://app.exemplo.com.br         # https, sem barra final; o WhatsApp de queda linka <ela>/alerta/<id>
WEB_ORIGIN=https://app.exemplo.com.br             # origem do painel, para CORS
MONGODB_URI=<string de conexão>                   # OBRIGATÓRIO no modo avaliador
VOICE_ENABLED=                                    # vazio ou 1 (não pode ser 0)
AGENT_WHATSAPP=1
WHATSAPP_ACCESS_TOKEN=<token permanente>
WHATSAPP_PHONE_NUMBER_ID=<phone number id>
WHATSAPP_APP_SECRET=<app secret do app Meta>
WHATSAPP_VERIFY_TOKEN=<8+ caracteres>
WHATSAPP_TEMPLATE_FALL=queda_detectada
TWILIO_ACCOUNT_SID=<sid>
TWILIO_AUTH_TOKEN=<token>
TWILIO_FROM=+15551234567
TWILIO_CALLS=on
TWILIO_ALLOW_UNSIGNED=0
GOOGLE_OAUTH_CLIENT_ID=<id>
GOOGLE_OAUTH_CLIENT_SECRET=<segredo>
APP_SECRET=<16+ caracteres>
NODE_ENV=production
DEV_TOOLS=0
DEV_ENDPOINTS=0
# Reconhecimento de fala (uma basta; a primeira que existir, nesta ordem, é a usada). Ou STT_PROVIDER=deepgram|elevenlabs|openai.
DEEPGRAM_API_KEY=<chave>
ELEVENLABS_API_KEY=<chave>                        # também é a voz da Nolie, junto com ELEVENLABS_VOICE_ID
ELEVENLABS_VOICE_ID=<id da voz>
OPENAI_API_KEY=<chave>
# Linguagem (Claude): entender o que o Seu José disse, decidir as ações, o chat do Agente e a busca de preço de remédio
ANTHROPIC_API_KEY=<chave>
```

- **`DEV_TOOLS=0` / `NODE_ENV=production`**: as ferramentas de laboratório de voz ficam ligadas por padrão fora de produção. No modo avaliador elas **precisam estar desligadas**; `DEV_TOOLS=0` ou `NODE_ENV=production` resolve (o padrão em produção já é desligado).
- **`DEV_ENDPOINTS` não pode ser `1`** e **`TWILIO_ALLOW_UNSIGNED` não pode ser `1`**: o servidor recusa subir (seção 12.4).
- **`AGENT_WHATSAPP=1` e as quatro chaves da Meta** (`WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`) são obrigatórias: sem receber WhatsApp ninguém consegue confirmar o cadastro, então **o servidor se recusa a subir** sem elas (seção 12.4).
- **Fala e linguagem** (`DEEPGRAM_API_KEY` ou `ELEVENLABS_API_KEY` ou `OPENAI_API_KEY`, e `ANTHROPIC_API_KEY`): necessárias para o roteiro funcionar como esperado (seção 11, passos 6 e 9). Sem chave de fala o servidor usa um reconhecedor de mentira (`mock`) e loga na subida `evaluator mode: WARNING speech recognition is the mock (...)`; o celular então tenta o reconhecimento do próprio navegador (bom no Chrome; onde o navegador não tem, a frase falada não vira nada). Sem `ANTHROPIC_API_KEY` o servidor sobe, mas entende as frases por regras simples, o chat do Agente não responde com o modelo e a busca de preço usa valores de exemplo.

### 8.4 Variáveis do build da web (o site estático)

As variáveis `VITE_*` entram no **build** do site (`web/`), não no servidor da API. Para o deploy dos avaliadores:

```
VITE_API_URL=https://api.exemplo.com.br     # OBRIGATÓRIO: o endereço da API (https, sem barra final)
VITE_AGENT_WHATSAPP=5511912345678           # número da Nolie, só dígitos (o mesmo de AGENT_WHATSAPP_NUMBER): botões "Abrir no WhatsApp"
```

- **Sem `VITE_API_URL` o site usa os dados de exemplo embutidos e nunca pede cadastro**, mesmo com a API no modo avaliador. `VITE_API_URL=same-origin` só funciona com o servidor do Vite na frente (ele repassa `/api` e `/ws`); num host estático use o endereço completo da API.
- **Deixe vazias** `VITE_API_TOKEN` e `VITE_LOCATION_TOKEN` (no modo avaliador o código de acesso de cada avaliador é a credencial; os tokens compartilhados não abrem nada) e `VITE_PERSON_ID`, `VITE_CAREGIVER_ID`, `VITE_DEVICE_ID` (a sessão do avaliador decide quem aparece).
- `API_PROXY_TARGET` é só do servidor de desenvolvimento do Vite (para onde ele repassa `/api` e `/ws`); não vale para o host estático.

### 8.5 Logs do host do site

O código de acesso do avaliador viaja no endereço de duas páginas: `/pulseira?c=<código>` (o QR que transforma o celular na pulseira) e `/entrar/<código>` (o link para abrir a mesma sessão em outro navegador). Quem tem o código abre o Seu José daquele avaliador. Por isso, no host do site (e em CDN ou proxy na frente dele): **não registre o caminho nem a query string nos logs de acesso**, ou, se não der para desligar, use retenção curta (poucos dias) e acesso restrito aos logs. A API não loga códigos nem telefones completos. No modo avaliador, a linha de log de cada requisição da API traz só o método e o caminho, **sem a query string**: os links assinados do áudio da queda e do `.ics` (`?p=&exp=&sig=`, o do `.ics` mandado por WhatsApp vale `DEMO_TTL_DAYS` dias) nunca aparecem no log da API. Proxy ou CDN na frente da API: mesma regra do site (sem query string no log, ou retenção curta).

### 8.3 Listas de números permitidos podem ficar vazias

`AGENT_WHATSAPP_ALLOW_TO` e `VOICE_WHATSAPP_ALLOW` (listas de números, separados por vírgula) existem para proteger o número de teste da Meta. **No modo avaliador podem ficar vazias**: cada envio é conferido por um portão próprio que só deixa passar para o **dono verificado de um Seu José ativo**, dentro do limite diário. Se preencher, as listas são ignoradas nesse modo para o WhatsApp. (O nome `WHATSAPP_ALLOW_FAMILY` da primeira versão do spec **não existe** no código.)

## 9. Dois ambientes separados

| | Avaliadores | Palco (apresentação com pulseira física) |
|---|---|---|
| `ONBOARDING_REQUIRED` | `1` | `0` (como é hoje: Seu José fixo do seed) |
| Número Meta e Twilio | reais, deste documento | os de hoje |
| Banco (`MONGODB_URI`) | próprio | próprio |
| Aceita a pulseira M5Stick | não | sim |

Não misture credenciais nem bancos entre os dois. O modo avaliador não foi feito para a pulseira física; o palco continua com o Seu José fixo.

**Uma única réplica da API no modo avaliador.** Os cadastros pendentes (códigos ainda não confirmados) e os contadores de limite (envios diários por Seu José e limites de cadastro por hora) ficam **na memória do processo**. Com duas réplicas, a mensagem `NOLIE <código>` pode cair numa réplica que não conhece o código, e os limites passariam a valer por réplica. Um **reinício derruba os cadastros pendentes** (o avaliador só gera um código novo na tela) **e zera os contadores** (no máximo um dia extra de cota). Não ligue autoescala nem rolling deploy com duas instâncias simultâneas.

## 10. Limites de envio

Por Seu José, por dia de São Paulo (UTC-3), na memória do processo:

- **200** mensagens de WhatsApp (chat, alertas, recados somados).
- **20** ligações.

Acima disso, o envio é pulado e registrado, e a linha do tempo do alerta mostra **"Limite diário de mensagens atingido: não enviado"** ou **"Limite diário de ligações atingido: não enviado"**. No log aparece `outbound: daily WhatsApp limit (200) reached for <personId>, skipped` (sem telefone). Há também um teto geral do processo: `DEMO_MAX_ACTIVE x 200 x DEMO_TTL_DAYS` mensagens (com os padrões, 56 000) como segurança contra laço infinito.

Limites de cadastro: `SIGNUPS_PER_HOUR` (confirmados, global), `STARTS_PER_HOUR` (iniciados, global), `SIGNUPS_PER_IP_PER_HOUR` (por IP), e `DEMO_MAX_ACTIVE` (vagas). Quando as vagas acabam: "As vagas de teste acabaram. Fale com a equipe."

### 10.1 Vagas e expiração

Cada Seu José ocupa uma vaga (`DEMO_MAX_ACTIVE`, padrão 20). Quando as vagas acabam, todo avaliador novo vê "As vagas de teste acabaram. Fale com a equipe." Elas voltam de quatro formas:

- **"Sair"** (na tela "Pronto" ou em Configurações, "Sair e recomeçar"): o avaliador apaga o próprio Seu José.
- **Expiração:** um Seu José que **não é usado por `DEMO_TTL_DAYS` dias** (padrão 14) é aposentado: desativado, com os sockets fechados e os dados apagados (incidentes, pulseira, família, dados de voz e do agente, trechos de áudio de queda), o nome e o telefone do avaliador apagados, e a vaga e o número de WhatsApp liberados. "Uso" é abrir a plataforma ou a pulseira (qualquer chamada HTTP autenticada, a autenticação no canal ao vivo e cada mensagem depois dela), o dono escrever para a Nolie no WhatsApp ou tocar num botão do alerta de queda (Estou indo, Alarme falso, Já foi resolvido). O registro de uso é gravado no máximo a cada 10 minutos por Seu José. A varredura roda uma vez quando a API sobe e depois a cada hora, só no modo avaliador. Ela também apaga de novo, durante `DEMO_TTL_DAYS` dias, todo Seu José já removido (pega linhas gravadas tarde por uma análise em andamento e conclui um "Sair" que falhou no meio). Log: `expiry: N idle demo persons expired, M finished, F failed`, só quando algo expirou ou falhou (falhas em nível warn, só com o id e o nome do erro, sem telefone).
- **Limpeza do administrador** (seção 10.2).
- Aumentar `DEMO_MAX_ACTIVE` e reiniciar a API (o reinício só derruba os cadastros ainda não confirmados e zera os contadores do dia; os Seu José ativos continuam).

**"Sair" que falha no meio.** Se o Seu José já estava desativado, a API responde 202 e a varredura da hora termina o apagamento; a tela trata como saída concluída. Se falha antes disso, a tela diz "Não deu para sair agora. Tente de novo." e oferece "Sair só deste navegador" (o Seu José então expira sozinho depois do prazo).

### 10.2 Limpeza geral pelo administrador

Existe só no modo avaliador e com `DEMO_ADMIN_TOKEN` definido (seção 8.1). Uso, com o valor do token numa variável do seu terminal (nunca escreva o valor em arquivo do repositório):

```
curl -X POST https://<api>/api/admin/demo/reset -H "Authorization: Bearer $DEMO_ADMIN_TOKEN"
```

- Resposta `200 {"retired":N,"finished":M,"failed":F}`: N Seu José ativos aposentados (mesmo apagamento do "Sair"), M já removidos apagados de novo, F que falharam. **Se `failed` for maior que 0, rode de novo.**
- Token ausente ou errado: `401 {"error":"unauthorized"}`. Rota ausente: `404` (modo avaliador desligado ou variável sem definir).
- Efeito: os cadastros pendentes são descartados (um código que já está numa tela deixa de funcionar) e todo mundo que estava no meio de um teste é levado para `/comecar`.
- Log: `admin reset: N demo persons retired, M finished, F failed`.
- Não há limite de tentativas para token errado: use um valor longo e aleatório.
- Quando usar: antes da apresentação final e entre rodadas de avaliação.

### 10.3 Localização no cadastro

O botão "Usar minha localização atual" em `/comecar` preenche o endereço do Seu José. Só quando o avaliador toca no botão, a API faz uma consulta de geocodificação reversa ao OpenStreetMap Nominatim (`nominatim.openstreetmap.org`, `User-Agent: nolie-demo`, no máximo 1 requisição por segundo, tempo limite de 5 s). O host da API precisa de saída HTTPS para esse endereço; não precisa de chave. As coordenadas nunca são registradas em log. Se o Nominatim estiver fora do ar, o avaliador digita o endereço. Na tela, um toque no botão dura no máximo 15 s (a posição do navegador e a consulta juntas; a consulta à API desiste em 12 s): passado isso, aparece "Não consegui achar sua localização. Digite o endereço." e o botão volta. Depois de preencher, a tela mostra "Confira o número da casa." e a linha "Endereço: © OpenStreetMap" com link para `https://www.openstreetmap.org/copyright` (atribuição exigida pelo OpenStreetMap).

## 11. Roteiro de teste, com resultado esperado

Faça no **stage de avaliadores** (`ONBOARDING_REQUIRED=1`), com dois celulares com WhatsApp e um computador. Chame de avaliador A e avaliador B.

1. **Cadastro.** No computador, abra o site, clique em "Entrar na plataforma". Esperado: vai para `/comecar` (a plataforma não abre sem cadastro). Preencha nome, deixe "Você recebe a mensagem e a ligação", informe o endereço do Seu José, clique em "Continuar".
2. **Código.** Esperado: a tela mostra um código de 6 dígitos e o botão "Confirmar pelo WhatsApp".
3. **Mensagem `NOLIE`.** No celular A, toque no botão (ou envie a mensagem à mão, `NOLIE 482913` com o código da tela) para o número da Nolie. Esperado: a Nolie responde no WhatsApp "Pronto! Pode voltar para a tela." e a tela avança sozinha, em alguns segundos, para o passo do Google Agenda (`/comecar/agenda`). Conecte com o Google; de volta, "Agenda conectada" e "Continuar" levam à confirmação do Seu José (remédios Losartana e Metformina).
   - Sem resposta? Veja a seção 12 (webhook sem assinatura, número não registrado).
4. **Tela "Pronto".** Clique em "Continuar". Esperado: aparece o roteiro de 4 passos, o QR/link da pulseira e o botão "Abrir o Painel". Abrindo o Painel, ele já mostra a semana sintética (seção 1): ontem, a queda encerrada pelo avaliador e os recados de consulta, remédio e saúde; mais recados nos dias anteriores; os Insights também preenchidos. Nada dessa semana manda mensagem nem liga por si (a exceção é o agente proativo, passo 14).
5. **Celular como pulseira.** No celular A, leia o QR (abre `/pulseira?c=<código>`). Esperado: a pulseira conecta e a tela do computador mostra o aparelho conectado.
6. **Agente por voz.** Com a pulseira aberta, diga "o remédio da pressão tá acabando". Esperado: o recado aparece no Painel e chega no WhatsApp do avaliador A como aviso do agente (remédio acabando).
7. **WhatsApp com o agente.** No WhatsApp, mande "oi" para a Nolie. Esperado: o agente responde, ligado ao Seu José do avaliador A.
8. **Simular queda.** No computador (ou na pulseira), dispare a simulação de queda. Esperado: o avaliador A recebe no WhatsApp o alerta de queda **com os três botões** (Estou indo, Alarme falso, Já foi resolvido) e o link do alerta, e depois (após a espera escolhida, padrão 2 min) a **ligação** no celular. Responder ao alerta ou apertar a tecla na ligação resolve o incidente, e o Painel reflete.
9. **Chat do agente.** No Painel, na tela do Agente, pergunte algo (por exemplo, "quais remédios o Seu José toma?"). Esperado: responde com os dados do Seu José do A. As respostas podem citar a semana sintética (a tontura, a dor no joelho, o exame de sangue, a consulta com a cardiologista), porque ela faz parte dos dados do Seu José; não devem citar nada que não esteja no Painel do A.
10. **Segundo avaliador em paralelo.** Em outro navegador (ou janela anônima) e com o celular B, repita 1 a 9 enquanto o A ainda está ativo. Esperado, **sem vazamento**:
    - B tem outro Seu José, outro código de acesso e outro Painel. **A semana sintética do B tem os mesmos textos da do A** (é igual para todo avaliador), então não confira o isolamento pela aparência do histórico: confira pelos ids (o `person_id` e os ids dos recados e da queda do B são outros) e, principalmente, pelos **eventos novos**: a queda simulada e as frases ditas pelo B nunca aparecem para o A, e vice-versa.
    - A queda do B gera WhatsApp e ligação **só para o B**; nada chega ao A, e vice-versa.
    - O "oi" do B no WhatsApp é respondido com os dados do B.
    - Abrir no navegador do B um endereço do A (`/api/persons/<id do A>/...` ou `/api/incidents/<id de uma queda do A>`) devolve 403 com o código do B, e 401 sem código.
11. **Número repetido.** Tente cadastrar de novo com o número do A num terceiro navegador. Esperado: a Nolie responde que o número já tem cadastro ("Este número já tem um cadastro...") e a tela oferece entrar no cadastro existente. Nunca dois Seu José para o mesmo número.
12. **Sair.** Em Configurações, "Sair e recomeçar" no A. Esperado: o A volta a `/comecar`, o Seu José dele deixa de receber mensagens e a vaga é liberada.
13. **Limpeza do administrador** (só com `DEMO_ADMIN_TOKEN` definido). Com o B ainda ativo, rode o `curl` da seção 10.2. Esperado: `200` com `retired` pelo menos 1 e `failed` 0; a tela do B volta para `/comecar`; o B não recebe mais mensagens; com um token errado a resposta é `401 {"error":"unauthorized"}`. Rodar de novo devolve `failed` 0.
14. **Agente proativo (só com `AGENT_PROACTIVE=1`; o padrão é `0`, desligado).** O agente pode mandar por conta própria um aviso ou resumo que **conta a semana sintética**: o resumo semanal (domingo às 18h, horário de São Paulo) inclui os recados dela, e uma tontura ou dor no joelho dita pelo avaliador soma com as duas da semana e pode gerar o aviso "... falou de tontura 3 vezes nos últimos 7 dias". Isso é esperado, não vazamento.
15. **Expiração (opcional).** Num ambiente de teste, suba a API com `DEMO_TTL_DAYS=1` (o mínimo), cadastre um avaliador, não use por mais de um dia e espere a varredura horária. Esperado: o log `expiry: 1 idle demo persons expired, ...` e a vaga liberada.

## 12. Diagnóstico

### 12.1 Mensagem não chega / template não aprovado

- Fora da janela de 24 h e com template **pendente ou rejeitado**, o envio falha. No Gerenciador do WhatsApp, confirme o status dos três templates e o idioma **pt_BR** (um template aprovado em outro idioma não serve). Na linha do tempo do alerta aparece "WhatsApp recusou a mensagem para <nome>: <erro>".
- O nome do template no ambiente tem que ser **idêntico** ao do Gerenciador (`WHATSAPP_TEMPLATE_FALL`).
- Número de variáveis diferente do que o template foi aprovado com: a Meta recusa. `queda_detectada` precisa de exatamente 3.

### 12.2 Fora da janela de 24 h

- Mensagem livre (e os botões) só vai se o avaliador escreveu para o número da Nolie nas últimas 24 h (o código usa 23 h 30 de margem). Fora disso o código usa o template. Se a Meta aceitar os botões e depois recusar com o erro **131047** no webhook de status, o código reenvia como template sozinho.
- Para testar o caminho do template, espere a janela fechar ou use um avaliador que não escreve há mais de 24 h. Peça a ele para mandar qualquer mensagem para abrir de novo.

### 12.3 Cadastro não confirma / webhook

- **Número não registrado:** se o número da Meta ainda não foi registrado (PIN, nome exibido aprovado) a mensagem do avaliador nem chega, e o botão `wa.me` abre uma conversa sem resposta. Confirmar no console o estado do número.
- **Webhook sem assinatura ou com app secret errado:** a API responde **403 "invalid signature"** e ignora a chamada. Confira `WHATSAPP_APP_SECRET` (o app secret do mesmo app Meta), e que o proxy não altera o corpo da requisição.
- **Verify token errado:** ao salvar o webhook a Meta recebe 403 "invalid verify token". Confira `WHATSAPP_VERIFY_TOKEN`.
- **Webhook não registrado:** no modo avaliador isso não acontece mais calado: sem `AGENT_WHATSAPP=1` ou sem uma das quatro chaves da Meta o servidor nem sobe (seção 12.4).
- **Campo `messages` não assinado:** a Meta entrega o verify mas nenhuma mensagem. Assine o campo.
- **Número da Meta compartilhado:** a API ignora mensagens de outro `phone_number_id`.
- Respostas do `NOLIE <código>`: "Esse código não vale mais. Gere um novo na tela." (código errado, expirado, ou já usado por outro número; vale 10 min); "As vagas de teste acabaram. Fale com a equipe." (20 ativos); "Muitos cadastros nesta hora. Tente de novo em alguns minutos." (limite por hora); "Este número já tem um cadastro..." (número em uso); "Não consegui concluir o cadastro agora. Mande a mensagem de novo em instantes." (erro interno).
- Quem manda uma mensagem de um número sem cadastro (que não seja `NOLIE <código>`) recebe: "Não reconheço este número. Para testar a Nolie, faça o cadastro no site e mande daqui a mensagem com o código que aparece na tela." (no máximo uma vez por hora).
- Um número que erra o código várias vezes por hora passa a ser ignorado (proteção contra adivinhação).

### 12.4 A API se recusa a subir (modo avaliador)

Mensagem completa: `ONBOARDING_REQUIRED=1 refuses to start: <problemas separados por "; ">`. Os problemas possíveis, exatos:

- `the active-listening module must run (set MONGODB_URI and leave VOICE_ENABLED unset or 1)`
- `ACCESS_SECRET is not set`
- `AGENT_WHATSAPP_NUMBER is not set`
- `DEV_ENDPOINTS=1 is not allowed`
- `TWILIO_ALLOW_UNSIGNED=1 is not allowed`
- `the voice dev tools are on (set DEV_TOOLS=0, or NODE_ENV=production)`
- `WhatsApp inbound is not set up, so no signup can be confirmed (missing: <lista>)`, onde a lista traz, das cinco, as que faltam: `AGENT_WHATSAPP=1`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`

Além disso, a validação de formato do ambiente recusa (erro do `zod` na subida): `ACCESS_SECRET` com menos de 32 caracteres, `AGENT_WHATSAPP_NUMBER` fora do formato internacional (mensagem `AGENT_WHATSAPP_NUMBER must be international digits, like +5511912345678`), `DEMO_ADMIN_TOKEN` com menos de 16, `WEB_PUBLIC_URL` sem https (`WEB_PUBLIC_URL must be https`).

### 12.5 Google

- "Este app não foi verificado" / acesso bloqueado ao conectar: a tela de consentimento está em **Testing** e o e-mail do avaliador não está em "Usuários de teste" (limite 100). Adicione o e-mail ou publique o app.
- `redirect_uri_mismatch`: a URI no cliente OAuth tem que ser exatamente `https://<api>/api/voice/oauth/google/callback`.
- `oauth_not_configured` / `app_secret_missing`: faltam `GOOGLE_OAUTH_CLIENT_ID`/`SECRET` ou `APP_SECRET`.
- `mode_not_allowed`: tentaram o modo agenda principal; no modo avaliador só vale `app_calendar`.

### 12.6 Ligação

- Não toca: conta ainda no trial, saldo zerado, Geo Permissions sem Brasil, `TWILIO_FROM` sem permissão de voz, ou `TWILIO_CALLS=off`. (Número de fora do Brasil não toca de propósito: os outros países ficam desligados nas Geo Permissions, seção 6.)
- A ligação toca e a pessoa aperta a tecla mas nada acontece: os webhooks chegam com assinatura inválida (403). Confira `PUBLIC_BASE_URL` (https, sem barra final, idêntico ao que a Twilio chama) e `TWILIO_AUTH_TOKEN`.

### 12.7 Limites de envio

- Linha do tempo com "Limite diário de mensagens atingido: não enviado" ou "...de ligações...": o Seu José passou de 200 mensagens ou 20 ligações no dia de São Paulo. Volta no dia seguinte; um reinício da API também zera (não faça isso como rotina). Se acontecer num teste normal, é sinal de laço; avise o Robério.
- O mesmo vale para o limite de cadastros por hora (seção 10).

## 13. Conferência manual (única etapa sem teste automatizado)

O ramo do modo avaliador em `api/src/server.ts` (a subida com todas as peças do modo ligadas) **não tem teste automatizado**. Antes de abrir para os avaliadores:

- [ ] Suba o servidor no stage com `ONBOARDING_REQUIRED=1` e todas as variáveis da seção 8, e confirme no log: `evaluator mode: on (signup by WhatsApp to +55..., at most 20 demo persons)` e `agent whatsapp: on (only each Seu José's verified owner)`, e **nenhum** `evaluator mode: WARNING speech recognition is the mock`.
- [ ] Confirme que ele **recusa** subir se você tirar `ACCESS_SECRET` ou `WHATSAPP_VERIFY_TOKEN` (seção 12.4).
- [ ] Confirme `GET https://<api>/api/onboarding/config` respondendo e a plataforma sem sessão devolvendo 401.
- [ ] Rode o roteiro da seção 11 uma vez inteiro.

## 14. O que mandar ao Robério (canal seguro, nunca no repositório)

- Os valores das variáveis das seções 3, 6, 7 e 8 (inclusive as chaves de fala e linguagem da 8.2 e as do build da web da 8.4).
- A confirmação de que `queda_detectada`, `agente_novidade` e `agente_pergunta` estão **Aprovados**.
- A decisão do Google (adicionar e-mails de teste ou publicar o app).
- O número de proxies na frente da API (`TRUST_PROXY_HOPS`).
