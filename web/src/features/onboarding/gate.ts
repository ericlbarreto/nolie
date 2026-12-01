import type { Boot } from "../../lib/session";

/**
 * The lock of evaluator mode: which page a path really opens. Public pages and the wristband are always
 * open; everything else (the platform, and any unknown path) needs a valid session, and `/comecar` is skipped
 * once there is one. `null` means "stay". Signup not required → always `null` (today's app).
 */

const OPEN = ["/", "/entrada", "/landing", "/pronto", "/pulseira", "/privacidade", "/termos"];

function isOpen(pathname: string): boolean {
  return OPEN.includes(pathname) || pathname === "/entrar" || pathname.startsWith("/entrar/");
}

/** `path` is the pathname plus the query (`/config/cg_a?tab=apps`); `expired` adds `motivo=expirou`. */
export function gateTarget(required: boolean, sessionValid: boolean, path: string, expired = false): string | null {
  if (!required) return null;
  const pathname = path.split(/[?#]/, 1)[0] || "/";
  if (isOpen(pathname)) return null;
  if (pathname === "/comecar") return sessionValid ? "/painel" : null;
  if (sessionValid) return null;
  return `/comecar?${expired ? "motivo=expirou&" : ""}next=${encodeURIComponent(path)}`;
}

/**
 * Where "Entrar na plataforma" leads: the Painel when signup is off or this browser already has a session,
 * the signup otherwise.
 */
export function platformHref(required: boolean, hasSession: boolean): "/painel" | "/comecar" {
  return required && !hasSession ? "/comecar" : "/painel";
}

type BootLike = Pick<Boot, "required">;

/**
 * What `/pulseira` runs: the local demo (no API), the live wristband, or, in evaluator mode without the
 * evaluator's code, nothing at all (no socket, no request with the demo ids).
 */
export function pulseiraMode(apiUrl: string | undefined, boot: BootLike, accessCode: string | undefined): "demo" | "live" | "no-session" {
  if (!apiUrl) return "demo";
  if (boot.required && !accessCode) return "no-session";
  return "live";
}

/** Whether a screen may show its demo data when the server fails: never in evaluator mode (it would pass as the evaluator's). */
export function demoFallbackAllowed(boot: BootLike): boolean {
  return !boot.required;
}
