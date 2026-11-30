import { norm } from "./text.js";

/**
 * Resolve "quinta as tres", "amanha 9h", "dia 25 as 14h30" em fuso America/Sao_Paulo.
 * O Brasil nao tem horario de verao desde 2019, entao o deslocamento fixo -03:00 vale.
 * Premissas (mostradas no ack para o idoso corrigir em 10 s):
 *  - hora 1-6 sem periodo => tarde (consulta as 3 = 15h); 7-11 sem periodo => manha.
 */
const SP_OFFSET_H = -3;
const DAYS: Record<string, number> = {
  domingo: 0,
  segunda: 1,
  terca: 2,
  quarta: 3,
  quinta: 4,
  sexta: 5,
  sabado: 6,
};
const WORD_HOURS: Record<string, number> = {
  uma: 1, um: 1, duas: 2, dois: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7,
  oito: 8, nove: 9, dez: 10, onze: 11, doze: 12, meio: 12,
};

export interface ResolvedWhen {
  /** ISO com offset -03:00, ou null se nao deu para resolver. */
  iso: string | null;
  /** Hora ou dia foi assumido (mostrar no ack). */
  assumed: boolean;
  reason?: "no_day" | "no_hour";
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

export function resolveWhen(text: string, now: Date): ResolvedWhen {
  const n = norm(text);
  // "agora" em Sao Paulo, lido com getters UTC apos deslocar
  const sp = new Date(now.getTime() + SP_OFFSET_H * 3600_000);
  const y = sp.getUTCFullYear();
  const m = sp.getUTCMonth();
  const d = sp.getUTCDate();
  const wd = sp.getUTCDay();
  const nowMinutes = sp.getUTCHours() * 60 + sp.getUTCMinutes();

  // ----- hora -----
  let hour: number | null = null;
  let minute = 0;
  let assumed = false;
  const hm = n.match(/\b(\d{1,2})\s*(?:h|:|horas?)\s*(\d{2})?\b/);
  // "às 3", "das 3", "lá pelas 3", "por volta das 3", "perto das 3", "até as 3"
  const AT = "(?:as|das|pelas|perto das|por volta das|ate as|a partir das)";
  const hOnly = n.match(new RegExp(`\\b${AT}\\s+(\\d{1,2})\\b(?!\\s*(?:de|\\/))`));
  const HW = "uma|duas|tres|quatro|cinco|seis|sete|oito|nove|dez|onze|doze";
  const MIN = "(?:\\s+e\\s+(meia|quinze|quarenta e cinco))?";
  // "às duas", or the hour in words with the part of the day and no "às" ("de duas da tarde", "amanhã duas da tarde")
  const word = n.match(new RegExp(`\\b${AT}\\s+(${HW}|meio[- ]dia)${MIN}`))
    ?? n.match(new RegExp(`\\b(${HW})${MIN}\\s+(?:horas?\\s+)?d[ae]\\s+(?:tarde|noite|manha|madrugada)\\b`));
  // "quatro horas da tarde" (the hour spoken in words, with "horas" and no "às"); a length of time ("daqui a duas horas") is not an hour of the day
  const lengthOfTime = new RegExp(`\\b(daqui a|dentro de|em|ha|durante|por|mais)\\s+(?:${HW})\\s+horas?\\b`);
  const wordHoras = !word && !lengthOfTime.test(n)
    ? n.match(new RegExp(`\\b(${HW})\\s+horas?\\b(?:\\s+e\\s+(meia|quinze|quarenta e cinco))?`))
    : null;
  if (hm) {
    hour = Number(hm[1]);
    minute = hm[2] ? Number(hm[2]) : 0;
  } else if (wordHoras) {
    hour = WORD_HOURS[wordHoras[1] ?? ""] ?? null;
    if (wordHoras[2] === "meia") minute = 30;
    else if (wordHoras[2] === "quinze") minute = 15;
    else if (wordHoras[2] === "quarenta e cinco") minute = 45;
  } else if (word) {
    hour = WORD_HOURS[(word[1] ?? "").split(/[- ]/)[0] ?? ""] ?? null;
    if (word[2] === "meia") minute = 30;
    else if (word[2] === "quinze") minute = 15;
    else if (word[2] === "quarenta e cinco") minute = 45;
  } else if (hOnly) {
    hour = Number(hOnly[1]);
  }
  if (hour !== null) {
    const explicit24 = hour === 0 || hour >= 13;
    const period = /\bd[ae] (tarde|noite)\b/.test(n) ? "pm" : /\bd[ae] (manha|madrugada)\b/.test(n) ? "am" : null;
    if (!explicit24) {
      if (period === "pm" && hour < 12) hour += 12;
      else if (period === "am" && hour === 12) hour = 0;
      else if (period === null && hour >= 1 && hour <= 6) {
        hour += 12;
        assumed = true;
      } else if (period === null && hour >= 7 && hour <= 11) {
        assumed = true;
      }
    }
  }

  // ----- dia -----
  let addDays: number | null = null;
  if (/\bdepois de amanha\b/.test(n)) addDays = 2;
  else if (/\bamanha\b/.test(n)) addDays = 1;
  else if (/\bhoje\b/.test(n)) addDays = 0;
  else {
    // o transcritor pode juntar "quarta-feira" em "quartafeira": o sufixo "feira" e opcional e pode vir colado
    const dn = n.match(/\b(domingo|segunda|terca|quarta|quinta|sexta|sabado)(?:\s?-?\s?feira)?\b/);
    // alguns transcritores escrevem "5º"/"5ª feira" no lugar de "quinta": 2ª=segunda ... 6ª=sexta
    const ord = !dn ? n.match(/\b([2-6])\s*[ºª°]/) : null;
    const ordName = ord ? ["segunda", "terca", "quarta", "quinta", "sexta"][Number(ord[1]) - 2] : null;
    if (dn || ordName) {
      const target = DAYS[(dn ? dn[1] : ordName) as string];
      let diff = ((target ?? wd) - wd + 7) % 7;
      if (diff === 0) {
        const t = hour !== null ? hour * 60 + minute : 24 * 60;
        diff = t > nowMinutes ? 0 : 7;
      }
      addDays = diff;
    } else {
      const dm = n.match(/\bdia\s+(\d{1,2})\b/);
      if (dm) {
        const dom = Number(dm[1]);
        const cand = new Date(Date.UTC(y, m, dom));
        let monthOffset = 0;
        if (dom < d) monthOffset = 1;
        const dt = new Date(Date.UTC(y, m + monthOffset, dom));
        if (!Number.isNaN(cand.getTime())) addDays = Math.round((dt.getTime() - Date.UTC(y, m, d)) / 86400_000);
      }
    }
  }

  if (addDays === null) return { iso: null, assumed, reason: "no_day" };
  if (hour === null) return { iso: null, assumed, reason: "no_hour" };

  const target = new Date(Date.UTC(y, m, d + addDays));
  const iso = `${target.getUTCFullYear()}-${pad(target.getUTCMonth() + 1)}-${pad(target.getUTCDate())}T${pad(hour)}:${pad(minute)}:00-03:00`;
  return { iso, assumed };
}

const WD_PT = ["dom", "seg", "ter", "qua", "qui", "sex", "sab"];

/** "quarta-feira, 02/12 às 15h" from an ISO -03:00 (for the WhatsApp messages: the day and the date, not only the weekday). */
export function longWhen(iso: string): string {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!m) return iso;
  const wd = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay();
  const day = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"][wd] ?? "";
  const min = m[5] === "00" ? "" : `:${m[5]}`;
  return `${day}, ${m[3]}/${m[2]} às ${Number(m[4])}h${min}`;
}

/** "Qui 15h" a partir de um ISO -03:00 (para o ack). */
export function shortWhen(iso: string): string {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!m) return iso;
  const wd = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay();
  const dayName = WD_PT[wd] ?? "";
  const label = dayName.charAt(0).toUpperCase() + dayName.slice(1);
  const min = m[5] === "00" ? "" : `:${m[5]}`;
  return `${label} ${Number(m[4])}h${min}`;
}

const WD_SHORT = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];

/** São Paulo weekday and hour of an instant, for the screens: "quinta, 15h" or "quinta, 15h30". */
export function weekdayHour(iso: string): string {
  const d = new Date(new Date(iso).getTime() - 3 * 3600_000);
  const min = d.getUTCMinutes();
  return `${WD_SHORT[d.getUTCDay()]}, ${d.getUTCHours()}h${min ? String(min).padStart(2, "0") : ""}`;
}
