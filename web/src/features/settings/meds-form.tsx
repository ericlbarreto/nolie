import { useEffect, useId, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiCodeError, apiDeleteCoded, apiGet, apiPostCoded, apiPutCoded, API_URL } from "../../lib/api";
import { invalidateMeds, medError, medsKey, medsPath, toMedBody, toMedPatch, validateMed, DOSE_MAX, NAME_MAX, PURPOSE_MAX, type MedForm, type Medication } from "./meds";
import { Field, input, Note, primaryButton, secondaryButton, type NoteValue } from "./ui";

/** The "Remédios" tab: the medicines and what each one is for, so "o remédio da pressão" is understood. */

const codeOf = (e: unknown) => (e instanceof ApiCodeError ? e.code : undefined);
const PURPOSE_HINT = "Ex.: pressão, diabetes. É assim que a Nolie entende “o remédio da pressão”.";

export function useMedications() {
  return useQuery({ queryKey: medsKey, enabled: API_URL !== undefined, queryFn: () => apiGet<{ items: Medication[] }>(medsPath) });
}

export function MedsTab() {
  const meds = useMedications();
  const [adding, setAdding] = useState(false);
  const [note, setNote] = useState<NoteValue>(null);
  if (!meds.data) return <p className="text-[13px] leading-5 text-ink-muted">{meds.isError ? "Sem conexão com o servidor." : "Carregando os remédios…"}</p>;
  const items = meds.data.items;
  return (
    <div className="flex flex-col gap-3">
      <Note note={note} />
      {items.length === 0 && !adding && <p className="text-[14px] leading-5 text-ink-muted">Nenhum remédio cadastrado ainda.</p>}
      <ul className="flex flex-col gap-3">
        {items.map((m) => (
          <li key={m.id}><MedCard med={m} onRemoved={(text) => setNote({ tone: "ok", text })} /></li>
        ))}
      </ul>
      {adding ? (
        <AddMed onDone={() => setAdding(false)} />
      ) : (
        <button type="button" onClick={() => { setAdding(true); setNote(null); }} className={`${secondaryButton} w-fit`}>Adicionar remédio</button>
      )}
    </div>
  );
}

function MedFields({ uid, form, set }: { uid: string; form: MedForm; set: (k: keyof MedForm) => (e: { target: { value: string } }) => void }) {
  return (
    <>
      <Field id={`${uid}-name`} label="Nome"><input id={`${uid}-name`} className={input} value={form.name} onChange={set("name")} maxLength={NAME_MAX + 20} autoComplete="off" placeholder="Ex.: Losartana" /></Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id={`${uid}-dose`} label="Dose"><input id={`${uid}-dose`} className={input} value={form.dose} onChange={set("dose")} maxLength={DOSE_MAX + 20} autoComplete="off" placeholder="Ex.: 50 mg" /></Field>
        <Field id={`${uid}-purpose`} label="Para que serve" hint={PURPOSE_HINT}><input id={`${uid}-purpose`} className={input} value={form.purpose} onChange={set("purpose")} maxLength={PURPOSE_MAX + 20} autoComplete="off" /></Field>
      </div>
    </>
  );
}

function MedCard({ med: m, onRemoved }: { med: Medication; onRemoved: (text: string) => void }) {
  const qc = useQueryClient();
  const [mode, setMode] = useState<"view" | "edit" | "remove">("view");
  const [note, setNote] = useState<NoteValue>(null);
  const [busy, setBusy] = useState(false);

  async function remove() {
    setBusy(true); setNote(null);
    try {
      await apiDeleteCoded(`${medsPath}/${encodeURIComponent(m.id)}`);
      onRemoved(`${m.name} foi removido.`);
      await invalidateMeds(qc);
    } catch (e) {
      setNote({ tone: "bad", text: medError(codeOf(e)) });
      setMode("view");
    }
    setBusy(false);
  }

  return (
    <div className="flex flex-col gap-3 rounded-[14px] border border-rule p-4">
      {mode === "edit" ? (
        <EditMed med={m} onClose={() => setMode("view")} />
      ) : (
        <>
          <div className="flex min-w-0 flex-col">
            <span className="text-[15px] leading-5 font-semibold break-words text-ink">{m.name}{m.dose ? ` ${m.dose}` : ""}</span>
            {m.purpose && <span className="text-[13px] leading-5 break-words text-ink-muted">Para: {m.purpose}</span>}
          </div>
          <Note note={note} />
          {mode === "remove" ? (
            <div className="flex flex-col gap-3 rounded-[10px] bg-[#FDECEA] p-3">
              <p className="text-[13px] leading-5 text-[#7A1710]">Remover {m.name}? Os recados antigos continuam como estão.</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={busy} onClick={() => void remove()} className="cursor-pointer rounded-full bg-urgent px-4 py-2 text-[14px] leading-5 font-medium text-white disabled:cursor-not-allowed disabled:opacity-50">{busy ? "Removendo…" : "Remover"}</button>
                <button type="button" disabled={busy} onClick={() => setMode("view")} className={`${secondaryButton} bg-white`}>Cancelar</button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              <button type="button" onClick={() => { setNote(null); setMode("edit"); }} className="cursor-pointer text-[14px] leading-5 font-medium text-ink underline underline-offset-4">Editar</button>
              <button type="button" onClick={() => { setNote(null); setMode("remove"); }} className="cursor-pointer text-[14px] leading-5 font-medium text-urgent underline underline-offset-4">Remover</button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function EditMed({ med: m, onClose }: { med: Medication; onClose: () => void }) {
  const qc = useQueryClient();
  const uid = useId();
  const initial: MedForm = { name: m.name, dose: m.dose ?? "", purpose: m.purpose ?? "" };
  const [form, setForm] = useState(initial);
  const [note, setNote] = useState<NoteValue>(null);
  const [saving, setSaving] = useState(false);
  const dirty = form.name !== initial.name || form.dose !== initial.dose || form.purpose !== initial.purpose;
  // A fresh medicine from the server replaces the fields only when nothing was typed.
  useEffect(() => { if (!dirty) setForm(initial); }, [m.name, m.dose, m.purpose]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k: keyof MedForm) => (e: { target: { value: string } }) => { setNote(null); setForm((f) => ({ ...f, [k]: e.target.value })); };

  async function save(e: FormEvent) {
    e.preventDefault();
    const bad = validateMed(form);
    if (bad) return setNote({ tone: "bad", text: bad });
    setSaving(true); setNote(null);
    try {
      await apiPutCoded(`${medsPath}/${encodeURIComponent(m.id)}`, toMedPatch(form));
      await invalidateMeds(qc);
      setSaving(false);
      onClose();
    } catch (err) {
      setNote({ tone: "bad", text: medError(codeOf(err)) });
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="flex flex-col gap-4" noValidate>
      <MedFields uid={uid} form={form} set={set} />
      <Note note={note} />
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={!dirty || saving} className={primaryButton}>{saving ? "Salvando…" : "Salvar"}</button>
        <button type="button" disabled={saving} onClick={onClose} className={secondaryButton}>{dirty ? "Descartar" : "Fechar"}</button>
      </div>
    </form>
  );
}

function AddMed({ onDone }: { onDone: () => void }) {
  const qc = useQueryClient();
  const uid = useId();
  const [form, setForm] = useState<MedForm>({ name: "", dose: "", purpose: "" });
  const [note, setNote] = useState<NoteValue>(null);
  const [saving, setSaving] = useState(false);
  const set = (k: keyof MedForm) => (e: { target: { value: string } }) => { setNote(null); setForm((f) => ({ ...f, [k]: e.target.value })); };

  async function save(e: FormEvent) {
    e.preventDefault();
    const bad = validateMed(form);
    if (bad) return setNote({ tone: "bad", text: bad });
    setSaving(true); setNote(null);
    try {
      await apiPostCoded(medsPath, toMedBody(form));
      await invalidateMeds(qc);
      setSaving(false);
      onDone();
    } catch (err) {
      setNote({ tone: "bad", text: medError(codeOf(err)) });
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="flex flex-col gap-4 rounded-[14px] border border-rule p-4" noValidate>
      <h4 className="text-[15px] leading-5 font-semibold text-ink">Adicionar remédio</h4>
      <MedFields uid={uid} form={form} set={set} />
      <Note note={note} />
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={saving} className={primaryButton}>{saving ? "Salvando…" : "Adicionar"}</button>
        <button type="button" disabled={saving} onClick={onDone} className={secondaryButton}>Cancelar</button>
      </div>
    </form>
  );
}
