import { Navigate, Outlet, useLocation } from "react-router";
import { getBoot } from "../../lib/session";
import { gateTarget, platformHref } from "./gate";

/**
 * The lock of evaluator mode, above every route (and so above the Agente provider and every screen): a page
 * that needs a session never mounts without one, so no request goes out with the demo ids. Mode "0": no-op.
 */
/** Where "Entrar na plataforma" leads in this browser: the signup, or the Painel (session, or signup off). */
export function platformEntry(): "/painel" | "/comecar" {
  const boot = getBoot();
  return platformHref(boot.required, boot.session !== null);
}

export function SessionGate() {
  const { pathname, search } = useLocation();
  const boot = getBoot();
  const to = gateTarget(boot.required, boot.session !== null, pathname + search, boot.expired);
  return to ? <Navigate to={to} replace /> : <Outlet />;
}
