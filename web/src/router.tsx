import { createBrowserRouter, Navigate } from "react-router";
import { FamilyLayout } from "./components/layout";

/** Each screen loads on demand, so the wristband page on a phone stays light. */
const page = (load: () => Promise<{ default: React.ComponentType }>) => async () => ({ Component: (await load()).default });

export const router = createBrowserRouter([
  { path: "/", lazy: page(() => import("./routes/entrada")) },
  { path: "/pulseira", lazy: page(() => import("./routes/pulseira")) },
  {
    element: <FamilyLayout />,
    children: [
      { path: "/painel", lazy: page(() => import("./routes/painel")) },
      { path: "/alerta/:id", lazy: page(() => import("./routes/alerta")) },
      { path: "/agente", lazy: page(() => import("./routes/agente")) },
    ],
  },
  { path: "*", element: <Navigate to="/" replace /> },
]);
