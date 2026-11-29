# Onboarding do avaliador — design

Data: 2026-11-29. Autor da decisão: Robério. Base: branch `feat/cadastros` (PR #16), que já tem Família, Remédios, Médicos, Endereço e o WhatsApp do agente.

## Por quê

Um avaliador do produto (por exemplo, em São Paulo) vai testar a Nolie sozinho, sem pulseira física. Hoje ele cai na landing, pode simular queda sem ter dado nenhum contato, e os avisos iriam para pessoas fictícias (Maria, Pedro, Ana). A meta é que ele entre, faça um cadastro **curto e intuitivo**, e a partir daí tudo o que testar chegue nele de verdade: WhatsApp, ligação, conversa com o agente, recados no Painel.

## Objetivos

- Um caminho guiado: landing → "Entrar na plataforma" → cadastro curto → confirmação do Seu José → tela "Pronto" com o link/QR da pulseira no celular e o Painel.
- Nada da plataforma (Painel, Insights, tarefas, recados, alerta, configurações e a pulseira) funciona antes do cadastro.
- Depois do cadastro, o avaliador recebe de verdade: o WhatsApp do alerta de queda, a ligação (no mesmo número ou em outro que ele indicar), os recados do agente, e pode conversar com o agente pelo WhatsApp.
- Um Seu José já pronto, com remédios e médicos, para não atrasar o teste; o avaliador é informado disso e pode editar.

## Não objetivos (agora)

- Vários avaliadores ao mesmo tempo (é uma pessoa por vez).
- Atribuição de tarefas para um grupo de várias pessoas: fica para depois que esta parte estiver funcionando.
- Login/senha.
- Comprar e configurar o número da Meta e sair do trial da Twilio (é configuração de conta, não código; ver Restrições).

## Anti-objetivos (seria fracasso mesmo funcionando)

- Um formulário longo. O cadastro principal tem no máximo três blocos curtos e cabe numa tela de computador sem rolar muito.
- O avaliador travado pela autorização do Google: o Google Agenda é opcional e nunca bloqueia o resto.
- Qualquer aviso indo para número fictício depois do cadastro.

## Restrições

- WhatsApp: número próprio aprovado na Meta (não o de teste). Os templates que saem fora da janela de 24 h (alerta de queda e mensagens do agente) precisam estar aprovados. Hoje a API só envia para a lista fixa `AGENT_WHATSAPP_ALLOW_TO` / `VOICE_WHATSAPP_ALLOW`; com o número real, os telefones cadastrados no onboarding também precisam poder receber (ver Decisões, 7).
- Ligação: a Twilio precisa estar fora do trial para ligar para qualquer número. A flag `TWILIO_CALLS=off` (já existe) continua valendo para economizar.
- Um único idoso de demonstração (`person_seu_jose`) e o cuidador padrão da web `CAREGIVER_ID = cg_maria`; o desenho reaproveita esses ids para não mexer na base toda.
- Uma API por banco (já é regra do projeto).

## Abordagens consideradas

- **A. O avaliador assume a família de demonstração (escolhida).** O cadastro grava o avaliador como responsável no lugar da Maria e, se ele quiser, outra pessoa no lugar do Pedro para a ligação; a ordem dos avisos é montada a partir disso; um "Recomeçar demonstração" devolve tudo ao estado inicial para o próximo avaliador. Reaproveita Família, ordem dos avisos, remédios, médicos e endereço. Serve uma pessoa por vez, que é o caso.
- B. Um Seu José novo por visitante, separado por código no link. Permite vários avaliadores simultâneos, mas a web e a API assumem um idoso fixo em todo lugar: mudança grande demais para o caso.
- C. Só travar a tela, guardando o cadastro no navegador. Rápido, mas o "cadastro feito" some ao abrir a pulseira no celular ou trocar de navegador, e as pessoas fictícias continuam recebendo avisos.

## Decisões

1. **Entrada.** Na landing, o botão do topo e os CTAs que levam à plataforma vão para `/comecar` enquanto o cadastro não foi feito; depois, vão para `/painel`.
2. **Trava.** O servidor guarda se o cadastro foi feito (por pessoa). A web, nas rotas da família (`/painel`, `/painel/quem-cuida`, `/insights`, `/agente/*`, `/alerta/:id`, `/config`), redireciona para `/comecar` enquanto não foi feito. A pulseira (`/pulseira`), aberta antes do cadastro, mostra uma tela "Termine o cadastro no computador para conectar a pulseira" e não envia eventos.
3. **Tela `/comecar` (uma tela, três blocos):**
   1. *Você*: nome e WhatsApp (obrigatórios). Texto curto dizendo para que o número serve (avisos de queda, ligação, conversar com o agente).
   2. *Numa queda, quem é avisado?*: opção marcada "Você recebe a mensagem e a ligação"; opção "Outra pessoa recebe a ligação" abre nome e telefone dessa pessoa. Um link discreto "Ajustar tempo entre a mensagem e a ligação" abre um seletor (padrão 2 min; 30 s, 1, 2, 3, 5 min).
   3. *Onde o Seu José mora?*: botão "Usar minha localização atual" (geolocalização do navegador e endereço sugerido a partir das coordenadas) ou digitar o endereço. Obrigatório (as farmácias e o mapa dependem dele).
   Botão "Continuar".
4. **Confirmação (modal) logo após salvar:** "Pronto, seu cadastro está feito. O idoso integrado para você é o Seu José." Lista os remédios (nome, dose, para que serve) e os médicos (nome, especialidade) já cadastrados, com o botão "Editar remédios e médicos" (abre as abas de Configurações) e "Continuar".
5. **Tela "Pronto":** explica em uma frase que, sem a pulseira, o celular dele faz o papel dela; mostra o QR e o link da pulseira no celular; botão "Abrir o Painel"; e "Conectar Google Agenda (opcional)" que usa a integração que já existe em Configurações → Apps.
6. **O que o cadastro grava (servidor, numa operação só, sob a trava por pessoa já existente):**
   - o avaliador passa a ser o cuidador responsável (id `cg_maria`, nome e telefone dele, rótulo "você"), com WhatsApp ligado; se ele recebe a ligação, também ligação ligada;
   - se indicou outra pessoa para a ligação, ela ocupa o cuidador `cg_pedro` (nome, telefone, só ligação); se não, o vínculo do Pedro é removido;
   - os demais vínculos fictícios (Ana) são removidos;
   - a ordem dos avisos vira: 1) WhatsApp do avaliador, espera escolhida; 2) ligação para quem foi indicado (ele mesmo ou a outra pessoa), espera escolhida;
   - o endereço do Seu José;
   - a marca "cadastro feito" com data.
7. **Quem pode receber WhatsApp de verdade:** além das listas fixas do ambiente, os telefones dos cuidadores da família cadastrados passam a ser aceitos pelo envio, quando o ambiente liga isso explicitamente (nova variável; desligada por padrão, para que bancos de teste nunca mandem mensagem a números fictícios).
8. **Seu José pronto:** o seed já traz Losartana (pressão) e Metformina (diabetes); passa a trazer também dois médicos (por exemplo, Dra. Helena Costa, cardiologista, e um clínico geral), com telefones fictícios marcados como de exemplo.
9. **Recomeçar demonstração:** uma ação para vocês (não visível ao avaliador; por exemplo `/comecar?admin=1` com confirmação, e uma rota protegida pelas ferramentas de desenvolvimento ou por um token) que apaga recados, tarefas, alertas e conversas do Seu José, restaura a família fictícia, os remédios, os médicos e a ordem dos avisos do seed, limpa o endereço e a marca "cadastro feito".

## Decisões tomadas depois da revisão (calls do autor do design; o Robério confere)

10. **A trava só existe onde for ligada.** Nova variável `ONBOARDING_REQUIRED=1` na API (desligada por padrão). Com ela desligada, nada muda: bancos de teste e o desenvolvimento seguem como hoje. Com ela ligada (ambiente da demo), a web e a pulseira exigem o cadastro. Um banco recém-semeado começa como "cadastro não feito".
11. **Endereço nos dois lugares.** O cadastro grava o endereço do Seu José onde o incidente lê (`Person.address`) e onde a busca de farmácias lê (o endereço e a cidade do idoso no módulo de voz). A cidade é um campo próprio, preenchido sozinho quando o avaliador usa a localização (a partir das coordenadas) e editável. Se uma das gravações falhar, a resposta é erro e o avaliador tenta de novo; a operação é idempotente, então repetir não duplica nada.
12. **O cadastro roda uma vez.** Depois de feito, `/comecar` leva direto ao Painel. Mudanças depois disso são em Configurações (Perfil, Família, Endereço). Mesmo assim, a gravação é idempotente (rodar de novo com os mesmos dados não quebra nada).
13. **Dados dos fictícios.** O cadastro foi pensado para rodar logo depois do "Recomeçar". Ainda assim, ao trocar Maria/Pedro e remover a Ana, as tarefas abertas deles voltam para "sem responsável" (o mesmo que a remoção de pessoa já faz).
14. **Recomeçar protegido por token.** Nova variável `DEMO_ADMIN_TOKEN`. A rota de recomeçar só existe se ela estiver definida e exige esse token. A tela `/comecar?admin=1` pede o token, confirma ("Isso apaga tudo do teste anterior") e chama a rota. O recomeçar apaga recados, tarefas, alertas, conversas e propostas do agente do Seu José; restaura família, ordem dos avisos, remédios, médicos e endereço do seed (inclusive limpando as marcas de "já semeado"); zera a marca de cadastro feito e os contadores de envio.
15. **Envio de WhatsApp para os cadastrados.** Com a nova variável ligada (`WHATSAPP_ALLOW_FAMILY=1`), as listas fixas do ambiente podem ficar vazias e o agente/os recados continuam ligados; podem receber os números das listas fixas e os telefones dos cuidadores da família atual. O limite de envios por processo sobe para 200 e é zerado pelo recomeçar.
16. **Telefone.** A mesma regra do perfil (formato internacional; 10–11 dígitos sem "+" viram +55). Se a "outra pessoa" tiver o mesmo número do avaliador, a tela avisa na hora e sugere a opção "Você recebe a mensagem e a ligação".
17. **Médicos do seed uma vez só**, como os remédios: uma marca de "médicos já semeados" impede que um médico apagado pela família volte no reinício.

## Deixado para quem construir

- Rotas e formatos exatos da API do cadastro e do recomeçar.
- Como a web lê a marca "cadastro feito" (consulta e cache) e o texto exato dos estados de carregamento e erro.
- Serviço de endereço a partir das coordenadas (precisa ser chamado só quando o avaliador toca no botão, e o endereço sugerido fica editável).
- Layout final das três telas, seguindo o visual atual (Configurações e landing), funcionando em 375 px.
