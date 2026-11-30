/**
 * The event scene ("Agente em ação"): which of the six layouts a message gets, which lanes it shows and, at a given
 * moment of the replay, how far each lane is. Pure functions, so the screen and the tests read the same rules.
 * The data is the server's message detail (`GET /api/persons/:id/messages/:eventId`); every new field may be missing.
 */

export type StepStatus = "pending" | "running" | "done" | "failed" | "needs_confirmation" | "cancelled";

export interface SceneStep {
  id: string;
  kind: string;
  label: string;
  status: StepStatus | string;
  created_at?: string | null;
  started_at?: string | null;
  finished_at?: string | null;
  error?: string | null;
  needs_caregiver?: boolean;
  reason?: string | null;
  summary?: string | null;
  result?: Record<string, unknown> | null;
}

export interface Ask {
  id: string;
  kind: "hour" | "call_family";
  question: string;
  status: "open" | "answered" | "expired" | "no_answer";
  deadline?: string | null;
  answer?: string | null;
  answered_at?: string | null;
  day?: string | null;
}

export interface Interpretation {
  id: "a" | "b" | "c";
  title: string;
  sub: string;
  kind: "event" | "record" | "nothing";
  steps: Array<{ title: string; sub: string }>;
}

export interface Incident {
  id: string;
  type: string;
  status: string;
  opened_at: string;
  closed_at?: string | null;
  resolution?: string | null;
  calls: Array<{ name: string; channel: string; status: string; at: string }>;
}

export interface SceneDetail {
  id: string;
  type: string;
  status: string;
  held?: boolean;
  confidence?: number;
  at?: string;
  heard_at?: string | null;
  quote?: string;
  transcript: string | null;
  urgent?: boolean;
  understood: {
    medication: { name: string | null; dose: string | null; alias: string | null; suggested: string | null } | null;
    exam: string | null;
    when: { iso: string | null; text: string | null; assumed: boolean } | null;
    body_part: string | null;
    symptom: string | null;
  };
  plan: { source: string | null; steps: SceneStep[] };
  ask?: Ask | null;
  interpretations?: Interpretation[] | null;
  interpretation?: string | null;
  companion?: { caregiver_id: string; name: string; at: string } | null;
  companion_declined?: string[];
  call_reason?: "yes" | "no_answer" | null;
  caregivers?: Array<{ id: string; name: string }>;
  incident?: Incident | null;
  falls_7d?: Array<{ at: string; type: string }>;
}

export type Variant = "remedio" | "consulta" | "faltou-hora" | "conferir" | "socorro" | "dor" | "generico";
export type Tone = "lilac" | "red" | "amber";

/** Which layout a message gets. The order matters: an emergency wins over anything else. */
export function variantOf(d: SceneDetail): Variant {
  if (d.urgent || d.type === "urgent" || d.incident) return "socorro";
  if (d.interpretations && d.interpretations.length > 0 && !d.interpretation) return "conferir";
  if (d.ask?.kind === "hour") return "faltou-hora";
  if (d.ask?.kind === "call_family" || (d.type === "pain" && !!d.call_reason)) return "dor";
  if (d.type === "medication_out") return "remedio";
  if (d.type === "appointment" || d.type === "exam_to_schedule") return "consulta";
  return "generico";
}

export const toneOf = (v: Variant): Tone => (v === "socorro" ? "red" : v === "dor" || v === "conferir" ? "amber" : "lilac");

/** The steps that end the run and gather the others (the family message, the check request). */
const CONVERGE = new Set(["whatsapp", "checker_request"]);
export const isConverge = (s: SceneStep) => CONVERGE.has(s.kind);

export interface SceneLayout {
  /** The lanes side by side, fanning out of the agent. */
  lanes: SceneStep[];
  /** The step they converge into (usually the WhatsApp to the family), or null. */
  converge: SceneStep | null;
  /** True when the lanes run one after the other (numbered 1, 2, 3). */
  sequential: boolean;
}

/** The lanes come from the plan; the "faltou a hora" layout numbers them, the others run in parallel. */
export function layoutOf(d: SceneDetail, v: Variant = variantOf(d)): SceneLayout {
  const steps = d.plan.steps.filter((s) => s.status !== "cancelled" || d.status === "rejected");
  const converge = steps.find(isConverge) ?? null;
  const lanes = steps.filter((s) => s !== converge).slice(0, 3);
  return { lanes, converge, sequential: v === "faltou-hora" };
}

/* ------------------------------------------------------------------ time */

const ms = (iso: string | null | undefined) => (iso ? Date.parse(iso) : NaN);

/** When the run started: the moment the wristband heard him (older servers: the message time). */
export const originOf = (d: SceneDetail): number => {
  const t = ms(d.heard_at ?? d.at ?? null);
  if (Number.isFinite(t)) return t;
  const starts = d.plan.steps.map((s) => ms(s.created_at ?? s.started_at)).filter(Number.isFinite);
  return starts.length ? Math.min(...starts) : 0;
};

export interface LaneTiming { start: number; end: number | null }

/** Start and end of a step, in ms since the origin. A step that never started or ended has null where it is unknown. */
export function timingOf(s: SceneStep, origin: number): LaneTiming {
  const start = ms(s.started_at ?? s.created_at);
  const end = ms(s.finished_at);
  return { start: Number.isFinite(start) ? Math.max(0, start - origin) : 0, end: Number.isFinite(end) ? Math.max(0, end - origin) : null };
}

/** From the fall to the last finished step, in ms; null while something still runs or nothing finished. */
export function totalMs(d: SceneDetail): number | null {
  const origin = originOf(d);
  // The lanes on screen (an emergency has no plan: its lanes come from the alert), plus the step they converge into.
  const { lanes, converge } = lanesOf(d);
  const steps: SceneStep[] = [...lanes, ...(converge ? [converge] : [])].filter((s) => s.status !== "cancelled");
  if (steps.length === 0 || steps.some((s) => s.status === "running" || s.status === "pending")) return null;
  const ends = steps.map((s) => timingOf(s, origin).end).filter((e): e is number => e !== null);
  const total = ends.length ? Math.max(...ends) : 0;
  return total > 0 ? total : null; // nothing timed (only made-up lanes): no counter, no replay
}

/** "10,8 s", "1 min 4 s". */
export function formatSeconds(totalMsValue: number): string {
  const s = totalMsValue / 1000;
  if (s < 60) return `${s.toFixed(1).replace(".", ",")} s`;
  const m = Math.floor(s / 60);
  return `${m} min ${Math.round(s - m * 60)} s`;
}

/** Replays longer than this are sped up to fit. */
export const REPLAY_MAX_MS = 12_000;
export const replaySpeed = (total: number) => (total > REPLAY_MAX_MS ? total / REPLAY_MAX_MS : 1);

export type LaneState = "queued" | "working" | "waiting" | "done" | "failed";

/** How a lane looks at time `t` of the replay (ms since the origin). `t = Infinity` means "now, live". */
export function laneStateAt(s: SceneStep, origin: number, t: number): { state: LaneState; progress: number } {
  const final: LaneState =
    s.status === "done" ? "done" : s.status === "failed" ? "failed" : s.status === "needs_confirmation" ? "waiting" : s.status === "running" ? "working" : "queued";
  if (t === Number.POSITIVE_INFINITY) return { state: final, progress: final === "done" || final === "failed" ? 1 : final === "working" ? 0.6 : 0 };
  if (final === "waiting" || final === "queued") return { state: final, progress: 0 };
  const { start, end } = timingOf(s, origin);
  if (t < start) return { state: "queued", progress: 0 };
  if (end === null) return { state: "working", progress: 0.6 };
  if (t >= end) return { state: final, progress: 1 };
  return { state: "working", progress: end > start ? (t - start) / (end - start) : 1 };
}

/* ---------------------------------------------------------------- words */

const SPECIALTY = /\b(cardiologista|dentista|ortopedista|oftalmologista|dermatologista|neurologista|geriatra|urologista|ginecologista|endocrinologista|psiquiatra|cl[ií]nico geral|otorrino\w*|nutricionista|oncologista|reumatologista)\b/i;

/** The parts of the phrase to highlight: the medicine, the specialty and the day/hour he said. Literal, never rewritten. */
export function highlights(d: SceneDetail): string[] {
  const out: string[] = [];
  const u = d.understood;
  const m = u.medication;
  if (m?.alias) out.push(m.alias);
  if (m?.suggested) out.push(m.suggested);
  if (m?.name) out.push(m.name);
  if (u.when?.text) out.push(u.when.text);
  if (u.body_part) out.push(u.body_part);
  if (u.symptom) out.push(u.symptom);
  const sp = (d.transcript ?? "").match(SPECIALTY);
  if (sp) out.push(sp[0]);
  if (d.type === "urgent" || d.urgent) for (const w of ["socorro", "caí", "me ajuda", "não consigo levantar"]) out.push(w);
  if (d.type === "pain") for (const w of ["muita dor", "dor forte", "dói muito"]) out.push(w);
  return [...new Set(out.filter((x) => x && x.trim().length >= 2))];
}

/** Splits the phrase into plain and highlighted pieces (case and accents ignored when looking, kept when showing). */
export function splitHighlights(text: string, marks: readonly string[]): Array<{ text: string; mark: boolean }> {
  const fold = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
  const folded = fold(text);
  const ranges: Array<[number, number]> = [];
  for (const m of marks) {
    const f = fold(m);
    let i = folded.indexOf(f);
    while (i >= 0 && f) {
      ranges.push([i, i + f.length]);
      i = folded.indexOf(f, i + f.length);
    }
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else merged.push([...r]);
  }
  const out: Array<{ text: string; mark: boolean }> = [];
  let at = 0;
  for (const [a, b] of merged) {
    if (a > at) out.push({ text: text.slice(at, a), mark: false });
    out.push({ text: text.slice(a, b), mark: true });
    at = b;
  }
  if (at < text.length) out.push({ text: text.slice(at), mark: false });
  return out;
}

/** What the agent pill says while it works and when it is done, per layout. */
export function agentLine(v: Variant, running: boolean): string {
  if (v === "socorro") return running ? "chamando a família agora" : "a família foi chamada";
  if (v === "dor") return running ? "perguntando se ele quer ajuda" : "registrado para a família";
  if (v === "conferir") return "esperando você escolher";
  if (v === "faltou-hora") return running ? "perguntando a hora" : "tenho tudo: completando a consulta";
  if (v === "consulta") return running ? "marcando a consulta" : "consulta marcada";
  return running ? "juntando tudo para avisar a família" : "tudo feito";
}

/* ------------------------------------------------------- lanes per layout */

/** One lane on screen. Plan steps become lanes as they are; some layouts add lanes made from other fields. */
export interface Lane extends SceneStep {
  /** Which body draws it: a plan kind (price_quote, calendar…) or one of the made-up ones (ask, day, calls, history, record). */
  body: string;
}

const askStatus = (a: Ask): StepStatus => (a.status === "open" ? "running" : a.status === "answered" ? "done" : "failed");

function askLane(a: Ask, title: string): Lane {
  return { id: `ask-${a.id}`, kind: "ask", body: "ask", label: title, status: askStatus(a), started_at: null, finished_at: a.answered_at ?? (a.status === "open" ? null : a.deadline ?? null), result: { ask: a } };
}

/** The lanes and the converge step of a message, in screen order. */
export function lanesOf(d: SceneDetail, v: Variant = variantOf(d)): { lanes: Lane[]; converge: Lane | null; sequential: boolean } {
  const plan = layoutOf(d, v);
  const asLane = (s: SceneStep): Lane => ({ ...s, body: s.kind });
  const converge = plan.converge ? asLane(plan.converge) : null;
  const heard = d.heard_at ?? d.at ?? null;

  if (v === "faltou-hora" && d.ask) {
    const dayDone: Lane = { id: "day", kind: "day", body: "day", label: "Conferir o dia", status: "done", started_at: heard, finished_at: heard, result: { day: d.ask.day ?? null, when: d.understood.when } };
    const rest = d.plan.steps.filter((s) => !isConverge(s));
    const doneAll = rest.length > 0 && rest.every((s) => s.status === "done");
    const anyFail = rest.some((s) => s.status === "failed");
    const starts = rest.map((s) => s.started_at ?? s.created_at).filter(Boolean) as string[];
    const ends = rest.map((s) => s.finished_at).filter(Boolean) as string[];
    const complete: Lane = {
      id: "complete", kind: "complete", body: "complete", label: "Completar e avisar",
      status: rest.length === 0 ? "pending" : anyFail ? "failed" : doneAll ? (converge?.status ?? "done") : rest.some((s) => s.status === "running") ? "running" : "pending",
      started_at: starts.sort()[0] ?? null, finished_at: doneAll ? [...ends, converge?.finished_at ?? ""].filter(Boolean).sort().pop() ?? null : null,
      result: { steps: [...rest, ...(plan.converge ? [plan.converge] : [])] },
    };
    return { lanes: [dayDone, askLane(d.ask, "Perguntar a hora pela pulseira"), complete], converge: null, sequential: true };
  }

  if (v === "socorro") {
    const inc = d.incident ?? null;
    const lanes: Lane[] = [];
    if (d.ask) lanes.push(askLane(d.ask, "Perguntar na pulseira"));
    else if (inc) lanes.push({ id: "band", kind: "band", body: "band", label: "Perguntar na pulseira", status: "done", started_at: inc.opened_at, finished_at: inc.opened_at, result: { incident: inc } });
    if (inc) {
      const calls = inc.calls ?? [];
      const answered = calls.some((c) => /answer|atend|confirm/i.test(c.status));
      const last = calls.map((c) => c.at).sort().pop() ?? null;
      lanes.push({ id: "calls", kind: "calls", body: "calls", label: "Chamar a família", status: inc.status === "resolved" || answered ? "done" : "running", started_at: calls[0]?.at ?? inc.opened_at, finished_at: answered || inc.status === "resolved" ? last : null, result: { incident: inc } });
    }
    // Only when the server counts the falls (older servers do not send the field: no made-up "0 quedas").
    if (d.falls_7d) lanes.push({ id: "history", kind: "history", body: "history", label: "Olhar o histórico", status: "done", started_at: heard, finished_at: heard, result: { falls: d.falls_7d } });
    if (lanes.length === 0) lanes.push({ id: "record", kind: "record", body: "record", label: "Registrar como urgente", status: "done", started_at: heard, finished_at: heard, result: null });
    return { lanes, converge: null, sequential: false };
  }

  if (v === "dor") {
    const lanes: Lane[] = [];
    if (d.ask) lanes.push(askLane(d.ask, "Perguntar na pulseira"));
    lanes.push(...plan.lanes.map(asLane));
    lanes.push({ id: "record", kind: "record", body: "record", label: "Registrar para a família", status: "done", started_at: heard, finished_at: heard, result: null });
    return { lanes: lanes.slice(0, 3), converge, sequential: false };
  }

  const lanes = splitPrices(plan.lanes.map(asLane)).slice(0, 3);
  // Nothing to do (a symptom, a pain without a question): one lane says it was only recorded.
  if (lanes.length === 0 && !converge) return { lanes: [{ id: "record", kind: "record", body: "record", label: "Registrar para a família", status: "done", started_at: heard, finished_at: heard, result: null }], converge: null, sequential: false };
  return { lanes, converge, sequential: plan.sequential };
}

const plusMs = (iso: string | null | undefined, add: unknown) => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) && typeof add === "number" ? new Date(t + add).toISOString() : null;
};

/** The price step does two searches at once: on screen they are two lanes, "Preços na web" and "Farmácias perto". */
export function splitPrices(lanes: Lane[]): Lane[] {
  const out: Lane[] = [];
  for (const l of lanes) {
    if (l.kind !== "price_quote") { out.push(l); continue; }
    const r = (l.result ?? {}) as Record<string, unknown>;
    const start = l.started_at ?? l.created_at ?? null;
    out.push({ ...l, id: `${l.id}-prices`, body: "price_quote", label: "Preços na web", finished_at: plusMs(start, r.prices_ms) ?? l.finished_at });
    out.push({ ...l, id: `${l.id}-pharmacies`, body: "pharmacies", label: "Farmácias perto", finished_at: plusMs(start, r.pharmacies_ms) ?? l.finished_at });
  }
  return out;
}
