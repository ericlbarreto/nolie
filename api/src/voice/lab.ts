import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { FastifyInstance } from "fastify";
import { LAB_PREFIX, VOICE_PREFIX } from "./paths.js";

/** The lab pages live in `api/voice/lab` (static HTML, outside the TypeScript build). */
const LAB_DIR = join(fileURLToPath(new URL(".", import.meta.url)), "..", "..", "voice", "lab");

/**
 * The pages were written against the stand-alone service. Serving them with these rewrites points them at the
 * routes of this API without keeping two copies of the HTML.
 */
export function rewriteLabHtml(html: string, personId: string, webUrl = "http://localhost:5173"): string {
  return html
    .replaceAll("__WEB_URL__", webUrl.replace(/\/$/, ""))
    .replaceAll("elder_jose", personId)
    .replaceAll("/v1/", `${VOICE_PREFIX}/v1/`)
    .replaceAll("fetch('/health')", `fetch('${VOICE_PREFIX}/health')`)
    .replaceAll("/ui/nolie.css", `${LAB_PREFIX}/ui/nolie.css`)
    .replace(/(["'])\/(watch|painel|demo|real|transcripts|conectar-google)\b/g, `$1${LAB_PREFIX}/$2`);
}

/**
 * Development lab: a simulated wristband (press A, speak, see each phrase go through hearing, analysis, the
 * correction window and the actions) next to a caregiver panel (`/voice-lab/demo`) or next to the REAL web app
 * (`/voice-lab/real`, which shows the messages and tasks appearing on the Agente screen).
 * Only registered when the development tools are on. No authentication: it is a developer tool.
 */
export function registerLab(host: FastifyInstance, o: { personId: string; /** Where the real web app runs (it is shown next to the simulated wristband). */ webUrl?: string }): void {
  host.register(async (app) => {
    const page = (file: string, type = "text/html; charset=utf-8") => async (_req: unknown, reply: { code: (n: number) => { send: (b: string) => unknown }; type: (t: string) => { send: (b: string) => unknown } }) => {
      try {
        const raw = readFileSync(join(LAB_DIR, file), "utf8");
        return reply.type(type).send(file.endsWith(".css") ? raw : rewriteLabHtml(raw, o.personId, o.webUrl));
      } catch {
        return reply.code(404).send("not found");
      }
    };
    app.get("/", page("index.html"));
    app.get("/watch", page("watch.html"));
    app.get("/demo", page("demo.html"));
    app.get("/real", page("real.html"));
    app.get("/transcripts", page("transcripts.html"));
    app.get("/painel", page("painel.html"));
    app.get("/conectar-google", page("conectar-google.html"));
    app.get<{ Params: { file: string } }>("/ui/:file", async (req, reply) => page(basename(req.params.file), "text/css; charset=utf-8")(req, reply as never));
  }, { prefix: LAB_PREFIX });
}
