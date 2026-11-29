# Onboarding do avaliador — design (v2: um Seu José por avaliador)

Data: 2026-11-29. Decisões: Robério. Base: branch `feat/cadastros` (PR #16), que já tem Família, Remédios, Médicos, Endereço, o WhatsApp do agente, a flag `TWILIO_CALLS` e a escuta contínua da pulseira.

## Por quê

Avaliadores do produto (por exemplo, em São Paulo) vão testar a Nolie sozinhos, sem pulseira física, cada um na sua casa, possivelmente ao mesmo tempo. Hoje qualquer pessoa cai na landing, pode simular queda sem ter dado nenhum contato, e os avisos vão para pessoas fictícias (Maria, Pedro, Ana) de um único Seu José compartilhado. A meta: cada avaliador entra, faz um cadastro **curto e intuitivo**, ganha **o seu próprio Seu José**, e tudo o que testar chega nele de verdade — WhatsApp, ligação, conversa com o agente, recados no Painel — sem esbarrar em outro avaliador.

## Objetivos

- Caminho guiado: landing → "Entrar na plataforma" → cadastro curto → confirmação do Seu José → tela "Pronto" com o link/QR da pulseira no celular e o Painel.
- Cada cadastro cria um idoso de demonstração novo, só daquele avaliador, com família, ordem dos avisos, remédios, médicos, endereço e uma pulseira própria.
- Vários avaliadores ao mesmo tempo, isolados: o Painel, a pulseira, o agente e o WhatsApp de um nunca mostram nem mandam nada do outro.
- Nada da plataforma funciona antes do cadastro (onde a exigência estiver ligada).
- O avaliador recebe de verdade: WhatsApp do alerta de queda, ligação (no mesmo número ou em outro que indicar), recados do agente, e conversa com o agente pelo WhatsApp.
- As telas novas são desenhadas primeiro no Paper e aprovadas pelo Robério antes de qualquer código de interface.

## Não objetivos (agora)

- Atribuição de tarefas para um grupo de várias pessoas (fica para depois).
- Login/senha ou contas de verdade.
- Comprar e configurar o número da Meta e sair do trial da Twilio (configuração de conta).
- Painel de administração para listar avaliadores (só uma limpeza geral protegida, ver 12).

## Anti-objetivos

- Formulário longo: o cadastro principal tem no máximo três blocos curtos.
- O avaliador travado pela autorização do Google: o Google Agenda é opcional.
- Um avaliador vendo ou recebendo algo de outro.
- Qualquer aviso indo para número fictício depois do cadastro.
- Quebrar o fluxo atual de desenvolvimento e testes (o Seu José fixo continua funcionando quando a exigência de cadastro está desligada).

## Restrições

- WhatsApp com número próprio aprovado na Meta; templates fora da janela de 24 h aprovados. Ligação com a Twilio fora do trial (ou `TWILIO_CALLS=off`).
- A API já é por idoso (≈50 rotas em `/api/persons/:personId/...`; módulo de voz e escalada separados por idoso). O que hoje assume um idoso só: as constantes da web `PERSON_ID`, `CAREGIVER_ID`, `DEVICE_ID` (`web/src/lib/api.ts`, usadas em ~27 arquivos); o seed (`api/src/db/seed.ts`, `api/src/voice/seed.ts`), que só cria `person_seu_jose`; e o agente/WhatsApp/proativo que atende `personIds: [demo]` (`api/src/voice/index.ts`).
- Cada pulseira já é um registro (`Device`: `device_id`, `person_id`, hash do token); o serviço de incidentes acha o idoso pela pulseira.
- Uma API por banco.

## Abordagens consideradas

- A. O avaliador assume a família de demonstração única. Simples, mas um segundo avaliador sobrescreve o primeiro. Descartada porque precisa haver avaliadores simultâneos.
- **B. Um Seu José por avaliador (escolhida).** O cadastro cria idoso, família, pulseira e dados do seed para aquele avaliador; a web passa a saber "quem sou eu" por sessão em vez de constantes; o servidor atende todos os idosos de demonstração. Maior, mas é o que garante isolamento.
- C. Só travar a tela guardando o cadastro no navegador. Descartada: não isola nada e perde o cadastro ao abrir a pulseira no celular.

## Decisões

1. **Exigência de cadastro ligável.** Variável `ONBOARDING_REQUIRED=1` na API (padrão desligado). Desligada: tudo como hoje, com o Seu José fixo do seed. Ligada (demo): a web só entra com uma sessão de avaliador; sem sessão, as rotas da plataforma levam a `/comecar`.
2. **Entrada.** Na landing, os botões que levam à plataforma vão para `/comecar` quando não há sessão e para `/painel` quando há.
3. **Sessão do avaliador.** Ao concluir o cadastro, a API devolve `person_id`, `caregiver_id`, `device_id`, o token da pulseira e um **código de acesso** curto. A web guarda isso no navegador e passa a usar esses valores no lugar das constantes (com as constantes como valor padrão quando a exigência está desligada). O mesmo link com o código (por exemplo `/entrar/<código>`) restaura a sessão em outro navegador do próprio avaliador.
4. **Pulseira no celular.** O QR e o link da tela "Pronto" levam a `/pulseira?c=<código>`: o celular resolve o código, guarda a sessão e conecta a pulseira daquele idoso. Sem sessão (e com a exigência ligada), a pulseira mostra "Termine o cadastro no computador para conectar".
5. **Tela `/comecar` (uma tela, três blocos):**
   1. *Você*: nome e WhatsApp (obrigatórios), com uma linha dizendo para que o número serve.
   2. *Numa queda, quem é avisado?*: marcada "Você recebe a mensagem e a ligação"; ou "Outra pessoa recebe a ligação" (nome e telefone). Link discreto "Ajustar tempo entre a mensagem e a ligação" (padrão 2 min; 30 s, 1, 2, 3, 5 min).
   3. *Onde o Seu José mora?*: "Usar minha localização atual" (preenche endereço e cidade a partir das coordenadas, editáveis) ou digitar. Obrigatório.
   Botão "Continuar".
6. **Confirmação (modal):** "Pronto, seu cadastro está feito. O idoso integrado para você é o Seu José." Lista remédios (nome, dose, para que serve) e médicos (nome, especialidade), com "Editar remédios e médicos" (abas de Configurações) e "Continuar".
7. **Tela "Pronto":** uma frase explicando que, sem a pulseira, o celular faz o papel dela; QR e link da pulseira; "Abrir o Painel"; "Conectar Google Agenda (opcional)".
8. **O que o cadastro cria (uma operação no servidor; idempotente pelo mesmo código; sem cadastro parcial visível):** um idoso novo `person_<aleatório>` chamado Seu José; o avaliador como cuidador responsável (WhatsApp ligado; ligação ligada se ele recebe a ligação); se indicada, a outra pessoa só com ligação; a ordem dos avisos 1) WhatsApp do avaliador, 2) ligação para quem foi indicado, com a espera escolhida; o endereço e a cidade nos dois lugares que os leem (alerta e busca de farmácias); os remédios do seed (Losartana/pressão, Metformina/diabetes) e médicos do seed (por exemplo Dra. Helena Costa, cardiologista, e um clínico geral, com telefones de exemplo); uma pulseira nova com token próprio; a marca "cadastro feito".
9. **Atender vários idosos no servidor.** O agente do WhatsApp, as mensagens proativas e a lista do laboratório passam a considerar todos os idosos de demonstração cadastrados (e o Seu José fixo quando a exigência está desligada). Uma mensagem que chega pelo WhatsApp é ligada ao idoso pelo telefone de quem escreveu.
10. **Um telefone por cadastro.** O WhatsApp do avaliador (e o da outra pessoa) não pode estar em outro cadastro ativo; se estiver, a tela explica e oferece "continuar com o cadastro existente" (abre a sessão daquele idoso por um link enviado no próprio WhatsApp) — nunca dois idosos para o mesmo número.
11. **Quem pode receber WhatsApp de verdade.** Com `WHATSAPP_ALLOW_FAMILY=1`, as listas fixas (`AGENT_WHATSAPP_ALLOW_TO`, `VOICE_WHATSAPP_ALLOW`) podem ficar vazias sem desligar o agente e os recados; podem receber os números das listas e os telefones dos cuidadores cadastrados. O limite de envios passa a ser por idoso (por exemplo 100) em vez de 20 por processo.
12. **Limites e limpeza.** No máximo 20 idosos de demonstração ativos (o 21º cadastro vê "As vagas de teste acabaram, fale com a equipe"). "Sair e recomeçar" (para o avaliador, em Configurações) apaga a sessão no navegador e desativa o idoso dele. Uma limpeza geral (`DEMO_ADMIN_TOKEN`) desativa todos os idosos de demonstração e apaga seus dados.
13. **Telefone.** Mesma regra do perfil (formato internacional; 10–11 dígitos sem "+" viram +55). Se a outra pessoa tiver o número do avaliador, a tela avisa na hora e sugere "Você recebe a mensagem e a ligação".
14. **Seed por idoso.** As funções de seed passam a receber o idoso; remédios e médicos entram uma vez só por idoso (marcas de "já semeado"), para não voltarem depois de apagados.
15. **Paper primeiro.** Antes de código de interface: desenhar no Paper, na página "Telas", a tela `/comecar` (com a opção "outra pessoa" aberta e fechada), o modal do Seu José e a tela "Pronto", no computador e no celular (375 px), no visual atual (Onest, branco, roxo escuro, papel lilás claro; sem sidebar). O Robério aprova antes da implementação da web.

## Decisões após a segunda revisão

16. **Isolamento forte (Robério).** Com `ONBOARDING_REQUIRED=1`, o código de acesso do avaliador é a credencial dele, conferida pela API: toda rota de idoso (`/api/persons/:personId/...`, incidentes, alertas, clipes, conversas, tarefas, configurações) só responde se o código pertencer àquele idoso (403 caso contrário); o canal ao vivo do Painel só entrega eventos do idoso do código; a pulseira só conecta com o token da pulseira daquele idoso. A web manda o código em todas as chamadas no lugar do token compartilhado. Com a exigência desligada, o comportamento atual (token único `DEMO_TOKEN`) continua.
17. **Verificação do WhatsApp (Robério).** Ao tocar em "Continuar", a Nolie manda ao WhatsApp do avaliador um código de 6 dígitos (template de autenticação aprovado na Meta); o cadastro só é criado depois que o avaliador digita o código certo. Isso prova o número, impede cadastrar o número de outra pessoa e abre a janela de 24 h do WhatsApp. Limites: código vale 10 min, até 5 tentativas, até 3 envios por número por hora; o consentimento de WhatsApp fica registrado com a data da verificação. O telefone da "outra pessoa" (só ligação) não é verificado.
18. **Seu José fixo com a exigência ligada:** fica desligado (não recebe avisos, não conta nas vagas, não bloqueia telefones).
19. **"Outra pessoa" só recebe ligação** e o número dela pode se repetir entre cadastros (por exemplo, um telefone da equipe). Só o WhatsApp do avaliador é único entre cadastros ativos.
20. **Validade:** cada Seu José de demonstração fica ativo até 7 dias depois do último uso; ao expirar, sair ou na limpeza geral, é desativado: some das rotas, do agente, do proativo e da pulseira, e libera a vaga e o telefone.
21. **Código de acesso:** um só para computador e celular, válido enquanto o Seu José estiver ativo, longo e aleatório o bastante para não ser adivinhado; o código curto de 6 dígitos é só para verificar o WhatsApp.

22. **Relatório para o Eric (entrega final).** O Eric configura a Meta e a Twilio e não tem contexto desta feature. Ao fim da implementação, um relatório detalhado e autocontido: o que a feature faz e por quê; cada configuração necessária na Meta (número próprio, templates com nome, categoria, idioma, texto e variáveis exatos — autenticação de 6 dígitos, alerta de queda com botões, mensagens do agente fora da janela —, webhook e campos assinados) e na Twilio (sair do trial, número, o que os webhooks esperam); todas as variáveis de ambiente novas e alteradas com exemplo; um roteiro de teste passo a passo com o resultado esperado em cada passo; e como diagnosticar as falhas mais prováveis (template não aprovado, fora da janela de 24 h, número não verificado, webhook sem assinatura).

## Decisões após a revisão do plano (Robério aprovou as três primeiras)

23. **Entrega em duas partes.** Parte 1 (primeiro): cadastro com verificação, um Seu José por avaliador, isolamento forte, celular como pulseira, WhatsApp funcionando. Parte 2 (depois): expiração automática, reabrir em outro aparelho, limpeza geral, endereço pela localização atual.
24. **Verificação invertida (substitui o envio do código pela Nolie da decisão 17).** A tela mostra um código de 6 dígitos e o botão "Confirmar pelo WhatsApp", que abre `wa.me/<número da Nolie>?text=NOLIE 482913`. O avaliador só aperta enviar; o webhook acha o código pendente, liga ao número de quem mandou e a tela (que consulta o estado) avança sozinha. Prova o número, não depende de template aprovado e abre a janela de 24 h do WhatsApp. Limites: código vale 10 min; por IP e um limite global de cadastros por hora.
25. **Palco em ambiente separado.** A apresentação com a pulseira física roda num deploy com `ONBOARDING_REQUIRED=0` (como hoje). O modo avaliador não precisa aceitar o M5Stick.
26. **Celular como pulseira pela credencial do avaliador:** `/ws/device` aceita o código de acesso e só a pulseira daquele idoso; não existe token de pulseira separado na web.
27. **WhatsApp recebido só pelo dono verificado:** no modo avaliador, uma mensagem que chega é ligada ao idoso pelo telefone verificado do dono; o telefone do dono não muda sem nova verificação; nenhum membro pode usar o telefone do dono de outro cadastro ativo.
28. **Bloqueio por padrão:** no modo avaliador, toda rota `/api` e `/ws` exige um código válido, exceto uma lista pública curta (cadastro, `/c/`, `/v1/check/`, callback do Google, `/health`, webhooks); rotas de teste e laboratório não sobem nesse modo; o áudio da queda e o `.ics` usam link assinado temporário.
29. **Validade de 14 dias** (cobre até a final). Ao sair ou expirar, o nome e o telefone do avaliador são apagados dos registros.
30. **Tela "Pronto"** ganha um roteiro de 4 passos ("Diga: o remédio da pressão tá acabando", "Mande um oi para a Nolie no WhatsApp", "Simule uma queda", "Pergunte ao agente aqui") e o aviso de que o Google Agenda pode pedir liberação. ~~O Seu José novo começa sem histórico (nada de dado inventado como real).~~ Substituído na Parte 2 a pedido do usuário: o Seu José novo já chega com uma semana de recados sintéticos (ontem: uma queda resolvida pelo avaliador, um recado de consulta, um de remédio e um de saúde; nos dias antes, mais recados de Saúde, Remédio e Consulta), para o diário do Painel e os Insights abrirem preenchidos. Tudo final (nada pendente, nada é enviado), apagado ao sair ou expirar; o rodapé "Dados sintéticos" cobre, sem selo extra. Texto e formas em `api/src/onboarding/seed-history.ts`.
31. **Médicos do seed** usam o número verificado do avaliador, marcados "seu número, para teste", para a mensagem ao médico chegar nele. O calendário compartilhado da equipe (`GOOGLE_CALENDAR_ID`) não vale para os idosos de demonstração.
32. **Eric primeiro:** uma checklist curta para o Eric (número próprio, templates, Twilio, Google, variáveis) sai antes de qualquer código, por causa do tempo de aprovação; o relatório completo continua no fim.

## Deixado para quem construir

- Formato exato das rotas novas (cadastro, resolver código, sair, limpeza geral) e do código de acesso (curto, difícil de adivinhar).
- Como a web troca as constantes por sessão com o menor impacto (um provedor/um módulo único lido por todos), mantendo os testes.
- Serviço de endereço a partir das coordenadas (chamado só quando o avaliador toca no botão).
- Textos de carregamento e erro; layout final seguindo o Paper aprovado.
