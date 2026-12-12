import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MotionConfig } from "motion/react";
import { API_URL } from "./lib/api-url";
import { loadBoot, setBoot, watchSession } from "./lib/session";
import { applyPageMeta } from "./lib/page-meta";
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
  // The boot may wait for the API (up to 8 s): never a blank page meanwhile. On "/" the static landing text in
  // index.html (#seo-static) stays on screen instead, so no "Carregando…" there.
  if (location.pathname !== "/") {
    root.render(
      <p role="status" className="flex min-h-dvh items-center justify-center bg-white text-[15px] leading-5 text-ink-muted">
        Carregando…
      </p>,
    );
  }
  setBoot(await loadBoot(API_URL, (...a) => fetch(...a)));
  const { router } = await import("./router");
  // Each screen gets its own tab title and description (index.html only has the landing's).
  applyPageMeta(router.state.location.pathname);
  router.subscribe((state) => applyPageMeta(state.location.pathname));
  // The routes are lazy and have no HydrateFallback: rendering before the first match is loaded would commit
  // nothing and blank the static text (or the "Carregando…"). Wait until the router has loaded the route.
  if (!router.state.initialized) {
    await new Promise<void>((resolve) => {
      const unsubscribe = router.subscribe((state) => {
        if (state.initialized) {
          unsubscribe();
          resolve();
        }
      });
    });
  }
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
