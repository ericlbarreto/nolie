import { useEffect, useId, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Avatar } from "../../components/brand";
import { ApiCodeError, ApiError, apiDeleteCoded, apiGet, apiPostCoded, apiPutCoded, API_URL } from "../../lib/api";
import { EscalationOrder } from "./escalation-order";
import { getBoot } from "../../lib/session";
import { EVALUATOR_WHATSAPP_NOTE, familyError, familyKey, familyPath, invalidateFamily, policyKey, policyPath, whatsappLocked, type FamilyMember, type PolicyView } from "./family";
import { formatPhone, isSendablePhone, phoneDigits } from "./phone";
import { Field, input, Note, primaryButton, secondaryButton, Switch, type NoteValue, LoadState } from "./ui";

/**
 * The "Família" tab: the people who are told when something happens (with a WhatsApp switch and an automated
 * call switch each) and, below, the order in which they are told. Switches save at once; the forms on Salvar.
 */

const codeOf = (e: unknown) => (e instanceof ApiCodeError ? e.code : undefined);
const CALL_HINT = "Ligue só se a pessoa concordou em receber ligação da Nolie.";
const WHATSAPP_HINT = "Ligue só se a pessoa concordou em receber os avisos da Nolie no WhatsApp.";
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function useFamily() {
  return useQuery({ queryKey: familyKey, enabled: API_URL !== undefined, queryFn: () => apiGet<{ members: FamilyMember[] }>(familyPath) });
}

/** The alert order; null when the person has none yet (the server answers 404). */
export function usePolicy() {
  return useQuery({
    queryKey: policyKey,
    enabled: API_URL !== undefined,
    queryFn: () => apiGet<PolicyView>(policyPath).catch((e: unknown) => { if (e instanceof ApiError && e.status === 404) return null; throw e; }),
  });
}

export function FamilyTab() {
  const family = useFamily();
  const policy = usePolicy();
  if (!family.data) return <LoadState error={family.isError} what="a família" onRetry={() => void family.refetch()} />;
  const members = family.data.members;
  return (
    <div className="flex flex-col gap-8">
      <People members={members} />
      <section aria-labelledby="family-order" className="flex flex-col gap-3 border-t border-rule pt-6">
        <div className="flex flex-col gap-0.5">
          <h3 id="family-order" className="text-[17px] leading-6 font-semibold text-ink">Ordem dos avisos</h3>
          <p className="text-[14px] leading-5 text-ink-muted">Quando a pulseira avisa uma queda, a Nolie chama um por vez, nesta ordem, até alguém responder.</p>
        </div>
        {policy.data !== undefined ? (
          <EscalationOrder members={members} policy={policy.data} />
        ) : (
          <LoadState error={policy.isError} what="a ordem dos avisos" onRetry={() => void policy.refetch()} />
        )}
      </section>
    </div>
  );
}

function People({ members }: { members: FamilyMember[] }) {
  const [adding, setAdding] = useState(false);
  const [note, setNote] = useState<NoteValue>(null);
  return (
    <section aria-labelledby="family-people" className="flex flex-col gap-3">
      <h3 id="family-people" className="text-[17px] leading-6 font-semibold text-ink">Pessoas</h3>
      <Note note={note} />
      <ul className="flex flex-col gap-3">
        {members.map((m) => (
          <li key={m.caregiver_id}><MemberCard member={m} onRemoved={(text) => setNote({ tone: "ok", text })} /></li>
        ))}
      </ul>
      {adding ? (
        <AddMember onDone={(text) => { setAdding(false); if (text) setNote({ tone: "ok", text }); }} />
      ) : (
        <button type="button" onClick={() => { setAdding(true); setNote(null); }} className={`${secondaryButton} w-fit`}>Adicionar pessoa</button>
      )}
    </section>
  );
}

function MemberCard({ member: m, onRemoved }: { member: FamilyMember; onRemoved: (text: string) => void }) {
  const qc = useQueryClient();
  const [note, setNote] = useState<NoteValue>(null);
  // What a switch shows while its save is on the way; a refusal drops it, so the switch goes back.
  const [pending, setPending] = useState<Partial<Pick<FamilyMember, "receive_whatsapp" | "receive_call">>>({});
  const [mode, setMode] = useState<"view" | "edit" | "remove">("view");
  const [busy, setBusy] = useState(false);

  async function toggle(key: "receive_whatsapp" | "receive_call", next: boolean) {
    setNote(null);
    setPending((p) => ({ ...p, [key]: next }));
    try {
      await apiPutCoded(`${familyPath}/${encodeURIComponent(m.caregiver_id)}`, { [key]: next });
      await invalidateFamily(qc);
    } catch (e) {
      setNote({ tone: "bad", text: familyError(codeOf(e)) });
    }
    setPending((p) => { const rest = { ...p }; delete rest[key]; return rest; });
  }

  async function remove() {
    setBusy(true); setNote(null);
    try {
      const r = await apiDeleteCoded<{ unassigned_tasks?: number }>(`${familyPath}/${encodeURIComponent(m.caregiver_id)}`);
      const n = r.unassigned_tasks ?? 0;
      onRemoved(`${m.name} saiu da família.${n > 0 ? ` ${n === 1 ? "Uma tarefa voltou" : `${n} tarefas voltaram`} para sem responsável.` : ""}`);
      await invalidateFamily(qc);
    } catch (e) {
      setNote({ tone: "bad", text: familyError(codeOf(e)) });
      setMode("view");
    }
    setBusy(false);
  }

  const locked = whatsappLocked(m, getBoot().required);
  const whatsapp = !locked && (pending.receive_whatsapp ?? m.receive_whatsapp);
  const call = pending.receive_call ?? m.receive_call;

  return (
    <div className="flex flex-col gap-4 rounded-[14px] border border-rule p-4">
      <div className="flex items-start gap-3">
        <Avatar initial={(m.name.trim()[0] ?? "?").toUpperCase()} size={40} />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="text-[15px] leading-5 font-semibold break-words text-ink">{m.name}</span>
            {m.is_owner && <span className="rounded-full bg-primary-soft px-2 py-0.5 text-xs leading-[18px] font-medium text-primary-strong">Responsável</span>}
          </span>
          <span className="text-[13px] leading-5 break-words text-ink-muted">{[m.label && cap(m.label), formatPhone(m.phone) || m.phone].filter(Boolean).join(" · ")}</span>
        </div>
      </div>

      {mode === "edit" ? (
        <EditMember member={m} onClose={() => setMode("view")} />
      ) : (
        <>
          <div className="flex flex-col gap-3">
            <Switch label="Receber WhatsApp" ariaLabel={`Receber WhatsApp — ${m.name}`} hint={locked ? EVALUATOR_WHATSAPP_NOTE : undefined} checked={whatsapp} disabled={locked || pending.receive_whatsapp !== undefined} onChange={(v) => void toggle("receive_whatsapp", v)} />
            <Switch label="Receber ligação automática" ariaLabel={`Receber ligação automática — ${m.name}`} hint={CALL_HINT} checked={call} disabled={pending.receive_call !== undefined} onChange={(v) => void toggle("receive_call", v)} />
          </div>
          <Note note={note} />
          {mode === "remove" ? (
            <div className="flex flex-col gap-3 rounded-[10px] bg-[#FDECEA] p-3">
              <p className="text-[13px] leading-5 text-[#7A1710]">Remover {m.name}? A pessoa deixa de receber avisos e as tarefas voltam para sem responsável.</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={busy} onClick={() => void remove()} className="cursor-pointer rounded-full bg-urgent px-4 py-2 text-[14px] leading-5 font-medium text-white disabled:cursor-not-allowed disabled:opacity-50">{busy ? "Removendo…" : "Remover"}</button>
                <button type="button" disabled={busy} onClick={() => setMode("view")} className={`${secondaryButton} bg-white`}>Cancelar</button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              <button type="button" onClick={() => { setNote(null); setMode("edit"); }} className="cursor-pointer text-[14px] leading-5 font-medium text-ink underline underline-offset-4">Editar</button>
              {!m.is_owner && <button type="button" onClick={() => { setNote(null); setMode("remove"); }} className="cursor-pointer text-[14px] leading-5 font-medium text-urgent underline underline-offset-4">Remover</button>}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function EditMember({ member: m, onClose }: { member: FamilyMember; onClose: () => void }) {
  const qc = useQueryClient();
  const uid = useId();
  const initial = { name: m.name, label: m.label, phone: formatPhone(m.phone) || m.phone };
  const [form, setForm] = useState(initial);
  const [note, setNote] = useState<NoteValue>(null);
  const [saving, setSaving] = useState(false);
  const dirty = form.name !== initial.name || form.label !== initial.label || form.phone !== initial.phone;
  // A fresh member from the server replaces the fields only when nothing was typed.
  useEffect(() => { if (!dirty) setForm(initial); }, [m.name, m.label, m.phone]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => { setNote(null); setForm((f) => ({ ...f, [k]: e.target.value })); };

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!form.name.trim()) return setNote({ tone: "bad", text: "Informe o nome." });
    if (form.phone !== initial.phone && !isSendablePhone(form.phone)) return setNote({ tone: "bad", text: "Informe o telefone com DDD, por exemplo +55 81 99999-0001." });
    // Only what changed: a seeded phone kept as it was is not sent back.
    const patch = {
      ...(form.name !== initial.name ? { name: form.name.trim() } : {}),
      ...(form.label !== initial.label ? { label: form.label.trim() } : {}),
      ...(form.phone !== initial.phone ? { phone: `+${phoneDigits(form.phone)}` } : {}),
    };
    setSaving(true); setNote(null);
    try {
      await apiPutCoded(`${familyPath}/${encodeURIComponent(m.caregiver_id)}`, patch);
      await invalidateFamily(qc);
      setSaving(false);
      onClose();
    } catch (err) {
      setNote({ tone: "bad", text: familyError(codeOf(err)) });
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="flex flex-col gap-4" noValidate>
      <PersonFields uid={uid} form={form} set={set} setPhone={(v) => { setNote(null); setForm((f) => ({ ...f, phone: formatPhone(v) })); }} />
      <Note note={note} />
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={!dirty || saving} className={primaryButton}>{saving ? "Salvando…" : "Salvar"}</button>
        <button type="button" disabled={saving} onClick={onClose} className={secondaryButton}>{dirty ? "Descartar" : "Fechar"}</button>
      </div>
    </form>
  );
}

function PersonFields({ uid, form, set, setPhone }: { uid: string; form: { name: string; label: string; phone: string }; set: (k: "name" | "label") => (e: { target: { value: string } }) => void; setPhone: (v: string) => void }) {
  return (
    <>
      <Field id={`${uid}-name`} label="Nome"><input id={`${uid}-name`} className={input} value={form.name} onChange={set("name")} maxLength={80} autoComplete="off" /></Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id={`${uid}-label`} label="Rótulo"><input id={`${uid}-label`} className={input} value={form.label} onChange={set("label")} maxLength={30} placeholder="Ex.: filho, vizinha" /></Field>
        <Field id={`${uid}-phone`} label="Telefone (WhatsApp)">
          <input id={`${uid}-phone`} className={input} type="tel" inputMode="tel" value={form.phone} onChange={(e) => setPhone(e.target.value)} maxLength={20} autoComplete="off" placeholder="+55 81 99999-0001" />
        </Field>
      </div>
    </>
  );
}

function AddMember({ onDone }: { onDone: (text?: string) => void }) {
  const qc = useQueryClient();
  const uid = useId();
  const [form, setForm] = useState({ name: "", label: "", phone: "" });
  const locked = whatsappLocked(null, getBoot().required);
  // Off until the person agreed: a WhatsApp with health news needs their consent (LGPD).
  const [whatsapp, setWhatsapp] = useState(false);
  const [call, setCall] = useState(false);
  const [note, setNote] = useState<NoteValue>(null);
  const [saving, setSaving] = useState(false);
  const set = (k: "name" | "label") => (e: { target: { value: string } }) => { setNote(null); setForm((f) => ({ ...f, [k]: e.target.value })); };

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!form.name.trim()) return setNote({ tone: "bad", text: "Informe o nome." });
    if (!isSendablePhone(form.phone)) return setNote({ tone: "bad", text: "Informe o telefone com DDD, por exemplo +55 81 99999-0001." });
    setSaving(true); setNote(null);
    try {
      await apiPostCoded(familyPath, { name: form.name.trim(), label: form.label.trim(), phone: `+${phoneDigits(form.phone)}`, receive_whatsapp: whatsapp, receive_call: call });
      await invalidateFamily(qc);
      setSaving(false);
      onDone(`${form.name.trim()} entrou na família. Para receber os avisos de queda, coloque na ordem abaixo.`);
    } catch (err) {
      setNote({ tone: "bad", text: familyError(codeOf(err)) });
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="flex flex-col gap-4 rounded-[14px] border border-rule p-4" noValidate>
      <h4 className="text-[15px] leading-5 font-semibold text-ink">Adicionar pessoa</h4>
      <PersonFields uid={uid} form={form} set={set} setPhone={(v) => { setNote(null); setForm((f) => ({ ...f, phone: formatPhone(v) })); }} />
      <div className="flex flex-col gap-3">
        <Switch label="Receber WhatsApp" ariaLabel="Receber WhatsApp — nova pessoa" hint={locked ? EVALUATOR_WHATSAPP_NOTE : WHATSAPP_HINT} checked={whatsapp} disabled={locked} onChange={setWhatsapp} />
        <Switch label="Receber ligação automática" ariaLabel="Receber ligação automática — nova pessoa" hint={CALL_HINT} checked={call} onChange={setCall} />
      </div>
      <Note note={note} />
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={saving} className={primaryButton}>{saving ? "Salvando…" : "Adicionar"}</button>
        <button type="button" disabled={saving} onClick={() => onDone()} className={secondaryButton}>Cancelar</button>
      </div>
    </form>
  );
}
