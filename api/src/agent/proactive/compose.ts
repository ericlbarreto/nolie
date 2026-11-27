import type { Candidate } from "./triggers.js";

const MAX_TEMPLATE = 600;

/** The nudge as text, built only from the facts of the candidate. No model, no reading between the lines. */
export function compose(c: Candidate, person: string): string {
  switch (c.kind) {
    case "recurring": {
      const items = c.items.map((i) => `${i.day} “${i.quote}”`).join("; ");
      return `${person} falou de ${c.label} ${c.count} vezes nos últimos 7 dias: ${items}. Quer que eu mostre um gráfico?`;
    }
    case "medicine_pending":
      return `O recado “${c.quote}” foi registrado há ${c.hours} h e a tarefa ainda está aberta (${c.owner ? `com ${c.owner}` : "sem responsável"}).`;
    case "weekly":
      return `Resumo da semana de ${person}: ${c.text}`;
  }
}

/** A WhatsApp template parameter cannot hold line breaks or tabs. */
export const oneLine = (text: string, max = MAX_TEMPLATE): string => text.replace(/\s+/g, " ").trim().slice(0, max);
