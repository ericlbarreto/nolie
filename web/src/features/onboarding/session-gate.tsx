import { Navigate, Outlet, useLocation } from "react-router";
import { getBoot } from "../../lib/session";
import { gateTarget } from "./gate";

/**
 * The lock of evaluator mode, above every route (and so above the Agente provider and every screen): a page
 * that needs a session never mounts without one, so no request goes out with the demo ids. Mode "0": no-op.
 */
export function SessionGate() {
  const { pathname, search } = useLocation();
  const boot = getBoot();
  const to = gateTarget(boot.required, boot.session !== null, pathname + search, boot.expired);
  return to ? <Navigate to={to} replace /> : <Outlet />;
}
