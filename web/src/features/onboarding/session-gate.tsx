import { Navigate, Outlet, useLocation } from "react-router";
import { getBoot } from "../../lib/session";
import { isGoogleConnected, useGoogleStatus } from "../google/status";
import { agendaTarget, gateTarget, platformHref } from "./gate";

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
  const hasSession = boot.session !== null;
  const to = gateTarget(boot.required, hasSession, pathname + search, boot.expired);
  // Evaluator mode: the Google Agenda is part of the signup, not optional (see AGENDA_STEP).
  const google = useGoogleStatus({ enabled: boot.required && hasSession });
  if (to) return <Navigate to={to} replace />;
  const agenda = agendaTarget(boot.required, hasSession, pathname, google.data ? isGoogleConnected(google.data) : undefined, google.isError);
  if (agenda === "wait") return null;
  return agenda ? <Navigate to={agenda} replace /> : <Outlet />;
}
