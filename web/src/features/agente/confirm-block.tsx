import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { ConfirmBlock } from "./data";
import { cancelProposal, confirmProposal, proposalOutcome, unescapeLabel } from "./proposals";

/** The agent's proposal: "Quer confirmar: <label>?" with Confirmar / Agora não. One answer only. */
export function ConfirmBlockView({ block }: { block: ConfirmBlock }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  async function answer(confirm: boolean) {
    if (busy || result) return;
    setBusy(true);
    try {
      await (confirm ? confirmProposal(block.proposal_id) : cancelProposal(block.proposal_id));
      setResult(confirm ? "Feito." : "Ok, cancelado.");
      if (confirm) void qc.invalidateQueries({ queryKey: ["voice"] });
    } catch (e) {
      setResult(proposalOutcome(e));
    } finally {
      setBusy(false);
    }
  }

  const disabled = busy || result !== null;
  return (
    <div className="flex flex-col gap-2 rounded-md bg-bg p-3">
      <p className="text-sm leading-[18px] font-bold text-ink">Quer confirmar: {unescapeLabel(block.label)}?</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={disabled} onClick={() => void answer(true)} className="cursor-pointer rounded-full bg-primary-strong px-4 py-2 text-sm font-bold text-white disabled:cursor-default disabled:opacity-50">
          Confirmar
        </button>
        <button type="button" disabled={disabled} onClick={() => void answer(false)} className="cursor-pointer rounded-full bg-paper px-4 py-2 text-sm font-bold text-ink disabled:cursor-default disabled:opacity-50">
          Agora não
        </button>
      </div>
      {result && <p role="status" className="text-xs leading-4 text-ink-muted">{result}</p>}
    </div>
  );
}
