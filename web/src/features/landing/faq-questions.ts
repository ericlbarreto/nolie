/** The landing FAQ. `web/index.html` repeats it word for word as FAQPage JSON-LD (checked by faq-questions.test.ts). */
export const FAQ_QUESTIONS: { q: string; a: string }[] = [
  {
    q: "Preciso da pulseira para testar?",
    a: "A Nolie foi feita para a pulseira, e tudo funciona nela: a escuta, a detecção de queda e o botão para dizer que está tudo bem. Para testar sem ela, o seu celular simula a pulseira com o microfone e os sensores de movimento dele.",
  },
  {
    q: "Ela fica ouvindo o tempo todo?",
    a: "Sim, ela escuta enquanto está ligada, para entender quando ele fala de um remédio, de uma consulta ou de como está se sentindo. O áudio não fica guardado; a família vê o que virou recado.",
  },
  {
    q: "E se for alarme falso?",
    a: "A pulseira apita e pergunta na tela se está tudo bem. Se ele apertar o botão ou disser “tô bem”, o alerta para e ninguém é incomodado.",
  },
  {
    q: "Precisa de celular por perto?",
    a: "Não. A pulseira usa o Wi-Fi de casa. Fora de casa, ela ainda não consegue avisar ninguém.",
  },
  {
    q: "Quem recebe os avisos?",
    a: "Os familiares que vocês cadastrarem, na ordem que vocês montarem: mensagem no WhatsApp, ligação, ou os dois.",
  },
  {
    q: "A Nolie substitui o SAMU?",
    a: "Não. Se ninguém da família confirmar, ela orienta a ligar para o 192. Em emergência, ligue para o 192.",
  },
  {
    q: "Quanto tempo dura a bateria?",
    a: "Ainda estamos medindo nos testes. A bateria é pequena, então por enquanto o combinado é carregar todo dia.",
  },
];
