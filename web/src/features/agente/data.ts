/**
 * Fixtures for the Agente screen. Seu José, Maria, Pedro, Ana and the places
 * are fictional (the demo address is fictional; place names are used only to
 * build a Google Maps search link).
 */

/** The demo people are `maria`, `pedro`, `ana`; with the API on it is the server's caregiver id. */
export type PersonId = string;
export type Category = "Remédio" | "Consulta" | "Saúde" | "Pedido" | "Sono";

export interface Person {
  id: PersonId;
  name: string;
  role: string;
  initial: string;
  /** Extra hint shown in the "Pedir para quem?" menu. */
  menuHint?: string;
}

export const people: Person[] = [
  { id: "maria", name: "Maria", role: "filha", initial: "M" },
  { id: "pedro", name: "Pedro", role: "filho", initial: "P", menuHint: "mora a 2 km" },
  { id: "ana", name: "Ana", role: "neta", initial: "A" },
];

export interface Place {
  name: string;
  distance: string;
  detail: string;
  /** Query for the "Ver rota" Google Maps search link. */
  mapsQuery: string;
}

export type Ownership =
  | { kind: "none" }
  | { kind: "person"; person: PersonId; since: string; via?: string }
  | { kind: "group" };

/** A pharmacy near the home, as the search found it. */
export interface NearbyPharmacy { name: string; address: string; distance: string; hours?: string; routeUrl?: string; lat?: number; lon?: number }

/** What the price search found, with its source and time. Only the server provides it. */
export interface PriceInfo {
  /** `web` = found by a web search just now; `demo_recorded` = a recorded EXAMPLE, not real prices. */
  source: "web" | "demo_recorded";
  foundAt: string;
  offers: { store: string; price: string; url: string }[];
}

export interface Task {
  id: string;
  category: Category;
  requestedAt: string;
  title: string;
  /** Short label used in "Quem cuida do quê". */
  short: string;
  /** What Seu José said, already in quotes. */
  quote: string;
  /** Extra line shown instead of the quote (appointment: place and address). */
  detail?: string;
  place?: Place;
  /** Every pharmacy found near the home (server data), nearest first, with coordinates for the map when known. */
  pharmacies?: NearbyPharmacy[];
  /** The home the distances were measured from (server data). */
  home?: { lat: number; lon: number };
  /** The offers found for this medicine, when the agent searched. */
  prices?: PriceInfo;
  /** The message this task came from (server data): its detail has what the agent did. */
  eventId?: string;
  /** Decided by the server: 3 nobody has it, 2 asked in the group, 1 someone is on it, 0 done. */
  importance?: number;
  owner: Ownership;
  done?: { by: PersonId; when: string; quoteWhen: string };
}

export const initialTasks: Task[] = [
  {
    id: "remedio",
    category: "Remédio",
    requestedAt: "9h12",
    title: "Comprar o remédio da pressão",
    short: "Remédio da pressão",
    quote: "\"O remédio da pressão tá acabando\"",
    place: {
      name: "Drogaria da Vila",
      distance: "400 m",
      detail: "Rua das Acácias, 120 · aberta até 22h · (11) 5555-0142",
      mapsQuery: "Drogaria da Vila, Rua das Acácias, 120",
    },
    // Demo map: a made-up home and three made-up pharmacies around it.
    home: { lat: -8.0476, lon: -34.877 },
    pharmacies: [
      { name: "Drogaria da Vila", address: "Rua das Acácias, 120", distance: "400 m", hours: "aberta até 22h", lat: -8.0449, lon: -34.8791 },
      { name: "Farmácia Central", address: "Av. Central, 55", distance: "700 m", lat: -8.0511, lon: -34.8722 },
      { name: "Droga Popular", address: "Rua Verde, 12", distance: "950 m", lat: -8.0402, lon: -34.8724 },
    ],
    owner: { kind: "none" },
  },
  {
    id: "consulta",
    category: "Consulta",
    requestedAt: "10h40",
    title: "Levar à consulta de quinta, 15h",
    short: "Consulta de quinta",
    quote: "\"Minha consulta ficou pra quinta às três\"",
    detail: "Hospital Santa Clara · Av. Central, 900",
    owner: { kind: "person", person: "maria", since: "às 10h52", via: "pelo WhatsApp" },
  },
  {
    id: "lampada",
    category: "Pedido",
    requestedAt: "ontem",
    title: "Trocar a lâmpada da cozinha",
    short: "Lâmpada da cozinha",
    quote: "\"Preciso de alguém pra trocar a lâmpada\"",
    owner: { kind: "person", person: "pedro", since: "ontem" },
    done: { by: "pedro", when: "ontem, 18h", quoteWhen: "ontem" },
  },
];

/* ------------------------------------------------------------------ Recados */

export interface Recado {
  id: string;
  time: string;
  quote: string;
  /** What the agent did with it. */
  action: string;
  category: Category;
  /** When the recado became a task, its status comes from that task. */
  taskId?: string;
  /** Fixed status when there is no task. */
  status?: string;
  /** Decided by the server: 3 emergency, 2 waits for a caregiver or failed, 1 working, 0 ordinary. Missing in the demo data. */
  importance?: number;
  /** Links that prove what the agent did (server data only). */
  proof?: { googleLink?: string; agendaIcs?: string; prices?: PriceInfo };
}

/**
 * Today's messages. The 11h05 action in Paper also said the agent made fall
 * detection more sensitive and crossed it with near-falls; both are out of
 * scope (open decision Q18, near-falls not shipped), so they were removed.
 */
export const recadosHoje: Recado[] = [
  {
    id: "r-1105",
    time: "11h05",
    quote: "\"Tô meio tonto hoje\"",
    action: "Agente registrou o relato e avisou a Maria.",
    category: "Saúde",
    status: "Maria viu",
  },
  {
    id: "r-1040",
    time: "10h40",
    quote: "\"Minha consulta ficou pra quinta às três\"",
    action: "Agente criou o evento de quinta, 15h, no Hospital Santa Clara e perguntou no grupo quem leva.",
    category: "Consulta",
    taskId: "consulta",
  },
  {
    id: "r-0912",
    time: "9h12",
    quote: "\"O remédio da pressão tá acabando\"",
    action: "Agente pôs na lista de compras e avisou a Maria. 3 farmácias a menos de 1 km.",
    category: "Remédio",
    taskId: "remedio",
  },
];

export interface WeekDay {
  short: string;
  date: number;
  count: number;
  today?: boolean;
}

export const weekDays: WeekDay[] = [
  { short: "Seg", date: 9, count: 1 },
  { short: "Ter", date: 10, count: 0 },
  { short: "Qua", date: 11, count: 1 },
  { short: "Qui", date: 12, count: 0 },
  { short: "Sex", date: 13, count: 1 },
  { short: "Sáb", date: 14, count: 1 },
  { short: "Hoje", date: 15, count: 3, today: true },
];

export interface WeekGroup {
  id: string;
  label: string;
  today?: boolean;
  items: { time: string; quote: string; category: Category; taskId?: string }[];
}

export const weekGroups: WeekGroup[] = [
  {
    id: "d15",
    label: "Domingo, 15 · hoje",
    today: true,
    items: [
      { time: "11h05", quote: "\"Tô meio tonto hoje\"", category: "Saúde" },
      { time: "10h40", quote: "\"Minha consulta ficou pra quinta às três\"", category: "Consulta", taskId: "consulta" },
      { time: "9h12", quote: "\"O remédio da pressão tá acabando\"", category: "Remédio", taskId: "remedio" },
    ],
  },
  {
    id: "d14",
    label: "Sábado, 14",
    items: [{ time: "16h30", quote: "\"Preciso de alguém pra trocar a lâmpada\"", category: "Pedido", taskId: "lampada" }],
  },
  {
    id: "d13",
    label: "Sexta, 13",
    items: [{ time: "16h20", quote: "\"Fiquei tonto quando levantei do sofá\"", category: "Saúde" }],
  },
  {
    id: "d11",
    label: "Quarta, 11",
    items: [{ time: "14h05", quote: "\"Tô meio tonto depois do almoço\"", category: "Saúde" }],
  },
  {
    id: "d9",
    label: "Segunda, 9",
    items: [{ time: "8h40", quote: "\"Dormi mal essa noite\"", category: "Sono" }],
  },
];

/* ----------------------------------------------------------------- Insights */

/** Dizziness reports per day, Monday to Sunday. Near-falls are out of scope. */
export const dizzinessByDay = [
  { label: "S", count: 0 },
  { label: "T", count: 0 },
  { label: "Q", count: 1 },
  { label: "Q", count: 0 },
  { label: "S", count: 1 },
  { label: "S", count: 0 },
  { label: "D", count: 1, today: true },
];

/* ------------------------------------------------------------ Conversations */

export interface ChartBlock {
  type: "chart";
  kind: "bars";
  title: string;
  unit: string;
  points: { label: string; value: number }[];
}

/** A proposal the agent wants the caregiver to confirm or cancel. */
export interface ConfirmBlock {
  type: "confirm";
  proposal_id: string;
  label: string;
  kind?: "create_task" | "claim_task" | "task_done";
}

export type AgentBlock = ChartBlock | ConfirmBlock;

export type ChatMessage =
  | { id: string; from: "user"; text: string }
  | { id: string; from: "agent"; paragraphs: string[]; actions?: AgentAction[]; blocks?: AgentBlock[] };

export type AgentAction = { label: string } & (
  | { kind: "take"; taskId: string }
  | { kind: "ask"; text: string }
);

export type DayGroup = "Hoje" | "Ontem" | "Esta semana";

export interface Conversation {
  id: string;
  title: string;
  day: DayGroup;
  /** "15h02 · Maria" inside the modal. */
  meta: string;
  /** "Hoje, 15h02 · Maria" in the side list. */
  sideMeta: string;
  messages: ChatMessage[];
}

export const initialConversations: Conversation[] = [
  {
    id: "c-semana",
    title: "Como foi a semana?",
    day: "Hoje",
    meta: "15h02 · Maria",
    sideMeta: "Hoje, 15h02 · Maria",
    messages: [
      { id: "m1", from: "user", text: "Como foi a semana do meu pai?" },
      {
        id: "m2",
        from: "agent",
        paragraphs: [
          "Foi uma semana tranquila, com dois pontos de atenção:",
          "• Ele disse 3 vezes que estava tonto: quarta, sexta e hoje.\n• O remédio da pressão está acabando e ninguém assumiu a compra.",
          "A consulta de quinta, 15h, já tem a Maria para levar. Vale levar os relatos de tontura.",
        ],
        actions: [
          { label: "Eu compro o remédio", kind: "take", taskId: "remedio" },
          { label: "Resumo para o médico", kind: "ask", text: "Resumo para o médico" },
        ],
      },
      { id: "m3", from: "user", text: "Quando ele ficou tonto?" },
      {
        id: "m4",
        from: "agent",
        paragraphs: [
          "Quarta às 14h05, depois do almoço; sexta às 16h20, quando levantou do sofá; e hoje às 11h05. Nas três ele mesmo contou à pulseira.",
        ],
      },
    ],
  },
  {
    id: "c-consulta",
    title: "Quem leva na consulta?",
    day: "Hoje",
    meta: "10h50 · Maria",
    sideMeta: "Hoje, 10h50 · Maria",
    messages: [
      { id: "m1", from: "user", text: "Quem leva na consulta?" },
      {
        id: "m2",
        from: "agent",
        paragraphs: [
          "Perguntei no grupo da família. A Maria respondeu primeiro e ficou com a consulta de quinta, 15h, no Hospital Santa Clara.",
        ],
      },
    ],
  },
  {
    id: "c-sono",
    title: "Ele dormiu bem?",
    day: "Ontem",
    meta: "8h15 · Pedro",
    sideMeta: "Ontem, 8h15 · Pedro",
    messages: [
      { id: "m1", from: "user", text: "Ele dormiu bem?" },
      {
        id: "m2",
        from: "agent",
        paragraphs: [
          "Ele levantou no horário de sempre. Na segunda ele contou que dormiu mal; desde então não falou mais nada sobre sono.",
        ],
      },
    ],
  },
  {
    id: "c-remedio",
    title: "Remédio da pressão",
    day: "Esta semana",
    meta: "Qua, 19h30 · Ana",
    sideMeta: "Qua, 19h30 · Ana",
    messages: [
      { id: "m1", from: "user", text: "Quanto tempo ainda dura o remédio da pressão?" },
      {
        id: "m2",
        from: "agent",
        paragraphs: [
          "Pelo que ele contou, deve acabar até quarta. A Drogaria da Vila fica a 400 m e abre até 22h.",
        ],
        actions: [{ label: "Eu compro o remédio", kind: "take", taskId: "remedio" }],
      },
    ],
  },
  {
    id: "c-medico",
    title: "Resumo para o médico",
    day: "Esta semana",
    meta: "Seg, 9h10 · Maria",
    sideMeta: "Seg, 9h10 · Maria",
    messages: [
      { id: "m1", from: "user", text: "Resumo para o médico" },
      {
        id: "m2",
        from: "agent",
        paragraphs: [
          "Separei o que ele contou para levar à consulta: dormiu mal na segunda. Não é diagnóstico: leve as dúvidas ao médico.",
        ],
      },
    ],
  },
];

export const suggestions = ["Como ele passou a noite?", "Tem alguma pendência?"];

/**
 * Canned agent replies. The agent records and organises; it never diagnoses
 * or recommends medication.
 */
const replies: { match: RegExp; paragraphs: string[]; actions?: AgentAction[] }[] = [
  {
    match: /noite|dormiu|sono/i,
    paragraphs: [
      "Ele levantou às 7h10, no horário de sempre, e não mandou nenhum recado durante a noite.",
      "Se quiser, eu anoto para perguntar a ele como dormiu.",
    ],
  },
  {
    match: /pend[eê]ncia|falta|aberto/i,
    paragraphs: [
      "Uma pendência sem responsável: comprar o remédio da pressão. A Drogaria da Vila fica a 400 m e abre até 22h.",
      "A consulta de quinta, 15h, já está com a Maria.",
    ],
    actions: [{ label: "Eu compro o remédio", kind: "take", taskId: "remedio" }],
  },
  {
    match: /m[eé]dico|resumo|consulta/i,
    paragraphs: [
      "Para a consulta de quinta: ele disse 3 vezes que estava tonto (quarta, sexta e hoje) e que dormiu mal na segunda.",
      "Não é diagnóstico: leve as dúvidas ao médico.",
    ],
  },
  {
    match: /tont|tonto|tontura/i,
    paragraphs: [
      "Ele falou de tontura 3 vezes esta semana: quarta depois do almoço, sexta ao levantar do sofá e hoje às 11h05.",
      "Não é diagnóstico: leve as dúvidas ao médico.",
    ],
  },
  {
    match: /rem[eé]dio|farm[aá]cia/i,
    paragraphs: ["O remédio da pressão deve acabar até quarta. A Drogaria da Vila fica a 400 m e abre até 22h."],
    actions: [{ label: "Eu compro o remédio", kind: "take", taskId: "remedio" }],
  },
];

export function cannedReply(text: string): { paragraphs: string[]; actions?: AgentAction[] } {
  const hit = replies.find((r) => r.match.test(text));
  if (hit) return { paragraphs: hit.paragraphs, actions: hit.actions };
  return {
    paragraphs: [
      "Anotei. Por enquanto eu respondo sobre os recados do Seu José, as tarefas da família e o que a pulseira mediu.",
    ],
  };
}

export const AGENT_DELAY_MS = 900;

export function mapsUrl(query: string) {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}
