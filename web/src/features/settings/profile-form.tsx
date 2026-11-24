import { useEffect, useId, useState, type FormEvent, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Avatar } from "../../components/brand";
import { ApiError, apiPut } from "../../lib/api";
import { formatPhone, isSendablePhone, phoneDigits } from "./phone";
import { profilePath, type Profile } from "./profile";

/** The "Perfil" tab: edit the caregiver's name, e-mail, phone and relation. Saved on the server. */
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

export function ProfileForm({ profile }: { profile: Profile }) {
  const qc = useQueryClient();
  const uid = useId();
  // The server stores "+5581999990001"; the field shows it masked.
  const initial = { name: profile.name, email: profile.email ?? "", phone: formatPhone(profile.phone), label: profile.label };
  const [form, setForm] = useState(initial);
  const [note, setNote] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  // A fresh profile from the server (after a save elsewhere) replaces what is typed only if nothing was edited.
  const dirty = form.name !== initial.name || form.email !== initial.email || form.phone !== initial.phone || form.label !== initial.label;
  useEffect(() => { if (!dirty) setForm(initial); }, [profile.name, profile.email, profile.phone, profile.label]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => { setNote(null); setForm((f) => ({ ...f, [k]: e.target.value })); };

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!form.name.trim()) return setNote({ tone: "bad", text: "Informe o nome." });
    if (form.email.trim() && !/^\S+@\S+\.\S+$/.test(form.email.trim())) return setNote({ tone: "bad", text: "Esse e-mail não parece certo." });
    if (!isSendablePhone(form.phone)) return setNote({ tone: "bad", text: "Informe o telefone com DDD, por exemplo +55 81 99999-0001." });
    setSaving(true); setNote(null);
    try {
      await apiPut(profilePath(profile.caregiver_id), { name: form.name, email: form.email.trim(), phone: `+${phoneDigits(form.phone)}`, label: form.label });
      // The header shows the name, and "Quem cuida do quê" the name and the relation.
      await Promise.all([qc.invalidateQueries({ queryKey: ["voice", "profile"] }), qc.invalidateQueries({ queryKey: ["voice", "overview"] }), qc.invalidateQueries({ queryKey: ["voice", "members"] })]);
      setNote({ tone: "ok", text: "Salvo." });
    } catch (err) {
      setNote({ tone: "bad", text: err instanceof ApiError && err.status === 400 ? "Confira os campos: o servidor não aceitou." : "Não consegui salvar agora." });
    }
    setSaving(false);
  }

  return (
    <form onSubmit={save} className="flex flex-col gap-4" noValidate>
      <div className="flex items-center gap-3">
        <Avatar initial={(form.name.trim()[0] ?? "?").toUpperCase()} size={44} />
        <div className="flex flex-col">
          <span className="text-[15px] leading-5 font-semibold text-ink">{form.name.trim() || "Sem nome"}</span>
          <span className="text-xs leading-[18px] text-ink-muted">Cuida do {profile.person.name}</span>
        </div>
      </div>
      <Field id={`${uid}-name`} label="Nome"><input id={`${uid}-name`} className={input} value={form.name} onChange={set("name")} maxLength={80} autoComplete="name" /></Field>
      <Field id={`${uid}-email`} label="E-mail"><input id={`${uid}-email`} className={input} type="email" value={form.email} onChange={set("email")} maxLength={120} autoComplete="email" placeholder="voce@exemplo.com" /></Field>
      <Field id={`${uid}-phone`} label="Telefone (WhatsApp)" hint="É para este número que vão os avisos da família.">
        <input id={`${uid}-phone`} className={input} type="tel" value={form.phone} onChange={(e) => { setNote(null); setForm((f) => ({ ...f, phone: formatPhone(e.target.value) })); }} inputMode="tel" maxLength={20} autoComplete="tel" placeholder="+55 81 99999-0001" />
      </Field>
      <Field id={`${uid}-label`} label={`Relação com ${profile.person.name}`} hint="Por exemplo: filha, filho, neta, vizinho.">
        <input id={`${uid}-label`} className={input} value={form.label} onChange={set("label")} maxLength={30} />
      </Field>
      {note && <p role="status" className={`rounded-[10px] px-3 py-2 text-[13px] leading-5 ${note.tone === "ok" ? "bg-resolved-soft text-resolved" : "bg-[#FDECEA] text-[#7A1710]"}`}>{note.text}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={!dirty || saving} className="cursor-pointer rounded-full bg-ink px-4 py-2 text-[14px] leading-5 font-medium text-white transition-colors hover:bg-primary-strong disabled:cursor-not-allowed disabled:opacity-50">{saving ? "Salvando…" : "Salvar"}</button>
        {dirty && <button type="button" onClick={() => { setForm(initial); setNote(null); }} className="cursor-pointer rounded-full border border-rule px-4 py-2 text-[14px] leading-5 font-medium text-ink hover:bg-[#F2F1F4]">Descartar</button>}
      </div>
    </form>
  );
}

