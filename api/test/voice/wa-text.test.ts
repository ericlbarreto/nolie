import { describe, expect, it } from "vitest";
import { buildCheckerText, buildFamilyMessage } from "../../src/voice/engine.js";
import { blocks, bold, plain } from "../../src/voice/wa-text.js";

const elder = { id: "e1", name: "Seu José" } as never;
const act = (kind: string, result: unknown) => ({ kind, status: "done", result }) as never;
const ev = (type: string, quote: string, held = false) => ({ id: "ev1", type, raw_quote: quote, held }) as never;
const offers = [1, 2, 3].map((i) => ({ store: `Loja ${i}`, price_brl: i + 0.5, url: `https://l${i}.example/p` }));
const remedio = buildFamilyMessage(elder, ev("medication_out", "O remédio acabou."), { medication_name: "Losartana", medication_dose: "50 mg" },
  [act("price_quote", { source: "web", found_at: "2026-11-27T15:10:00Z", offers, pharmacies: [{ name: "F1", address: "Rua A, 1", distance_m: 100, route_url: "https://m.example/1" }, { name: "F2", distance_m: 200, route_url: "https://m.example/2" }] }), act("todo", { text: "Comprar Losartana 50 mg" })], "https://nolie.example");
const consulta = buildFamilyMessage(elder, ev("appointment", "Consulta quarta às três."), { when_iso: "2026-12-02T15:00:00-03:00", when_assumed: true },
  [act("calendar", { label: "Qua 15h", ics: "/x.ics" }), act("google_calendar", { link: "https://g.example/ev" })], "http://localhost:4000");
const conferir = buildCheckerText("Seu José", ev("appointment_to_schedule", "Marcar médico.", true), {}, "https://n.example/c/chk_1", false, ["criar a tarefa"]);

describe("layout das mensagens de WhatsApp", () => {
  it("blocos separados por UMA linha em branco, sem espaços sobrando e sem linhas em branco seguidas", () => {
    for (const t of [remedio, consulta, conferir]) {
      expect(t).not.toMatch(/\n{3,}/);
      expect(t).not.toMatch(/[ \t]+\n/);
      expect(t.startsWith("\n") || t.endsWith("\n")).toBe(false);
      expect(t.split("\n\n").length).toBeGreaterThanOrEqual(3);
    }
  });
  it("cada link fica sozinho na sua linha (o celular mostra a previa e e facil de tocar)", () => {
    for (const t of [remedio, consulta, conferir]) {
      for (const line of t.split("\n")) {
        const urls = line.match(/https?:\/\/\S+/g) ?? [];
        if (urls.length) expect(line === urls[0] || line === `Rota: ${urls[0]}`, line).toBe(true);
      }
    }
  });
  it("titulo em negrito, preco em negrito, lista numerada e a data completa com o dia da semana", () => {
    expect(remedio.split("\n")[0]).toBe("💊 *Nolie · remédio acabando*");
    expect(remedio).toContain("1. Loja 1 — *R$ 1,50*\nhttps://l1.example/p");
    expect(remedio).toContain("3. Loja 3 — *R$ 3,50*");
    expect(consulta).toContain("*quarta-feira, 02/12 às 15h*");
    expect(consulta).toContain("Horário assumido: confiram.");
  });
  it("um link para a propria maquina (localhost) nao vai para o celular", () => {
    expect(consulta).not.toContain("localhost");
    expect(consulta).toContain("✅ Na agenda do Nolie\n📅 Google Agenda: criado\nhttps://g.example/ev");
  });
  it("texto de pessoa ou de loja nao quebra a formatacao do WhatsApp", () => {
    expect(plain("Dro*ga_ria ~x~ `y`")).toBe("Droga ria x y".replace("Droga ria", "Drogaria"));
    expect(bold("a*b")).toBe("*ab*");
    expect(blocks("a", ["b", false, "c"], "", null, "d")).toBe("a\n\nb\nc\n\nd");
  });
  it("a mensagem a familia diz o que foi ENTENDIDO e nao repete a fala; a de conferencia mantem a fala para o cuidador checar", () => {
    expect(remedio).not.toContain("Ele disse");
    expect(consulta).not.toContain("Ele disse");
    expect(remedio).toContain("avisou que o remédio acabou");
    expect(conferir).toContain("Ele disse: “Marcar médico.”");
  });
  it("consulta com a especialidade quando ela foi dita; sem ela, nao inventa", () => {
    const com = buildFamilyMessage(elder, ev("appointment", "x"), { when_iso: "2026-12-02T15:00:00-03:00", specialty: "cardiologista" }, [act("calendar", { label: "Qua 15h" })], "https://n.example");
    const sem = buildFamilyMessage(elder, ev("appointment", "x"), { when_iso: "2026-12-02T15:00:00-03:00" }, [act("calendar", { label: "Qua 15h" })], "https://n.example");
    expect(com).toContain("tem consulta com cardiologista *quarta-feira, 02/12 às 15h*");
    expect(sem).toContain("tem consulta *quarta-feira, 02/12 às 15h*");
    const marcar = buildFamilyMessage(elder, ev("appointment_to_schedule", "x"), { specialty: "dentista", when_text: "próxima semana" }, [], "https://n.example");
    expect(marcar).toContain("precisa marcar consulta com dentista (próxima semana)");
  });
});
