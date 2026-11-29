# Checklist para o Eric: contas da Meta, Twilio e Google (modo avaliador)

Data: 2026-11-29. Ordem: o que demora mais para aprovar vem primeiro. Nenhum segredo vai neste arquivo; os valores vão só nas variáveis de ambiente do servidor.

## O que é a feature

Estamos criando um modo "avaliador": cada avaliador se cadastra na web, ganha um "Seu José" só dele (dado de demonstração, válido por 14 dias) e prova o próprio número mandando `NOLIE <código de 6 dígitos>` para o WhatsApp da Nolie. Depois disso o WhatsApp, a ligação de queda e o Google Agenda funcionam com os dados dele. Por isso precisamos de um número de WhatsApp só da Nolie, templates aprovados, Twilio liberado e o Google aceitando os e-mails dos avaliadores. A verificação é o avaliador ENVIAR a mensagem; a Nolie não manda código, então não precisa de template de autenticação.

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
- [ ] **Geo Permissions** (Voice) com **Brasil** habilitado, senão a ligação para celular brasileiro é bloqueada.
- [ ] Um **número** para ligar: número dos EUA é o caminho rápido; número brasileiro exige bundle regulatório (demora). Vira `TWILIO_FROM`, em formato internacional.
- [ ] Anotar `TWILIO_ACCOUNT_SID` e `TWILIO_AUTH_TOKEN`.
- [ ] `TWILIO_ALLOW_UNSIGNED=0` (é o padrão; fora do trial os webhooks chegam assinados). Os webhooks usam `PUBLIC_BASE_URL` (https, sem barra no final); a API monta sozinha os endereços `/api/webhooks/twilio/voice/...`.
- [ ] `TWILIO_CALLS=on` para ligar de verdade (`off` mantém a etapa na tela mas não disca).

## 4. Google (Agenda)

- [ ] No Google Cloud, um cliente **OAuth (aplicativo Web)** com a URI de redirecionamento exata: `https://<api>/api/voice/oauth/google/callback`.
- [ ] Escopos usados: `openid`, `email`, `calendar.app.created` (e `calendar.events` no modo agenda principal).
- [ ] Atenção: com a tela de consentimento em modo **Testing**, só conectam os e-mails listados em "Usuários de teste" (limite de 100). Ou você adiciona o e-mail de cada avaliador, ou publica o app (os escopos de Agenda podem pedir verificação do Google, que demora). Defina qual caminho vamos seguir e avise o Robério.
- [ ] Valores: `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET` e `APP_SECRET` (16 caracteres ou mais; guarda a autorização com segurança).

## 5. Variáveis novas (vão existir; ainda não estão no código)

```
ONBOARDING_REQUIRED=1          # liga o modo avaliador (padrão 0)
AGENT_WHATSAPP_NUMBER=55119XXXXXXXX   # número da Nolie, só dígitos
DEMO_MAX_ACTIVE=20             # idosos de demonstração ativos ao mesmo tempo
DEMO_TTL_DAYS=14               # validade do cadastro
SIGNUPS_PER_HOUR=30            # cadastros por hora (global)
SIGNUPS_PER_IP_PER_HOUR=5      # cadastros por hora por IP
ACCESS_SECRET=<gere um valor longo e aleatório>   # assina os links temporários
DEMO_ADMIN_TOKEN=<gere um valor longo e aleatório> # limpeza geral dos dados de demonstração
```

Já existem e também precisam estar certas no deploy dos avaliadores: `PUBLIC_BASE_URL`, `WEB_PUBLIC_URL` (https, o WhatsApp de queda aponta para `<ela>/alerta/<id>`), `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, `AGENT_WHATSAPP=1`, `TWILIO_*`, `GOOGLE_*`, `APP_SECRET`. Nome dos templates: `WHATSAPP_TEMPLATE_FALL` (padrão `queda_detectada`).

## 6. Dois ambientes separados

- [ ] **Avaliadores**: o deploy acima, com `ONBOARDING_REQUIRED=1`, número da Meta e Twilio de verdade.
- [ ] **Palco** (apresentação com a pulseira física): outro deploy, com `ONBOARDING_REQUIRED=0` (como é hoje, Seu José fixo do seed). Não misture as credenciais nem os bancos entre os dois.

## Quando terminar, mande para o Robério (por canal seguro, nunca no repositório)

Os valores das variáveis das seções 1, 3 e 4, e a confirmação de que os 3 templates estão aprovados.
