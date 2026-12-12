/**
 * The landing's facts: the team's own tests with the prototype, the planned price and today's hardware.
 * Same numbers as the pitch deck (slides "Validação" and "Modelo de negócio") and docs/02-wristband-hardware.md.
 * `web/index.html` (.seo-more), `web/public/llms.txt` and the README summary table repeat this copy: keep them in sync.
 */

export const VALIDATION = [
  { n: "50+", label: "quedas testadas" },
  { n: "95%+", label: "detectadas" },
  { n: "5", label: "idosos de 3 famílias diferentes" },
  { n: "20–30%", label: "alarmes falsos" },
];

export const PRICES = [
  { n: "R$ 299", label: "a pulseira, uma vez (ou 12× R$ 24,90)" },
  { n: "R$ 59,90/mês", label: "por idoso: detecção, alertas, ligações e o agente no WhatsApp" },
  { n: "R$ 39,90/mês", label: "por residente em casas de repouso (ILPIs), em volume" },
];

export const SPECS = [
  { k: "Placa", v: "M5StickC Plus2 (ESP32), um protótipo que cabe no pulso" },
  { k: "Sensores", v: "Acelerômetro e giroscópio (MPU6886) e microfone" },
  { k: "No pulso", v: "Tela colorida, apito e 3 botões" },
  { k: "Detecção", v: "No próprio aparelho, pelo movimento do pulso: a queda, o impacto e o que vem depois" },
  { k: "Resposta", v: "5 segundos para dizer que está tudo bem antes de avisar a família" },
  { k: "Conexão", v: "Wi-Fi de casa (2,4 GHz). Sem GPS e sem chip de celular" },
  { k: "Bateria", v: "200 mAh. Por enquanto, carregar todo dia" },
];

const h2 = "text-[40px] leading-[44px] font-bold tracking-[-0.04em] text-ink md:text-[56px] md:leading-[58px]";
const accent = "font-serif font-normal text-primary-strong italic";
const eyebrow = "text-[13px] leading-4 font-semibold tracking-[0.12em] text-primary-strong uppercase";

function Stat({ n, label }: { n: string; label: string }) {
  return (
    <div className="border-t border-rule pt-5">
      <p className="text-[44px] leading-[48px] font-bold tracking-[-0.04em] text-ink md:text-[56px] md:leading-[60px]">{n}</p>
      <p className="mt-2 text-[17px] leading-[24px] text-ink-muted">{label}</p>
    </div>
  );
}

/** The team's tests with the prototype, at home. */
export function Validation() {
  return (
    <section id="validacao" className="bg-paper px-4 py-24 md:px-10 lg:px-16 lg:py-[120px]">
      <div className="mx-auto max-w-[1312px]">
        <p className={eyebrow}>Validação</p>
        <h2 className={`mt-4 max-w-[900px] ${h2}`}>
          Testada em casa, <span className={accent}>com famílias de verdade.</span>
        </h2>
        <ul className="mt-12 grid grid-cols-2 gap-x-6 gap-y-10 lg:grid-cols-4">
          {VALIDATION.map((s) => (
            <li key={s.label}>
              <Stat {...s} />
            </li>
          ))}
        </ul>
        <p className="mt-10 max-w-[720px] text-[17px] leading-[26px] text-ink-muted">
          Testes do time com o protótipo. Por isso a pulseira pergunta antes de avisar: um alarme falso se cancela no pulso, e a família não é incomodada.
        </p>
      </div>
    </section>
  );
}

/** Planned price, availability and today's hardware. */
export function PriceAndSpecs() {
  return (
    <section id="preco" className="bg-paper px-4 py-24 md:px-10 lg:px-16 lg:py-[120px]">
      <div className="mx-auto grid max-w-[1312px] grid-cols-1 gap-16 lg:grid-cols-2 lg:gap-24">
        <div>
          <p className={eyebrow}>Preço e disponibilidade</p>
          <h2 className={`mt-4 ${h2}`}>
            Pulseira acessível, <span className={accent}>preço previsto.</span>
          </h2>
          <ul className="mt-10 flex flex-col gap-8">
            {PRICES.map((p) => (
              <li key={p.n}>
                <Stat {...p} />
              </li>
            ))}
          </ul>
          <p className="mt-10 text-[17px] leading-[26px] text-ink-muted">
            <strong className="font-semibold text-ink">Ainda não vendemos:</strong> a Nolie é um protótipo. O próximo passo é um piloto com famílias, começando pela nossa.
          </p>
        </div>
        <div>
          <p className={eyebrow}>Especificações</p>
          <h2 className={`mt-4 ${h2}`}>
            A pulseira <span className={accent}>de hoje.</span>
          </h2>
          <dl className="mt-10 border-t border-rule">
            {SPECS.map((s) => (
              <div key={s.k} className="grid grid-cols-[110px_1fr] gap-4 border-b border-rule py-4 md:grid-cols-[140px_1fr]">
                <dt className="text-[17px] leading-[24px] font-semibold text-ink">{s.k}</dt>
                <dd className="text-[17px] leading-[24px] text-ink-muted">{s.v}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </section>
  );
}
