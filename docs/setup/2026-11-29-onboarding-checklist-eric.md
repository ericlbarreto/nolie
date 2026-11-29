# Checklist para o Eric: contas da Meta, Twilio e Google (modo avaliador)

Data: 2026-11-29. Ordem: o que demora mais para aprovar vem primeiro. Nenhum segredo vai neste arquivo; os valores vão só nas variáveis de ambiente do servidor. Esta é a versão curta: o passo a passo, os detalhes de cada variável e o diagnóstico estão em `docs/setup/2026-11-29-onboarding-meta-twilio.md`.

## O que é a feature

Estamos criando um modo "avaliador": cada avaliador se cadastra na web, ganha um "Seu José" só dele (dado de demonstração; some quando ele toca em "Sair", quando fica `DEMO_TTL_DAYS` dias sem usar, ou na limpeza geral do administrador) e prova o próprio número mandando `NOLIE <código de 6 dígitos>` para o WhatsApp da Nolie. Depois disso o WhatsApp, a ligação de queda e o Google Agenda funcionam com os dados dele. Por isso precisamos de um número de WhatsApp só da Nolie, templates aprovados, Twilio liberado e o Google aceitando os e-mails dos avaliadores. A verificação é o avaliador ENVIAR a mensagem; a Nolie não manda código, então não precisa de template de autenticação.

Cada Seu José novo já chega com **uma semana sintética**, para o Painel e os Insights abrirem preenchidos: ontem, uma queda já resolvida (encerrada pelo avaliador antes de qualquer aviso; nada foi enviado por ela) e recados de consulta, remédio e saúde; mais recados nos dias anteriores. É **igual para todo avaliador** (mesmos textos, datas contadas a partir do cadastro), com registros próprios de cada um, e some junto com o Seu José. No teste de dois avaliadores, confira o isolamento pelos ids e pelos eventos novos (a queda e as frases de um nunca aparecem para o outro), não pela aparência do histórico. Com `AGENT_PROACTIVE=1` (padrão `0`), o resumo semanal e os avisos de repetição do agente contam essa semana.

## 1. Número próprio de WhatsApp na Meta (demora mais: começar hoje)

- [ ] Conta Meta Business com a **verificação do negócio** feita (é a etapa mais lenta).
- [ ] Um **número próprio** (que não esteja em uso no app WhatsApp) cadastrado na WABA: registro, PIN de duas etapas e **nome exibido** aprovado.
- [ ] **Forma de pagamento** cadastrada na WABA (sem ela os templates não saem).
- [ ] App da Meta em modo **Live** e **inscrito na WABA**.
- [ ] **Token permanente** de um System User com acesso à WABA e permissões `whatsapp_business_messaging` e `whatsapp_business_management` (vira `WHATSAPP_ACCESS_TOKEN`).
- [ ] Webhook: URL `https://<api>/api/webhooks/whatsapp`, com o verify token que você escolher (mínimo 8 caracteres, vira `WHATSAPP_VERIFY_TOKEN`) e o campo **`messages`** assinado. O app secret do app vira `WHATSAPP_APP_SECRET` (a API recusa chamada sem assinatura válida).
- [ ] Anotar: **Phone number id** (`WHATSAPP_PHONE_NUMBER_ID`), **WABA id** (`WHATSAPP_BUSINESS_ACCOUNT_ID`, usado só para criar templates) e o número em formato internacional, só dígitos (`AGENT_WHATSAPP_NUMBER`, usado no link `wa.me`).

## 2. Templates (a aprovação leva de minutos a dias; peça logo que o número existir)

Todos com idioma **pt_BR**.

- [ ] **`queda_detectada`** (nome padrão de `WHATSAPP_TEMPLATE_FALL`). Só corpo, sem cabeçalho e sem botões. O código preenche 3 variáveis, nesta ordem: `{{1}}` nome da pessoa, `{{2}}` local (texto, com link do mapa quando existe), `{{3}}` hora (HH:MM, horário de São Paulo). O texto é livre, mas tem que usar `{{1}}`, `{{2}}` e `{{3}}` nessa ordem, com a mensagem dizendo que a pessoa pode ter caído naquele local e hora. Categoria sugerida: Utility. O texto exato não está no código (ele só envia as variáveis); combine com o Robério antes de submeter.
- [ ] **`agente_novidade`** e **`agente_pergunta`**: não escreva à mão, o script cria os dois com o texto certo:
  ```
  WHATSAPP_ACCESS_TOKEN=... WHATSAPP_BUSINESS_ACCOUNT_ID=... pnpm --filter @nolie/api agent-templates --create
  ```
  Sem `--create` é só ensaio (não envia nada). Categoria Utility, pt_BR, uma variável `{{1}}` em cada:
  - `agente_novidade`: "Nolie informa: {{1}} Se quiser, responda esta mensagem para conversar com o agente."
  - `agente_pergunta`: "Nolie precisa conferir uma coisa: {{1}} Responda esta mensagem."
- [ ] Esperar o status **Aprovado** dos três no Gerenciador do WhatsApp.

## 3. Twilio (ligação de queda)

- [ ] Conta **fora do trial** (upgrade com cartão) e **saldo** carregado.
- [ ] **Geo Permissions** (Voice): **só Brasil** habilitado e **todos os outros países desligados**. Sem Brasil a ligação para celular brasileiro é bloqueada; os outros desligados evitam fraude de tarifa (a API liga para qualquer número que o avaliador digitar).
- [ ] Um **número** para ligar: número dos EUA é o caminho rápido; número brasileiro exige bundle regulatório (demora). Vira `TWILIO_FROM`, em formato internacional.
- [ ] Anotar `TWILIO_ACCOUNT_SID` e `TWILIO_AUTH_TOKEN`.
- [ ] `TWILIO_ALLOW_UNSIGNED=0` (é o padrão; fora do trial os webhooks chegam assinados). Os webhooks usam `PUBLIC_BASE_URL` (https, sem barra no final); a API monta sozinha os endereços `/api/webhooks/twilio/voice/...`.
- [ ] `TWILIO_CALLS=on` para ligar de verdade (`off` mantém a etapa na tela mas não disca).

## 4. Google (Agenda)

- [ ] No Google Cloud, um cliente **OAuth (aplicativo Web)** com a URI de redirecionamento exata: `https://<api>/api/voice/oauth/google/callback`.
- [ ] Escopos no modo avaliador: só `openid`, `email` e `calendar.app.created` (a Nolie cria uma agenda "Nolie" própria na conta do avaliador). O modo agenda principal (`calendar.events`) é recusado pela API no modo avaliador; não precisa pedir esse escopo.
- [ ] Atenção: com a tela de consentimento em modo **Testing**, só conectam os e-mails listados em "Usuários de teste" (limite de 100). Ou você adiciona o e-mail de cada avaliador, ou publica o app (os escopos de Agenda podem pedir verificação do Google, que demora). Defina qual caminho vamos seguir e avise o Robério.
- [ ] Valores: `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET` e `APP_SECRET` (16 caracteres ou mais; guarda a autorização com segurança).

## 5. Variáveis do servidor (já estão no código)

Novas do modo avaliador:

```
ONBOARDING_REQUIRED=1          # liga o modo avaliador (padrão 0)
AGENT_WHATSAPP_NUMBER=55119XXXXXXXX   # número da Nolie, só dígitos; obrigatório
ACCESS_SECRET=<openssl rand -base64 48>   # 32+ caracteres; assina códigos de acesso e links; obrigatório
DEMO_MAX_ACTIVE=20             # Seu José ativos ao mesmo tempo (vagas)
DEMO_TTL_DAYS=14               # dias sem uso até o Seu José expirar (mínimo 1) E validade dos links .ics mandados por WhatsApp
SIGNUPS_PER_HOUR=30            # cadastros CONFIRMADOS por hora (global)
STARTS_PER_HOUR=300            # cadastros INICIADOS por hora (global), bem maior que o anterior
SIGNUPS_PER_IP_PER_HOUR=5      # inícios por hora por IP
TRUST_PROXY_HOPS=1             # quantos proxies ficam na frente da API (tem que ser o número real)
```

```
DEMO_ADMIN_TOKEN=<openssl rand -hex 32>   # opcional, recomendado; mínimo 16 caracteres; segredo, só no ambiente da API
```

`DEMO_ADMIN_TOKEN` liga a limpeza geral pelo administrador (só no modo avaliador; sem a variável a rota não existe). Use antes da apresentação final ou entre rodadas de avaliação:

```
curl -X POST https://<api>/api/admin/demo/reset -H "Authorization: Bearer $DEMO_ADMIN_TOKEN"
```

Resposta `200 {"retired":N,"finished":M,"failed":F}`. Apaga todos os Seu José de demonstração ativos (igual ao "Sair"), apaga de novo os já removidos e descarta os cadastros pendentes; quem estava no meio de um teste volta para `/comecar`. Se `failed` for maior que 0, rode de novo. Sem token ou token errado: `401`. Rota ausente (`404`): modo avaliador desligado ou variável sem definir. Não há limite de tentativas para token errado, então use um valor longo e aleatório. Detalhes na seção 8.1 do documento completo.

**Expiração:** um Seu José que ninguém usa por `DEMO_TTL_DAYS` dias (abrir a plataforma/pulseira, mandar algo no canal ao vivo, o dono escrever para a Nolie no WhatsApp ou tocar num botão do alerta de queda) é desativado e apagado, com o nome e o telefone do avaliador, e a vaga e o número voltam a ficar livres. A varredura roda ao subir a API e a cada hora, só no modo avaliador. Para ver isso rápido num ambiente de teste: `DEMO_TTL_DAYS=1` e esperar um dia.

**Localização:** o botão "Usar minha localização atual" em `/comecar` faz a API consultar o OpenStreetMap Nominatim (`nominatim.openstreetmap.org`), só quando o avaliador toca no botão. A API precisa de saída HTTPS para esse endereço; não precisa de chave. Se o Nominatim estiver fora do ar, o avaliador digita o endereço (a tela desiste em 15 s e volta o botão). Depois de preencher, a tela credita "Endereço: © OpenStreetMap".

Já existem e precisam estar certas no deploy dos avaliadores: `PUBLIC_BASE_URL`, `WEB_PUBLIC_URL` e `WEB_ORIGIN` (https), `MONGODB_URI` (obrigatório), `AGENT_WHATSAPP=1`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, `TWILIO_*`, `GOOGLE_*`, `APP_SECRET`, `NODE_ENV=production` (ou `DEV_TOOLS=0`), e as chaves de fala (`DEEPGRAM_API_KEY`, ou `ELEVENLABS_API_KEY`, ou `OPENAI_API_KEY`) e de linguagem (`ANTHROPIC_API_KEY`). Nome do template de queda: `WHATSAPP_TEMPLATE_FALL` (padrão `queda_detectada`).

**O servidor se recusa a subir** no modo avaliador sem `MONGODB_URI`, `ACCESS_SECRET`, `AGENT_WHATSAPP_NUMBER`, `AGENT_WHATSAPP=1` ou qualquer das quatro chaves da Meta, e com `DEV_ENDPOINTS=1`, `TWILIO_ALLOW_UNSIGNED=1` ou as ferramentas de laboratório ligadas. As mensagens exatas estão na seção 12.4 do documento completo.

Build do site (`web/`): `VITE_API_URL=https://<api>` (obrigatório; sem ele o site nunca pede cadastro) e `VITE_AGENT_WHATSAPP` (número da Nolie, só dígitos). No host do site, não registre caminho nem query string nos logs de acesso (o código de acesso viaja em `/pulseira?c=` e `/entrar/<código>`), ou use retenção curta. A própria API, no modo avaliador, loga só o caminho de cada requisição, sem a query string (os links assinados `?sig=` não vão para o log).

**Vagas:** com 20 Seu José ativos (`DEMO_MAX_ACTIVE`), quem chega vê "As vagas de teste acabaram". Elas voltam quando alguém toca em "Sair", quando um Seu José fica `DEMO_TTL_DAYS` dias sem uso, ou pela limpeza do administrador (acima). Também dá para aumentar `DEMO_MAX_ACTIVE` e reiniciar.

## 6. Dois ambientes separados

- [ ] **Avaliadores**: o deploy acima, com `ONBOARDING_REQUIRED=1`, número da Meta e Twilio de verdade.
- [ ] **Palco** (apresentação com a pulseira física): outro deploy, com `ONBOARDING_REQUIRED=0` (como é hoje, Seu José fixo do seed). Não misture as credenciais nem os bancos entre os dois.

## Quando terminar, mande para o Robério (por canal seguro, nunca no repositório)

Os valores das variáveis das seções 1, 3, 4 e 5, o número de proxies na frente da API (`TRUST_PROXY_HOPS`), a decisão do Google e a confirmação de que os 3 templates estão aprovados.
