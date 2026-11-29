/** What the pharmacy block of a medicine task shows. Pure, so the three cases are tested without a screen. */
export type PharmacyPanel = "list" | "no-address" | "search" | "none";

export function pharmacyPanel(input: { isMedicine: boolean; live: boolean; pharmacyCount: number; hasAddress: boolean | undefined }): PharmacyPanel {
  if (!input.isMedicine) return "none";
  if (input.pharmacyCount > 0) return "list";
  if (!input.live || input.hasAddress === undefined) return "none"; // demo data, or the address is still loading
  return input.hasAddress ? "search" : "no-address";
}

/** The elder's registered address counts only with a street and a city. */
export const hasHomeAddress = (home: { address?: string; city?: string } | undefined): boolean | undefined =>
  home ? !!home.address?.trim() && !!home.city?.trim() : undefined;

/** Short pt-BR text for a failed search (409 means the address was cleared meanwhile). */
export function searchFailure(status: number | undefined, code: string | undefined): string {
  if (status === 409 && code === "no_address") return "Cadastre o endereço antes de buscar.";
  if (status === 404 && code === "no_quote") return "Esta tarefa ainda não tem a busca de preços; não dá para buscar farmácias.";
  if (status === 409 && code === "search_in_progress") return "A busca já está em andamento.";
  if (status === 502) return "Não consegui buscar as farmácias agora. Tente de novo em instantes.";
  return "Não consegui buscar agora. Tente de novo.";
}

/** The note after a search that went through: nothing when pharmacies came back (the map shows), else a short line. */
export const emptySearchNote = (count: number | undefined): string | null => (count === 0 ? "Não achei farmácias perto desse endereço." : null);
