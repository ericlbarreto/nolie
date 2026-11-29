import { isInAppBrowser } from "../pulseira/machine";

/**
 * The decisions of the evaluator's entry pages (`/comecar`, `/pronto`, `/entrar/<código>`, `/pulseira?c=`), kept
 * pure so they are tested without a browser. In mode "0" (signup not required) every page behaves as before.
 */

/** `/comecar` exists only in evaluator mode; mode "0" goes to the Painel. */
export function comecarRedirect(required: boolean): "/painel" | null {
  return required ? null : "/painel";
}

/** `/pronto` needs the evaluator's session; mode "0" has no ready screen. */
export function prontoRedirect(required: boolean, hasSession: boolean): "/painel" | "/comecar" | null {
  if (!required) return "/painel";
  return hasSession ? null : "/comecar";
}

export type EntrarPlan = { kind: "go"; to: "/painel" | "/comecar" } | { kind: "exchange"; code: string };

/** `/entrar/<código>` restores the evaluator's session in another browser of theirs. */
export function entrarPlan(required: boolean, code: string | undefined): EntrarPlan {
  if (!required) return { kind: "go", to: "/painel" };
  const c = code?.trim();
  return c ? { kind: "exchange", code: c } : { kind: "go", to: "/comecar" };
}

/** Two spellings of the same access code (the API forgives case, spaces and dashes too). */
export function sameCode(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false;
  const n = (s: string) => s.toUpperCase().replace(/[\s-]/g, "");
  return n(a) === n(b);
}

export type PulseiraEntry = { kind: "mount" } | { kind: "strip" } | { kind: "exchange"; code: string } | { kind: "embedded" };

/**
 * What `/pulseira` does before mounting the wristband. With `?c=<código>` in evaluator mode: inside an app's own
 * browser (Instagram, WhatsApp...) it does not take the code (that browser keeps its own storage and lacks the
 * sensors) and asks to open the link in Safari or Chrome; a code this browser already holds is only removed from
 * the address; any other code is exchanged for its session first. Mode "0" and the local demo mount as today.
 */
export function pulseiraEntry(input: { hasApi: boolean; required: boolean; code: string | undefined; savedCode: string | undefined; embedded: boolean }): PulseiraEntry {
  const code = input.code?.trim();
  if (!input.hasApi || !input.required || !code) return { kind: "mount" };
  if (input.embedded) return { kind: "embedded" };
  if (sameCode(code, input.savedCode)) return { kind: "strip" };
  return { kind: "exchange", code };
}

/** The query without the pairing code `c` (the code must not stay in the address bar or the history). */
export function withoutCode(search: string): string {
  const params = new URLSearchParams(search);
  params.delete("c");
  const rest = params.toString();
  return rest ? `?${rest}` : "";
}

/** The link that turns a phone into this evaluator's wristband (QR and "Copiar link"). */
export function pulseiraLink(origin: string, code: string): string {
  return `${origin.replace(/\/+$/, "")}/pulseira?c=${encodeURIComponent(code)}`;
}

/** What the "Simular no celular" QR opens: the evaluator's pairing link, or the plain wristband page (mode "0"). */
export function qrTarget(origin: string, boot: { required: boolean; session: { accessCode: string } | null }): string {
  if (boot.required && boot.session) return pulseiraLink(origin, boot.session.accessCode);
  return `${origin.replace(/\/+$/, "")}/pulseira`;
}

/** "Falar com a Nolie no WhatsApp": Nolie's number with "Oi" typed. Absent without a number. */
export function agentChatLink(number: string | null | undefined): string | undefined {
  const digits = (number ?? "").replace(/\D/g, "");
  return digits ? `https://wa.me/${digits}?text=Oi` : undefined;
}

/** An app's own browser (Instagram, Facebook, WhatsApp, an Android WebView): not where the wristband can run. */
export function isEmbeddedBrowser(ua: string): boolean {
  return isInAppBrowser(ua) || /WhatsApp/i.test(ua);
}
