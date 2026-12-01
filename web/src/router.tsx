import { createBrowserRouter, Navigate } from "react-router";
import { FamilyLayout } from "./components/layout";
import { SessionGate } from "./features/onboarding/session-gate";

/** Each screen loads on demand, so the wristband page on a phone stays light. */
const page = (load: () => Promise<{ default: React.ComponentType }>) => async () => ({ Component: (await load()).default });

/** Same, for a module that exports several screens by name (the Agente lists and detail pages). */
const named = <K extends string>(load: () => Promise<Record<K, React.ComponentType>>, key: K) => async () => ({ Component: (await load())[key] });
const agentePages = () => import("./features/agente/pages");

export const router = createBrowserRouter([
  {
    // The evaluator-mode lock wraps every page (no-op in mode "0").
    element: <SessionGate />,
    children: [
      // The evaluator signup, its ready screen, and reopening a session by the evaluator's own link.
      { path: "/comecar", lazy: page(() => import("./routes/comecar")) },
      // The signup's last step: connect the Google Agenda (required in evaluator mode).
      { path: "/comecar/agenda", lazy: page(() => import("./routes/comecar-agenda")) },
      { path: "/pronto", lazy: page(() => import("./routes/pronto")) },
      { path: "/entrar/:code?", lazy: page(() => import("./routes/entrar")) },
      { path: "/", lazy: page(() => import("./routes/landing")) },
      // Dev only: the six event-scene layouts with example data.
      ...(import.meta.env.DEV ? [{ path: "/dev/cenas", lazy: page(() => import("./features/agente/event-scene/gallery")) }] : []),
      /** The previous entrance (intro video), kept for the demo. */
      { path: "/entrada", lazy: page(() => import("./routes/entrada")) },
      { path: "/landing", element: <Navigate to="/" replace /> },
      { path: "/pulseira", lazy: page(() => import("./routes/pulseira")) },
      { path: "/video", lazy: page(() => import("./routes/video")) },
      {
        element: <FamilyLayout />,
        children: [
          { path: "/painel", lazy: page(() => import("./routes/painel")) },
          { path: "/painel/quem-cuida", lazy: page(() => import("./routes/quem-cuida")) },
          { path: "/insights", lazy: page(() => import("./routes/insights")) },
          { path: "/alerta/:id", lazy: page(() => import("./routes/alerta")) },
          // The Agente home became the Painel (the diary); its lists and detail pages stay (WhatsApp links point to them).
          { path: "/agente", element: <Navigate to="/painel" replace /> },
          { path: "/agente/tarefas", lazy: named(agentePages, "TasksPage") },
          { path: "/agente/tarefas/:taskId", lazy: named(agentePages, "TaskDetailPage") },
          { path: "/agente/recados", lazy: named(agentePages, "RecadosPage") },
          { path: "/agente/recados/:recadoId", lazy: named(agentePages, "RecadoDetailPage") },
          { path: "/config", lazy: page(() => import("./routes/config")) },
          { path: "/config/:userId", lazy: page(() => import("./routes/config")) },
        ],
      },
      { path: "*", element: <Navigate to="/" replace /> },
    ],
  },
]);
