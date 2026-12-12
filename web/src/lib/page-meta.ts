/**
 * The tab title and meta description of each screen. index.html carries the landing's; the other screens
 * share that one HTML file, so without this every screen showed the landing's title (to people, tabs and
 * crawlers that run JavaScript). `pageMeta` picks by path; `applyPageMeta` writes it into the document.
 */
export interface PageMeta {
  title: string;
  description: string;
}

const SITE = "Nolie";

export const LANDING_META: PageMeta = {
  title: "Nolie · pulseira que detecta quedas e chama a família",
  // Same text as index.html's <meta name="description">: the landing keeps what the static HTML says.
  description: "Nolie: uma pulseira que percebe a queda, pergunta se está tudo bem e chama a família até alguém responder.",
};

const BY_PATH: ReadonlyArray<[RegExp, PageMeta]> = [
  [/^\/$/, LANDING_META],
  [/^\/comecar\/agenda$/, { title: `Conectar o Google Agenda · ${SITE}`, description: "Último passo do cadastro: conectar o Google Agenda para a Nolie lembrar consultas e remédios." }],
  [/^\/comecar$/, { title: `Comece o teste em 2 minutos · ${SITE}`, description: "Cadastro rápido para testar a Nolie como alguém da família: quem é avisado numa queda e onde o idoso mora." }],
  [/^\/pronto$/, { title: `Cadastro pronto · ${SITE}`, description: "Seu teste da Nolie está pronto: abra a pulseira no celular e veja o painel da família." }],
  [/^\/entrar(\/|$)/, { title: `Entrar · ${SITE}`, description: "Entre de novo no seu teste da Nolie pelo seu link de acesso." }],
  [/^\/pulseira$/, { title: `Pulseira virtual · ${SITE}`, description: "O celular faz o papel da pulseira: ouve recados, percebe uma queda e avisa a família." }],
  [/^\/entrada$/, { title: `Apresentação · ${SITE}`, description: LANDING_META.description }],
  [/^\/video$/, { title: `Vídeo · ${SITE}`, description: LANDING_META.description }],
  [/^\/painel\/quem-cuida$/, { title: `Quem cuida · ${SITE}`, description: "Quem da família recebe os avisos da Nolie." }],
  [/^\/painel$/, { title: `Painel da família · ${SITE}`, description: "O dia do idoso, quedas, recados e remédios num só lugar." }],
  [/^\/insights$/, { title: `Insights · ${SITE}`, description: "Resumo da semana: quedas, sono, remédios e recados." }],
  [/^\/alerta\//, { title: `Alerta de queda · ${SITE}`, description: "Quem já foi avisado e o que fazer agora." }],
  [/^\/agente\/tarefas/, { title: `Tarefas · ${SITE}`, description: "O que a Nolie está fazendo pela família." }],
  [/^\/agente\/recados/, { title: `Recados · ${SITE}`, description: "Os recados que o idoso deixou para a família." }],
  [/^\/config(\/|$)/, { title: `Configurações · ${SITE}`, description: "Seu perfil, a família, a pulseira e os aplicativos conectados." }],
];

/** The title and description for a path; unknown paths get the landing's. */
export function pageMeta(pathname: string): PageMeta {
  const path = pathname.replace(/\/+$/, "") || "/"; // "/comecar/" is served as "/comecar"
  return BY_PATH.find(([re]) => re.test(path))?.[1] ?? LANDING_META;
}

/** Writes the path's title and meta description into the document. */
export function applyPageMeta(pathname: string, doc: Document = document): void {
  const meta = pageMeta(pathname);
  if (doc.title !== meta.title) doc.title = meta.title;
  const tag = doc.querySelector('meta[name="description"]');
  if (tag && tag.getAttribute("content") !== meta.description) tag.setAttribute("content", meta.description);
}
