import { useEffect, useId, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ApiCodeError, apiPutCoded } from "../../lib/api";
import { allowedChannels, channelLabel, familyError, invalidateFamily, isDirty, MAX_STEPS, moveStep, newStepId, nextOrderState, orderFrom, policyPath, SAMU_OPTIONS, validatePolicy, WAIT_OPTIONS, waitLabel, waitOptionLabel, type Channel, type FamilyMember, type OrderState, type OrderStep, type PolicyView } from "./family";
import { Note, SaveBar, secondaryButton, type NoteValue } from "./ui";

/**
 * The order of alerts: who the Nolie tells first after a fall, by which channel and how long it waits before the
 * next one, and when it tells the family to call SAMU. Saved with one PUT; applies to the next incident.
 */

/** A new step: the next one goes right away. */
const DEFAULT_WAIT = 0;
const select = "min-w-0 rounded-[10px] border border-rule bg-white py-1.5 pr-9 pl-3 text-[13px] leading-5 text-ink outline-none focus:border-ink";
const iconButton = "flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full border border-rule text-[14px] text-ink hover:bg-[#F2F1F4] disabled:cursor-not-allowed disabled:opacity-40";

/** The options, with the current value kept even when it is not one of the usual ones. */
const withCurrent = (opts: number[], v: number) => (opts.includes(v) ? opts : [...opts, v].sort((x, y) => x - y));

export function EscalationOrder({ members, policy }: { members: FamilyMember[]; policy: PolicyView | null }) {
  const qc = useQueryClient();
  const uid = useId();
  const [state, setState] = useState<OrderState>(() => { const o = orderFrom(policy); return { base: o, local: o }; });
  const form = state.local;
  const setForm = (f: (o: OrderState["local"]) => OrderState["local"]) => setState((s) => ({ ...s, local: f(s.local) }));
  const [note, setNote] = useState<NoteValue>(null);
  const [saving, setSaving] = useState(false);
  // Dirty against the server order this copy started from, not against the latest one.
  const dirty = isDirty(state);
  // A fresh order from the server (a switch turned off drops its steps) fills the editor again, unless it was edited.
  const serverKey = JSON.stringify([policy?.samu_guidance_after_s, policy?.steps.map((s) => [s.caregiver_id, s.channel, s.wait_s])]);
  useEffect(() => { setState((s) => nextOrderState(s, orderFrom(policy))); }, [serverKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const discard = () => { const o = orderFrom(policy); setState({ base: o, local: o }); setNote(null); };

  const reachable = members.filter((m) => allowedChannels(m).length > 0);
  const nameOf = (id: string) => members.find((m) => m.caregiver_id === id)?.name ?? policy?.steps.find((s) => s.caregiver_id === id)?.caregiver_name ?? "Alguém que saiu";
  const edit = (steps: OrderStep[]) => { setNote(null); setForm((f) => ({ ...f, steps })); };
  const patch = (i: number, p: Partial<OrderStep>) => edit(form.steps.map((s, j) => (j === i ? { ...s, ...p } : s)));

  const choosePerson = (i: number, id: string) => {
    const m = members.find((x) => x.caregiver_id === id);
    const allowed = m ? allowedChannels(m) : [];
    const current = form.steps[i]!.channel;
    patch(i, { caregiver_id: id, channel: (allowed as Channel[]).includes(current) ? current : (allowed[0] ?? current) });
  };
  const addStep = () => {
    // The first person not yet in the order, else the first one who can be told.
    const m = reachable.find((x) => !form.steps.some((s) => s.caregiver_id === x.caregiver_id)) ?? reachable[0];
    if (m) edit([...form.steps, { id: newStepId(), caregiver_id: m.caregiver_id, channel: allowedChannels(m)[0]!, wait_s: DEFAULT_WAIT }]);
  };

  async function save(e: FormEvent) {
    e.preventDefault();
    const problem = validatePolicy(form.steps, members);
    if (problem) return setNote({ tone: "bad", text: problem });
    setSaving(true); setNote(null);
    try {
      await apiPutCoded(policyPath, { steps: form.steps.map(({ caregiver_id, channel, wait_s }) => ({ caregiver_id, channel, wait_s })), samu_guidance_after_s: form.samu });
      setState((s) => ({ ...s, base: s.local }));
      await invalidateFamily(qc);
      setNote({ tone: "ok", text: "Salvo. Vale a partir do próximo alerta." });
    } catch (err) {
      setNote({ tone: "bad", text: familyError(err instanceof ApiCodeError ? err.code : undefined) });
    }
    setSaving(false);
  }

  return (
    <form onSubmit={save} className="flex flex-col gap-4" noValidate>
      {form.steps.length === 0 ? (
        <p className="rounded-[10px] border border-dashed border-rule p-4 text-[13px] leading-5 text-ink-muted">Ninguém na ordem ainda. Adicione um passo.</p>
      ) : (
        <ol className="flex flex-col gap-2">
          {form.steps.map((s, i) => {
            const m = members.find((x) => x.caregiver_id === s.caregiver_id);
            const channels: Channel[] = m ? allowedChannels(m) : [];
            const people = m && !reachable.includes(m) ? [...reachable, m] : reachable;
            return (
              <li key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-2.5 rounded-[14px] border border-rule p-3">
                <span aria-hidden="true" className="flex size-7 shrink-0 items-center justify-center rounded-full bg-[#F2F1F4] text-[13px] leading-5 font-semibold text-ink">{i + 1}</span>
                <div className="order-last grid min-w-0 flex-1 basis-full grid-cols-1 gap-2 sm:order-none sm:basis-0 sm:grid-cols-3">
                  <select aria-label={`Quem, no passo ${i + 1}`} className={`${select} w-full`} value={s.caregiver_id} onChange={(e) => choosePerson(i, e.target.value)}>
                    {!m && <option value={s.caregiver_id}>{nameOf(s.caregiver_id)} (saiu)</option>}
                    {people.map((p) => <option key={p.caregiver_id} value={p.caregiver_id}>{p.name}</option>)}
                  </select>
                  <select aria-label={`Canal, no passo ${i + 1}`} className={`${select} w-full`} value={s.channel} onChange={(e) => patch(i, { channel: e.target.value as Channel })}>
                    {!channels.includes(s.channel) && <option value={s.channel}>{channelLabel(s.channel)} (desligado)</option>}
                    {channels.map((c) => <option key={c} value={c}>{channelLabel(c)}</option>)}
                  </select>
                  <select aria-label={`Espera, no passo ${i + 1}`} className={`${select} w-full`} value={s.wait_s} onChange={(e) => patch(i, { wait_s: Number(e.target.value) })}>
                    {withCurrent(WAIT_OPTIONS, s.wait_s).map((w) => <option key={w} value={w}>{waitOptionLabel(w)}</option>)}
                  </select>
                </div>
                <div className="ml-auto flex shrink-0 gap-1.5">
                  <button type="button" aria-label={`Subir o passo ${i + 1}`} disabled={i === 0} onClick={() => edit(moveStep(form.steps, i, -1))} className={iconButton}>↑</button>
                  <button type="button" aria-label={`Descer o passo ${i + 1}`} disabled={i === form.steps.length - 1} onClick={() => edit(moveStep(form.steps, i, 1))} className={iconButton}>↓</button>
                  <button type="button" aria-label={`Remover o passo ${i + 1}`} onClick={() => edit(form.steps.filter((_, j) => j !== i))} className={iconButton}>×</button>
                </div>
              </li>
            );
          })}
        </ol>
      )}
      {form.steps.length < MAX_STEPS && reachable.length > 0 && (
        <button type="button" onClick={addStep} className={`${secondaryButton} w-fit`}>Adicionar passo</button>
      )}

      <div className="flex flex-col gap-1">
        <label htmlFor={`${uid}-samu`} className="text-[13px] leading-5 font-medium text-ink">Orientar a ligar para o SAMU depois de</label>
        <select id={`${uid}-samu`} className={`${select} w-fit`} value={form.samu} onChange={(e) => { setNote(null); setForm((f) => ({ ...f, samu: Number(e.target.value) })); }}>
          {withCurrent(SAMU_OPTIONS, form.samu).map((v) => <option key={v} value={v}>{waitLabel(v)}</option>)}
        </select>
        <p className="text-xs leading-[18px] text-ink-muted">Contado depois do último passo. O alerta orienta a família a ligar 192; a Nolie não liga para o SAMU.</p>
      </div>

      <Note note={note} />
      <SaveBar dirty={dirty} saving={saving} onDiscard={discard} label="Salvar a ordem" />
    </form>
  );
}
