import type { ExtractedEvent } from "../contract.js";
import { medMatches, norm, splitSentences } from "../text.js";

export interface MedRef {
  alias: string;
  name: string;
  /** What the family registered the medicine for ("pressão"). */
  purpose?: string | null;
}
export interface ExtractCtx {
  medications: MedRef[];
}

/** The kinds of doctor the person can name, as the speech rules and the doctors settings both know them. */
export const SPECIALTIES = [
  "cardiologista", "dentista", "ortopedista", "oftalmologista", "dermatologista", "neurologista", "geriatra", "urologista", "ginecologista",
  "endocrinologista", "psiquiatra", "pediatra", "fisioterapeuta", "clinico geral", "otorrinolaringologista", "nutricionista", "oncologista", "reumatologista",
] as const;
/** The kind of doctor, only when the person named it ("otorrino" is the short form of otorrinolaringologista). */
const SPECIALTY = new RegExp(`\\b(${SPECIALTIES.map((x) => (x === "otorrinolaringologista" ? "otorrino(?:laringologista)?" : x)).join("|")})\\b`);
const specialtyOf = (n: string): string | undefined => n.match(SPECIALTY)?.[1];

const BODY_PARTS = [
  "joelho", "cabeca", "costas", "barriga", "perna", "braco", "ombro", "pescoco", "estomago",
  "garganta", "coluna", "quadril", "pe", "mao", "dente", "ouvido", "olho",
];
const SYMPTOMS: Array<[RegExp, string]> = [
  [/\btont/, "tontura"],
  [/\benjo/, "enjoo"],
  [/\bfebre\b/, "febre"],
  [/\bcansa(d|c)/, "cansaço"],
  [/\bfraque/, "fraqueza"],
  [/(dormi mal|insonia|sem sono|nao consegui dormir)/, "sono ruim"],
  [/\binchad|\binchaco/, "inchaço"],
];

/** Fala de emergencia. Roda SEMPRE, antes e independente do LLM. */
export function isUrgentSentence(s: string): boolean {
  const lower = s.toLowerCase();
  const n = norm(s);
  return (
    /\bsocorro\b/.test(n) ||
    /me ajud/.test(n) ||
    /nao consigo (me )?levantar/.test(n) ||
    /dor no peito/.test(n) ||
    /falta de ar|nao consigo respirar/.test(n) ||
    /desmai/.test(n) ||
    /(^|\s)caí([\s.,!?]|$)/.test(lower)
  );
}

function mentionsMed(n: string, ctx: ExtractCtx): { yes: boolean; text: string | null } {
  for (const m of ctx.medications) {
    if (medMatches(m, n) || n.includes(norm(m.name))) return { yes: true, text: m.alias };
  }
  const g = n.match(/\b(remedio|remedinho|medicamento|comprimido|pilula|insulina)\b/);
  return g ? { yes: true, text: g[0] } : { yes: false, text: null };
}

const WHEN_HINT = /(hoje|amanha|segunda|terca|quarta|quinta|sexta|sabado|domingo|\bdia \d{1,2}|\b[2-6]\s*[ºª°])/;

export function extractWithRules(transcript: string, ctx: ExtractCtx): ExtractedEvent[] {
  const out: ExtractedEvent[] = [];
  for (const sentence of splitSentences(transcript)) {
    const n = norm(sentence);

    if (isUrgentSentence(sentence)) {
      out.push({ type: "urgent", raw_quote: sentence, confidence: 0.95, urgent: true });
      continue; // emergencia: nenhuma outra interpretacao desta frase
    }

    const med = mentionsMed(n, ctx);
    const buy = n.match(/comprar (?:o |a |os |as )?([a-z]{4,})/);
    if (buy && /(esquec|preciso|tenho que|falta|faltou|acab)/.test(n)) {
      // "esqueci de COMPRAR o paracetamol" e falta de remedio (precisa comprar), nao "esqueceu de tomar"
      out.push({ type: "medication_out", raw_quote: sentence, confidence: med.yes ? 0.9 : 0.6, urgent: false, medication_text: med.yes ? med.text : buy[1] });
      continue;
    }
    if (/(esquec|nao tomei|nao tomou|deixei de tomar|deixou de tomar|pulei)/.test(n) && (med.yes || /tomar/.test(n))) {
      out.push({ type: "medication_missed", raw_quote: sentence, confidence: 0.9, urgent: false, medication_text: med.text });
    } else if (med.yes && /(acab|termin|esgot|nao tenho mais|ficando sem|sem mais)/.test(n)) {
      out.push({ type: "medication_out", raw_quote: sentence, confidence: 0.9, urgent: false, medication_text: med.text });
    } else if (med.yes && /\bfalt/.test(n) && !/tomar/.test(n)) {
      // "faltou o remedio": ambiguo (acabou? esqueci?) -> confianca baixa, pede conferencia
      out.push({ type: "medication_out", raw_quote: sentence, confidence: 0.55, urgent: false, medication_text: med.text });
    }

    if (/\bexames?\b/.test(n) && /(marc|pediu|mandou|preciso|tenho que|fazer|agendar|solicit)/.test(n)) {
      // the second word only counts if it is not a time word ("exame de sangue amanha" is "exame de sangue")
      const ex = n.match(/exames? (?:de|do|da) [a-z]+(?: (?!amanha\b|hoje\b|depois\b|ontem\b|as\b|na\b|no\b|para\b|pra\b|em\b|dia\b|segunda\b|terca\b|quarta\b|quinta\b|sexta\b|sabado\b|domingo\b|semana\b|mes\b|de manha\b)[a-z]+)?/);
      out.push({ type: "exam_to_schedule", raw_quote: sentence, confidence: 0.85, urgent: false, exam_text: ex ? ex[0] : "exame" });
    } else if (/(consulta|medico|doutor|doutora|cardiologista|clinica|hospital)/.test(n) && WHEN_HINT.test(n)) {
      out.push({ type: "appointment", raw_quote: sentence, confidence: 0.85, urgent: false, when_text: sentence, specialty: specialtyOf(n) });
    } else if (/(marc|agend|remarc)/.test(n) && /(consulta|medic[oa]|doutor|doutora|\b[a-z]+logista\b|geriatra|dentista|clinica|especialista|ortopedista|psiquiatra|pediatra|fisioterapeuta)/.test(n)) {
      // "esqueci de marcar o medico", "preciso agendar consulta": ainda sem data
      out.push({ type: "appointment_to_schedule", raw_quote: sentence, confidence: 0.8, urgent: false, specialty: specialtyOf(n) });
    }

    if (/(perguntar|falar|contar|avisar).{0,25}(medico|doutor)/.test(n)) {
      out.push({ type: "question_for_doctor", raw_quote: sentence, confidence: 0.8, urgent: false });
    }

    if (/\b(dor|doendo|doi|doeu|dolorido)\b/.test(n)) {
      const part = BODY_PARTS.find((p) => new RegExp(`\\b${p}\\b`).test(n));
      const sev = /(muito|forte|demais|insuportavel)/.test(n) ? "strong" : /(um pouco|leve|levinha|fraca)/.test(n) ? "mild" : null;
      const ctxM = n.match(/(depois do (almoco|jantar|cafe)|ao levantar|de noite|de madrugada)/);
      out.push({
        type: "pain", raw_quote: sentence, confidence: 0.9, urgent: false,
        body_part: part ?? null, severity_label: sev, context: ctxM ? ctxM[0] : null,
      });
    }

    if (/\b(tosse|tossindo|tossi)/.test(n)) {
      out.push({ type: "cough", raw_quote: sentence, confidence: 0.9, urgent: false });
    }

    for (const [re, label] of SYMPTOMS) {
      if (re.test(n)) {
        const ctxM = n.match(/(depois do (almoco|jantar|cafe)|ao levantar|quando levantei[a-z ]*|de noite|de madrugada)/);
        out.push({ type: "symptom", raw_quote: sentence, confidence: 0.85, urgent: false, symptom: label, context: ctxM ? ctxM[0] : null });
      }
    }
  }
  return out;
}
