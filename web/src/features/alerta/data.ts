/**
 * Fixture for "Detalhe do alerta". Shaped as the server's IncidentView
 * (shared/src/incident.ts) so the screen can switch to the real API later.
 * Seu José, Maria, Pedro and Ana are fictional; all data is synthetic.
 */
import type { IncidentView } from "@nolie/shared";
import { CAREGIVER_ID, PERSON_ID } from "../../lib/api";

type Resolution = NonNullable<IncidentView["resolution"]>;

const day = "2026-11-21";
/** Fixture times are São Paulo local (UTC−03:00). */
const at = (hms: string) => `${day}T${hms}.000-03:00`;

export const caregiverNames: Record<string, string> = {
  [CAREGIVER_ID]: "Maria",
  cg_pedro: "Pedro",
  cg_ana: "Ana",
};

/** Triage clip length (D11). */
export const CLIP_SECONDS = 30;

const base: IncidentView = {
  id: "inc_demo_1432",
  person_id: PERSON_ID,
  device_id: "dev_pulseira_01",
  type: "fall",
  status: "escalating",
  opened_at: at("14:32:07"),
  updated_at: at("14:35:40"),
  sensor_trace: {
    thresholds_version: "d9-2026-11",
    trigger: "free_fall_impact",
    // Calibrated detector (D9): impact ≥ 7.5 g, or ≥ 5 g after free fall.
    impact_g: 8.9,
    free_fall_ms: 520,
    checked: { mad_g: 0.04, gyro_median_dps: 1.8, calm: true },
  },
  clip: {
    clip_id: "clip_demo_1432",
    seconds: CLIP_SECONDS,
    url: "",
    received_at: at("14:32:44"),
  },
  location: { source: "registered", address: "Rua das Flores, 120, Centro", captured_at: at("14:32:07"), age_s_at_open: 0 },
  repeats: [],
  timeline: [
    { at: at("14:32:07"), kind: "detected", actor: "device" },
    {
      at: at("14:32:12"),
      kind: "triage_prompt",
      actor: "device",
      text: 'Pulseira perguntou "Você está bem?"',
      data: {
        transcript: '[gemido] … [silêncio] … "ai…" [silêncio]',
        verdict: "no_response",
        reading:
          "A IA ouviu um gemido e nenhuma frase. Por isso tratou como sem resposta e começou a avisar a família.",
      },
    },
  ],
  escalation: {
    started_at: at("14:33:00"),
    next_due_at: at("14:37:00"),
    samu_guidance_at: at("14:37:00"),
    steps: [
      {
        order: 1,
        caregiver_id: CAREGIVER_ID,
        channel: "whatsapp_message",
        wait_s: 120,
        status: "delivered",
        sent_at: at("14:33:00"),
        detail: "Entregue, não lido em 2 min",
      },
      {
        order: 2,
        caregiver_id: "cg_pedro",
        channel: "phone_call",
        wait_s: 120,
        status: "sending",
        sent_at: at("14:35:00"),
        detail: "Chamando há 40 s",
      },
    ],
  },
};

export function getIncident(state: "active" | "resolved", resolution: Resolution = "ok_confirmed"): IncidentView {
  if (state === "active") return base;
  const falseAlarm = resolution === "false_alarm";
  const steps = base.escalation!.steps.map((s) =>
    s.caregiver_id === "cg_pedro"
      ? falseAlarm
        ? { ...s, status: "skipped" as const, detail: "Encerrada antes de ele atender" }
        : { ...s, status: "answered" as const, detail: "Disse que a Maria já estava a caminho" }
      : s,
  );
  return {
    ...base,
    status: falseAlarm ? "dismissed" : "resolved",
    updated_at: at("14:41:00"),
    closed_at: at("14:41:00"),
    resolution,
    resolved_by: CAREGIVER_ID,
    note: falseAlarm ? undefined : "Ele escorregou, já está sentado e bem.",
    escalation: { ...base.escalation!, next_due_at: undefined, samu_guidance_at: undefined, steps },
  };
}

/** "14h32" in São Paulo time. */
export function hhmm(iso: string): string {
  const parts = new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date(iso));
  const h = parts.find((p) => p.type === "hour")?.value ?? "00";
  const m = parts.find((p) => p.type === "minute")?.value ?? "00";
  return `${h}h${m}`;
}

export type RowState = "done" | "current" | "upcoming" | "resolved";
export interface EscalationRow {
  id: string;
  time: string;
  title: string;
  detail: string;
  state: RowState;
}

/** `name` is "Maria" or, when the server does not know the caregiver, "a família" (no gendered article on names). */
const channelTitle: Record<string, (name: string, status: string) => string> = {
  whatsapp_message: (n) => `WhatsApp para ${n}`,
  whatsapp_call: (n, s) => (s === "answered" ? `${n} atendeu no WhatsApp` : `Ligando no WhatsApp para ${n}`),
  phone_call: (n, s) =>
    s === "answered" ? `${n} atendeu a ligação` : s === "skipped" ? `Ligação para ${n} encerrada` : `Ligando para ${n}`,
};

/** "Sem resposta em 30 s" only when the triage really found no response; nothing otherwise. */
export function triageDetail(inc: IncidentView, promptData?: Record<string, unknown>): string {
  const verdict = inc.triage?.verdict ?? promptData?.verdict;
  if (verdict !== "no_response") return "";
  return inc.clip ? `Sem resposta em ${inc.clip.seconds} s` : "Sem resposta";
}

/** The "Quem já foi avisado" list, derived from the incident. */
export function escalationRows(inc: IncidentView, names: Record<string, string>, live = false): EscalationRow[] {
  const rows: EscalationRow[] = [];
  const prompt = inc.timeline.find((t) => t.kind === "triage_prompt");
  if (prompt) {
    rows.push({
      id: "triage",
      time: hhmm(prompt.at),
      title: prompt.text ?? "",
      detail: triageDetail(inc, prompt.data),
      state: "done",
    });
  }
  for (const s of inc.escalation?.steps ?? []) {
    const name = names[s.caregiver_id] ?? "a família";
    const live = s.status === "pending" || s.status === "sending";
    rows.push({
      id: `step-${s.order}`,
      time: s.sent_at ? hhmm(s.sent_at) : "",
      title: channelTitle[s.channel]!(name, s.status),
      detail: s.detail ?? "",
      state: live ? "current" : "done",
    });
  }
  if (inc.escalation?.samu_guidance_at && !inc.closed_at) {
    rows.push({
      id: "samu",
      time: hhmm(inc.escalation.samu_guidance_at),
      title: "Orientar ligar para o SAMU 192",
      detail: "Se ninguém confirmar até lá",
      state: "upcoming",
    });
  }
  if (inc.closed_at) {
    const falseAlarm = inc.resolution === "false_alarm";
    rows.push({
      id: "resolution",
      time: hhmm(inc.closed_at),
      title: closedBy(inc, names, live),
      detail: falseAlarm ? "Ninguém precisou ir até lá" : inc.note ? `"${inc.note}"` : "",
      state: "resolved",
    });
  }
  return rows;
}

/** "Maria confirmou no local", "Cancelado na pulseira"... */
function closedBy(inc: IncidentView, names: Record<string, string>, live = false): string {
  const who = names[inc.resolved_by ?? ""] ?? "A família";
  switch (inc.resolution) {
    case "false_alarm": return `${who} marcou como falso alarme`;
    case "help_arrived": return `${who} confirmou que a ajuda chegou`;
    case "emergency_called": return `${who} chamou a emergência`;
    case "ok_confirmed": return live ? `${who} marcou como resolvido` : `${who} confirmou no local`;
    default: return "Encerrado sem resposta da família";
  }
}

/** Header subtitle after the place. */
/** `live`: server data, where "resolved" does not mean someone was on site or that he is well. */
export function resolvedSummary(inc: IncidentView, names: Record<string, string>, live = false): string {
  const who = names[inc.resolved_by ?? ""] ?? "A família";
  return inc.resolution === "ok_confirmed" && !live ? `${who} confirmou no local que ele está bem` : closedBy(inc, names, live);
}

/* ---------- Motion chart ---------- */

/** Window shown in the chart: 14h31min58s to 14h32min20s (22 s). */
export const traceWindow = { start: at("14:31:58"), ms: 22_000 };

/**
 * Synthetic acceleration magnitude, [ms from window start, g].
 * Walking (≈1 g), free fall (→0 g), impact spike (8,9 g), then stillness.
 */
export const traceSamples: ReadonlyArray<readonly [number, number]> = [
  [0, 1.0], [289, 1.34], [579, 0.87], [1013, 1.47], [1447, 0.82], [2026, 1.2], [2605, 0.92],
  [3184, 1.61], [3763, 0.87], [4342, 1.2], [4921, 0.95], [5500, 1.41], [5992, 1.0], [6224, 0.47],
  [6513, 0.08], [6803, 0.03], [6976, 0.13], [7121, 7.41], [7237, 8.9], [7411, 3.36], [7584, 0.61],
  [7758, 2.01], [7989, 0.87], [8221, 1.2], [8539, 0.97], [9263, 1.07], [10421, 0.97], [11579, 1.07],
  [12737, 0.97], [13895, 1.07], [15053, 0.97], [16211, 1.07], [17368, 0.97], [18526, 1.07],
  [19684, 0.97], [20842, 1.07], [22000, 1.0],
];

/** Phases shaded behind the line, in ms from window start. */
export const tracePhases = {
  freeFall: [5992, 6995] as const,
  impact: [6995, 7671] as const,
  still: [7989, 22000] as const,
};

/** Axis labels as in the design. */
export const traceTicks = [
  { ms: 0, label: "14h31:58" },
  { ms: 6_224, label: "14h32:05" },
  { ms: 22_000, label: "14h32:20" },
];

export const traceRangeLabel = "14h31min58s a 14h32min20s";

/** "8,9 g" */
export function formatG(g: number): string {
  return `${g.toFixed(1).replace(".", ",")} g`;
}

/** The clip's audio from the server, or `null` when the incident has none. */
export function clipSource(inc: IncidentView, apiUrl: string): { src: string; seconds: number } | null {
  return inc.clip ? { src: `${apiUrl}${inc.clip.url}`, seconds: inc.clip.seconds } : null;
}

/** How long after a fall its clip can still arrive: 30 s of recording plus the upload. */
export const CLIP_WAIT_MS = (CLIP_SECONDS + 15) * 1000;

/**
 * Milliseconds the screen should still wait for the fall clip (0 = not coming). The wristband records 30 s after
 * a fall and sends the clip only at the end, so a fresh fall has no clip yet without having "no audio".
 */
export function clipWaitLeft(inc: Pick<IncidentView, "type" | "clip" | "opened_at">, now: Date): number {
  if (inc.clip || inc.type === "sos") return 0;
  return Math.max(0, new Date(inc.opened_at).getTime() + CLIP_WAIT_MS - now.getTime());
}

/** Which block carries the audio: the triage card when there is a triage, otherwise a card of its own (live data only). */
export function audioPlacement(hasTriage: boolean, clip: unknown): "triage" | "clip-only" {
  return hasTriage || clip === undefined ? "triage" : "clip-only";
}
