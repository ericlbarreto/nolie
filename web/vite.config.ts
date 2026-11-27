import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// One origin for the phone: the browser talks only to Vite, which forwards `/api` and `/ws` to the API.
// Use with `VITE_API_URL=same-origin` and a tunnel to :5173 (docs/28-test-on-a-phone.md).
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const target = env.API_PROXY_TARGET || "http://localhost:4000"; // worktrees run the API on 4001-4003
  const proxy = { "/api": target, "/ws": { target, ws: true } };
  const allowedHosts = [".trycloudflare.com"];
  return {
    plugins: [react(), tailwindcss()],
    server: { port: 5173, host: true, proxy, allowedHosts },
    preview: { proxy, allowedHosts },
  };
});
