import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MotionConfig } from "motion/react";
import { API_URL } from "./lib/api-url";
import { loadBoot, setBoot, watchSession } from "./lib/session";
import "./index.css";

const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, refetchOnWindowFocus: true } } });

/**
 * The session is settled before any screen module loads: `lib/api.ts` reads it once at load (the ids, the
 * bearer), so in evaluator mode no request ever goes out with the demo ids. Hence the router is imported only
 * after the boot, and a "Carregando…" shows until then. Without `VITE_API_URL` the boot asks nothing.
 */
async function start() {
  watchSession();
  const root = createRoot(document.getElementById("root")!);
  // The boot may wait for the API (up to 8 s): never a blank page meanwhile.
  root.render(
    <p role="status" className="flex min-h-dvh items-center justify-center bg-white text-[15px] leading-5 text-ink-muted">
      Carregando…
    </p>,
  );
  setBoot(await loadBoot(API_URL, (...a) => fetch(...a)));
  const { router } = await import("./router");
  root.render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <MotionConfig reducedMotion="user">
          <RouterProvider router={router} />
        </MotionConfig>
      </QueryClientProvider>
    </StrictMode>,
  );
}

void start();
