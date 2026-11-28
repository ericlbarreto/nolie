import { useState } from "react";
import { Link } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiCodeError, apiGet, apiPostCoded, PERSON_ID } from "../../lib/api";
import { hasHomeAddress, searchFailure, type PharmacyPanel } from "./pharmacy-panel";
import { liveEnabled } from "./live";
import { DarkButton } from "./ui";

/** The home address query shared with the settings tab (same key, so saving the address there refreshes this). */
export function useHomeAddress() {
  const q = useQuery({ queryKey: ["voice", "home"], enabled: liveEnabled, queryFn: () => apiGet<{ name: string; address: string; city: string }>(`/api/persons/${PERSON_ID}/home`) });
  return { name: q.data?.name || "a pessoa", has: hasHomeAddress(q.data) };
}

/** Shown on a medicine task with no pharmacies: a link to register the address, or the button that searches now. */
export function PharmacyHint({ panel, taskId, name }: { panel: Exclude<PharmacyPanel, "list" | "none">; taskId: string; name: string }) {
  const qc = useQueryClient();
  const [state, setState] = useState<{ kind: "idle" } | { kind: "busy" } | { kind: "error"; text: string }>({ kind: "idle" });

  async function search() {
    setState({ kind: "busy" });
    try {
      await apiPostCoded(`/api/persons/${PERSON_ID}/tasks/${taskId}/pharmacies`);
      await qc.invalidateQueries({ queryKey: ["voice"] });
      setState({ kind: "idle" });
    } catch (e) {
      const c = e instanceof ApiCodeError ? e : undefined;
      setState({ kind: "error", text: searchFailure(c?.status, c?.code) });
    }
  }

  return (
    <section aria-label="Farmácias perto" className="flex min-w-0 flex-col gap-3 rounded-lg border border-rule bg-paper p-5">
      {panel === "no-address" ? (
        <>
          <p className="text-[15px] leading-6 text-ink">Cadastre o endereço do {name} para ver farmácias perto.</p>
          <Link to="/config?tab=casa" className="w-fit rounded-sm text-[14px] leading-5 font-semibold text-primary-strong underline-offset-4 hover:underline">Cadastrar endereço →</Link>
        </>
      ) : (
        <>
          <p className="text-[15px] leading-6 text-ink">Veja as farmácias perto da casa do {name}.</p>
          <div className="flex flex-wrap items-center gap-3">
            <DarkButton onClick={() => void search()} disabled={state.kind === "busy"}>{state.kind === "busy" ? "Buscando…" : "Buscar farmácias perto"}</DarkButton>
            {state.kind === "error" && <p role="alert" className="text-[13px] leading-5 text-ink-muted">{state.text}</p>}
          </div>
        </>
      )}
    </section>
  );
}
