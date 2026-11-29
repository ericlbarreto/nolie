import { useEffect, useId, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiCodeError, apiDeleteCoded, apiGet, apiPostCoded, apiPutCoded, API_URL } from "../../lib/api";
import { doctorError, doctorsKey, doctorsPath, invalidateDoctors, LEGACY_SPECIALTY, specialtyChoice, specialtyLabel, SPECIALTIES, toDoctorBody, validateDoctor, NAME_MAX, type Doctor, type DoctorForm } from "./doctors";
import { formatPhone } from "./phone";
import { Field, input, Note, primaryButton, secondaryButton, type NoteValue } from "./ui";

/** The "Médicos" tab: the person's doctors, each with a specialty from the API's list and a WhatsApp phone. */

const codeOf = (e: unknown) => (e instanceof ApiCodeError ? e.code : undefined);

export function useDoctors() {
  return useQuery({ queryKey: doctorsKey, enabled: API_URL !== undefined, queryFn: () => apiGet<{ items: Doctor[] }>(doctorsPath) });
}

export function DoctorsTab() {
  const doctors = useDoctors();
  const [adding, setAdding] = useState(false);
  const [note, setNote] = useState<NoteValue>(null);
  if (!doctors.data) return <p className="text-[13px] leading-5 text-ink-muted">{doctors.isError ? "Sem conexão com o servidor." : "Carregando os médicos…"}</p>;
  const items = doctors.data.items;
  return (
    <div className="flex flex-col gap-3">
      <Note note={note} />
      {items.length === 0 && !adding && <p className="text-[14px] leading-5 text-ink-muted">Nenhum médico cadastrado ainda.</p>}
      <ul className="flex flex-col gap-3">
        {items.map((m) => (
          <li key={m.id}><DoctorCard doctor={m} onRemoved={(text) => setNote({ tone: "ok", text })} /></li>
        ))}
      </ul>
      {adding ? (
        <AddDoctor onDone={() => setAdding(false)} />
      ) : (
        <button type="button" onClick={() => { setAdding(true); setNote(null); }} className={`${secondaryButton} w-fit`}>Adicionar médico</button>
      )}
    </div>
  );
}

/** `legacy`: a specialty saved before the list existed, kept as its own option (see `specialtyChoice`). */
function DoctorFields({ uid, form, set, setPhone, legacy = null }: { uid: string; form: DoctorForm; set: (k: keyof DoctorForm) => (e: { target: { value: string } }) => void; setPhone: (v: string) => void; legacy?: string | null }) {
  return (
    <>
      <Field id={`${uid}-name`} label="Nome"><input id={`${uid}-name`} className={input} value={form.name} onChange={set("name")} maxLength={NAME_MAX + 20} autoComplete="off" placeholder="Ex.: Dra. Ana Lima" /></Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id={`${uid}-specialty`} label="Especialidade">
          <select id={`${uid}-specialty`} className={input} value={form.specialty} onChange={set("specialty")}>
            <option value="">Sem especialidade</option>
            {legacy && <option value={LEGACY_SPECIALTY}>{legacy} (antiga)</option>}
            {SPECIALTIES.map((sp) => <option key={sp} value={sp}>{specialtyLabel(sp)}</option>)}
          </select>
        </Field>
        <Field id={`${uid}-phone`} label="Telefone (WhatsApp)"><input id={`${uid}-phone`} className={input} type="tel" inputMode="tel" value={form.phone} onChange={(e) => setPhone(e.target.value)} maxLength={20} autoComplete="off" placeholder="+55 81 99999-0001" /></Field>
      </div>
    </>
  );
}

function DoctorCard({ doctor: m, onRemoved }: { doctor: Doctor; onRemoved: (text: string) => void }) {
  const qc = useQueryClient();
  const [mode, setMode] = useState<"view" | "edit" | "remove">("view");
  const [note, setNote] = useState<NoteValue>(null);
  const [busy, setBusy] = useState(false);

  async function remove() {
    setBusy(true); setNote(null);
    try {
      await apiDeleteCoded(`${doctorsPath}/${encodeURIComponent(m.id)}`);
      onRemoved(`${m.name} foi removido.`);
      await invalidateDoctors(qc);
    } catch (e) {
      setNote({ tone: "bad", text: doctorError(codeOf(e)) });
      setMode("view");
    }
    setBusy(false);
  }

  return (
    <div className="flex flex-col gap-3 rounded-[14px] border border-rule p-4">
      {mode === "edit" ? (
        <EditDoctor doctor={m} onClose={() => setMode("view")} />
      ) : (
        <>
          <div className="flex min-w-0 flex-col">
            <span className="text-[15px] leading-5 font-semibold break-words text-ink">{m.name}</span>
            <span className="text-[13px] leading-5 break-words text-ink-muted">{[m.specialty && specialtyLabel(m.specialty), formatPhone(m.phone) || m.phone].filter(Boolean).join(" · ")}</span>
          </div>
          <Note note={note} />
          {mode === "remove" ? (
            <div className="flex flex-col gap-3 rounded-[10px] bg-[#FDECEA] p-3">
              <p className="text-[13px] leading-5 text-[#7A1710]">Remover {m.name}?</p>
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

function EditDoctor({ doctor: m, onClose }: { doctor: Doctor; onClose: () => void }) {
  const qc = useQueryClient();
  const uid = useId();
  const choice = specialtyChoice(m.specialty);
  const initial: DoctorForm = { name: m.name, specialty: choice.value, phone: formatPhone(m.phone) || m.phone };
  const [form, setForm] = useState(initial);
  const [note, setNote] = useState<NoteValue>(null);
  const [saving, setSaving] = useState(false);
  const dirty = form.name !== initial.name || form.specialty !== initial.specialty || form.phone !== initial.phone;
  // A fresh medicine from the server replaces the fields only when nothing was typed.
  useEffect(() => { if (!dirty) setForm(initial); }, [m.name, m.specialty, m.phone]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k: keyof DoctorForm) => (e: { target: { value: string } }) => { setNote(null); setForm((f) => ({ ...f, [k]: e.target.value })); };

  async function save(e: FormEvent) {
    e.preventDefault();
    const bad = validateDoctor(form);
    if (bad) return setNote({ tone: "bad", text: bad });
    setSaving(true); setNote(null);
    try {
      await apiPutCoded(`${doctorsPath}/${encodeURIComponent(m.id)}`, toDoctorBody(form));
      await invalidateDoctors(qc);
      setSaving(false);
      onClose();
    } catch (err) {
      setNote({ tone: "bad", text: doctorError(codeOf(err)) });
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="flex flex-col gap-4" noValidate>
      <DoctorFields uid={uid} form={form} set={set} legacy={choice.legacy} setPhone={(v) => { setNote(null); setForm((f) => ({ ...f, phone: formatPhone(v) })); }} />
      <Note note={note} />
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={!dirty || saving} className={primaryButton}>{saving ? "Salvando…" : "Salvar"}</button>
        <button type="button" disabled={saving} onClick={onClose} className={secondaryButton}>{dirty ? "Descartar" : "Fechar"}</button>
      </div>
    </form>
  );
}

function AddDoctor({ onDone }: { onDone: () => void }) {
  const qc = useQueryClient();
  const uid = useId();
  const [form, setForm] = useState<DoctorForm>({ name: "", specialty: "", phone: "" });
  const [note, setNote] = useState<NoteValue>(null);
  const [saving, setSaving] = useState(false);
  const set = (k: keyof DoctorForm) => (e: { target: { value: string } }) => { setNote(null); setForm((f) => ({ ...f, [k]: e.target.value })); };

  async function save(e: FormEvent) {
    e.preventDefault();
    const bad = validateDoctor(form);
    if (bad) return setNote({ tone: "bad", text: bad });
    setSaving(true); setNote(null);
    try {
      await apiPostCoded(doctorsPath, toDoctorBody(form));
      await invalidateDoctors(qc);
      setSaving(false);
      onDone();
    } catch (err) {
      setNote({ tone: "bad", text: doctorError(codeOf(err)) });
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="flex flex-col gap-4 rounded-[14px] border border-rule p-4" noValidate>
      <h4 className="text-[15px] leading-5 font-semibold text-ink">Adicionar médico</h4>
      <DoctorFields uid={uid} form={form} set={set} setPhone={(v) => { setNote(null); setForm((f) => ({ ...f, phone: formatPhone(v) })); }} />
      <Note note={note} />
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={saving} className={primaryButton}>{saving ? "Salvando…" : "Adicionar"}</button>
        <button type="button" disabled={saving} onClick={onDone} className={secondaryButton}>Cancelar</button>
      </div>
    </form>
  );
}
