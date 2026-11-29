/**
 * The lock of evaluator mode: which page a path really opens. Public pages and the wristband are always
 * open; everything else (the platform, and any unknown path) needs a valid session, and `/comecar` is skipped
 * once there is one. `null` means "stay". Signup not required → always `null` (today's app).
 */

const OPEN = ["/", "/entrada", "/landing", "/pronto", "/pulseira"];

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
