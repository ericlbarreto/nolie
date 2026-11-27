import { useEffect, useId, useState, type FormEvent, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, apiGet, apiPut, PERSON_ID } from "../../lib/api";

/**
 * The "Casa" tab: the home address of the person being looked after. It is what the agent uses to look for pharmacies
 * near the house, and what a fall report shows as the registered address. Saved on the server.
 */
interface Home { person_id: string; name: string; address: string; city: string; state: string; postal_code: string }

const path = `/api/persons/${PERSON_ID}/home`;
const input = "w-full rounded-[10px] border border-rule bg-white px-3 py-2 text-[14px] leading-5 text-ink outline-none transition-colors placeholder:text-ink-muted focus:border-ink";

function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-[13px] leading-5 font-medium text-ink">{label}</label>
      {children}
      {hint && <p className="text-xs leading-[18px] text-ink-muted">{hint}</p>}
    </div>
  );
}

export function HomeForm() {
  const q = useQuery({ queryKey: ["voice", "home"], queryFn: () => apiGet<Home>(path) });
  if (!q.data) return <p className="text-[13px] leading-5 text-ink-muted">{q.isError ? "Sem conexão com o servidor." : "Carregando o endereço…"}</p>;
  return <HomeFields key={q.data.person_id} home={q.data} />;
}

function HomeFields({ home }: { home: Home }) {
  const qc = useQueryClient();
  const uid = useId();
  const initial = { address: home.address, city: home.city, state: home.state, postal_code: home.postal_code };
  const [form, setForm] = useState(initial);
  const [note, setNote] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const dirty = (Object.keys(initial) as (keyof typeof initial)[]).some((k) => form[k] !== initial[k]);
  // A fresh address from the server (after saving) fills the form again, unless something is being typed.
  useEffect(() => { if (!dirty) setForm(initial); }, [home.address, home.city, home.state, home.postal_code]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => { setNote(null); setForm((f) => ({ ...f, [k]: e.target.value })); };

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!form.address.trim()) return setNote({ tone: "bad", text: "Informe a rua, o número e o bairro." });
    if (!form.city.trim()) return setNote({ tone: "bad", text: "Informe a cidade." });
    if (form.state.trim() && !/^[A-Za-z]{2}$/.test(form.state.trim())) return setNote({ tone: "bad", text: "A UF tem 2 letras, por exemplo PE." });
    if (form.postal_code.trim() && !/^\d{5}-?\d{3}$/.test(form.postal_code.trim())) return setNote({ tone: "bad", text: "O CEP tem 8 números, por exemplo 01000-000." });
    setSaving(true); setNote(null);
    try {
      await apiPut(path, { address: form.address, city: form.city, ...(form.state.trim() ? { state: form.state.trim() } : {}), ...(form.postal_code.trim() ? { postal_code: form.postal_code.trim() } : {}) });
      await qc.invalidateQueries({ queryKey: ["voice", "home"] });
      setNote({ tone: "ok", text: "Salvo. As próximas buscas de farmácia usam este endereço." });
    } catch (err) {
      setNote({ tone: "bad", text: err instanceof ApiError && err.status === 400 ? "Confira os campos: o servidor não aceitou." : "Não consegui salvar agora." });
    }
    setSaving(false);
  }

  return (
    <form onSubmit={save} className="flex flex-col gap-4" noValidate>
      <Field id={`${uid}-address`} label="Rua, número e bairro" hint={`Onde ${home.name} mora. Para achar farmácias perto, só a rua e a cidade vão a um serviço de mapas; nunca o nome dele.`}>
        <input id={`${uid}-address`} className={input} value={form.address} onChange={set("address")} maxLength={140} autoComplete="street-address" placeholder="Av. Exemplo, 100 - Bairro" />
      </Field>
      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_80px_140px]">
        <Field id={`${uid}-city`} label="Cidade"><input id={`${uid}-city`} className={input} value={form.city} onChange={set("city")} maxLength={80} autoComplete="address-level2" /></Field>
        <Field id={`${uid}-state`} label="UF"><input id={`${uid}-state`} className={input} value={form.state} onChange={set("state")} maxLength={2} autoComplete="address-level1" placeholder="PE" /></Field>
        <Field id={`${uid}-cep`} label="CEP"><input id={`${uid}-cep`} className={input} inputMode="numeric" value={form.postal_code} onChange={set("postal_code")} maxLength={9} autoComplete="postal-code" placeholder="00000-000" /></Field>
      </div>
      {note && <p role="status" className={`rounded-[10px] px-3 py-2 text-[13px] leading-5 ${note.tone === "ok" ? "bg-resolved-soft text-resolved" : "bg-[#FDECEA] text-[#7A1710]"}`}>{note.text}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={!dirty || saving} className="cursor-pointer rounded-full bg-ink px-4 py-2 text-[14px] leading-5 font-medium text-white transition-colors hover:bg-primary-strong disabled:cursor-default disabled:opacity-50">{saving ? "Salvando…" : "Salvar"}</button>
        {dirty && <button type="button" onClick={() => { setForm(initial); setNote(null); }} className="cursor-pointer rounded-full border border-rule px-4 py-2 text-[14px] leading-5 font-medium text-ink hover:bg-[#F2F1F4]">Descartar</button>}
      </div>
    </form>
  );
}
