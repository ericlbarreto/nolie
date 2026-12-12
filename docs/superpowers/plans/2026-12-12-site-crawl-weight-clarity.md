# Plan: landing page crawlability, weight and clarity (Hack Brasil final, 2026-12-12)

> Status: **[Proposal]**, written before implementation, to be reviewed by three independent agents.
> Owner: Robério (`web/`). Nothing in this plan is implemented yet.
> **Hard rule: no agent commits, pushes or opens a PR.** Agents only edit files; a team member reviews and commits.

## 0. Revision 2: after three independent reviews (2026-12-12)

Three read-only reviewers checked v1 against the code and the live site, without seeing each other. All three: **go with changes**. This section **overrides** the sections below where they disagree.

| # | Change | Raised by | Why |
|---|---|---|---|
| R1 | **BLOCKER fixed:** in `main.tsx`, after `await import("./router")`, wait for `router.state.initialized` (one `router.subscribe` promise) **before** `root.render(<RouterProvider>)`. Keep "Carregando…" for every path except `/`. | 3 of 3 | The `/` route is lazy and there is no `HydrateFallback`, so the first commit is `null` and wipes the static block: text → **blank** → landing. A JS crawler can snapshot the blank. Waiting is safe because it runs after the boot. "A done" adds: no blank frame (screenshots every 100 ms or a performance trace on `/`). |
| R2 | **B4 dropped** (no parallel import of the landing or the router). | 3 of 3 | `routes/landing.tsx` → `session-gate` → `google/status` → `lib/api.ts:10` reads `getBoot().session` at load. Evaluator mode is **on** live (`required: true`); an early import would freeze the demo ids. |
| R3 | **B3 changed: keep Onest 800.** | 2 of 3 (verified) | `font-black` (900) is used in `conversation-modal.tsx:174,536`, `tasks.tsx:190`, `recados.tsx:102` and renders with the 800 face today. Fonts are untouched. |
| R4 | **Static copy mirrors the live landing exactly.** CTA = "Entrar na plataforma" → `/comecar` (the evaluator-mode label; the gate forwards a signed-in visitor). No "Ver vídeo" link (not on the landing). No "não é dispositivo médico" line (not on the landing). Footer = "Dados sintéticos. Imagens geradas por IA. Não substitui o 192." (`landing.tsx:119`). No demo chip ("Seu José disse…"). `/comecar` is **not** disallowed in `robots.txt`. | 3 of 3 | The plan's own "no new claims" rule; a dead or different CTA. |
| R5 | **Sitemap = `/`, `/privacidade`, `/termos` only.** Canonical and `og:url` / `og:image` are absolute URLs. | 3 of 3 | The shared `index.html` puts canonical `/` on every SPA route; listing `/pulseira` or `/video` would contradict it. |
| R6 | **Title ≤ 60 chars:** `Nolie · pulseira que detecta quedas e chama a família` (53). | 2 of 3 | v1 title was 63. |
| R7 | **Static hero looks like the React hero** (same headline and sentence, Onest, similar size and colours), so the swap reads as the animation starting, not a page change. | 1 of 3 | The jury on `/` sees the static block for the boot time (0.6 to **2.15 s cold**) plus the chunks. |
| R8 | **Preload the hero image only on `/`:** the `<head>` path-guard script inserts `<link rel="preload" as="image" href="/images/landing/hero-falando.jpg" fetchpriority="high">` when the path is `/`. | 2 of 3 | Today the hero image is requested only after boot → router → landing chunk; likely the biggest mobile LCP gain. |
| R9 | **B1: hero stays ~1400 px; only its JPEG quality drops.** Use-case and bracelet frames resize per B0 measurement. | 1 of 3 | Desktop hero is ~840×760 CSS px with a 1.12 zoom: needs ~1700 px at 2×. |
| R10 | **C1 adds whitespace between inline spans** in `hero.tsx`: the h1 words (`words.map`, line ~92) and the three "✓" items (line ~150), with `{" "}` or a `<ul>`. | 1 of 3 (verified) | A JS-rendering reader returned "✓ Avisos no WhatsApp✓ Consultas…"; the headline may read "Ninguémficasozinho". Firecrawl → Gemini would get glued words. |
| R11 | **B0 records the real chain** on `/`: index → boot (0.6 to 2.15 s) → router (18 KB) → landing (24 KB) + motion (51 KB) + qr-modal → hero (opacity 0, clip-path, 1.1 s). Do not expect B1 alone to fix mobile LCP. | 1 of 3 | v1 baseline missed ~95 KB of lazy JS and the animation. |
| R12 | **Optional, needs approval (shared `vercel.json`):** `headers` for `/assets/(.*)` → `public, max-age=31536000, immutable`; `/images/(.*)` → `public, max-age=86400`. | 3 of 3 | Live today: `max-age=0, must-revalidate` on hashed JS and images (Lighthouse "efficient cache policy"). |
| R13 | `llms.txt` links the repository only if it is confirmed public. | 2 of 3 | A dead link hurts. |

**Verified by the reviewers (no change needed):** Vercel serves real files before rewrites (`/favicon.svg` → `image/svg+xml`), so A3 needs no `vercel.json` change; `/` is in the gate's `OPEN` list; option 1 (inline block + path guard) is fine once R1 is in.

**Insight shared by all three:** Firecrawl renders JavaScript, so Gemini most likely judges the **React** landing. The static block mainly serves non-JS bots (GPTBot, ClaudeBot). **The clarity levers that count are in `hero.tsx` (C1 + R10).**

**Updated split (section 7):** A owns `web/index.html` (including the R8 preload and the path guard), `web/src/main.tsx` (R1), the new `web/public/` files. B owns `web/public/images/landing/*.jpg` and B0 numbers. C owns `web/src/features/landing/hero.tsx` (C1 + R10). `vercel.json` (R12) only after approval, by A.

## 1. Why

At the in-person final the site `https://nolieai.vercel.app` is evaluated by two automated readers (slide "O que o site precisa mostrar", 2 of 11):

| Reader | What it checks |
|---|---|
| **Firecrawl** (content and performance) | Page shows what the product does; main content reachable by AI crawlers; clear titles (SEO); the offer in direct text (GEO); server response time; page size (images, heavy files); loading and use on a phone |
| **Gemini** (communication) | Clarity (what the solution does); simple language; value proposition (who it is for, what benefit); social proof (**out of scope for this plan**, decided by Robério) |

Assumption to keep in mind: Gemini most likely reads the page as Firecrawl extracts it (markdown/text), not as a person sees it. So **what a non-JavaScript reader gets is also what the clarity judge gets**. *[Unverified: the organisers did not say how the two tools are chained.]*

Scope of this plan: **Front A (crawlability, SEO, GEO)**, **Front B (weight and performance)**, **Front C (clarity only)**. Social proof is explicitly out.

## 2. Baseline (measured 2026-12-12, from the venue network)

| Item | Value | How measured |
|---|---|---|
| HTML of `/` without JavaScript | `<div id="root"></div>` only. Title `Nolie`. No meta description, no Open Graph, no structured data | `curl https://nolieai.vercel.app/` |
| `robots.txt`, `sitemap.xml`, `llms.txt` | Do not exist. Each returns **200 `text/html`** (the SPA `index.html`, through the catch-all rewrite in `vercel.json`) | `curl -w '%{http_code} %{content_type}'` |
| HTML time to first byte | 0.10 to 0.19 s, 1.3 KB | `curl -w` (3 runs) |
| JS / CSS on first load | `index` 72 KB, `jsx-runtime` 32 KB, `query` 5.6 KB, runtime 0.6 KB, CSS 14 KB (as downloaded, compressed) | `curl` on each `/assets/*` |
| Boot call before anything renders | `GET <api>/api/onboarding/config` = **0.60 to 0.75 s** (Railway), timeout up to 8 s (`BOOT_TIMEOUT_MS`) | `curl -w` (3 runs) |
| Landing images (`web/public/images/landing/`) | 11 JPEGs, **1400×1400** (one 1400×1045), **140 to 455 KB each, ~3.3 MB** | `ls -la`, `sips -g pixelWidth` |
| Entrada images (`web/public/images/entrada/`) | 5 JPEGs, 1924×1076 / 846×1076 / 780×600, 94 to 178 KB | same |
| Preload in `index.html` | `intro-desktop.jpg` / `intro-mobile.jpg` (only used by `/entrada`) are preloaded on **every** route, including `/` | `web/index.html` |
| Fonts | Google Fonts: Onest 400/500/600/700/**800** + Newsreader italic 400. Weight 800 (`font-extrabold`) is **not used** anywhere in `web/src` | `grep font-*` |
| Mobile Lighthouse | **Not measured yet** | step B0 |

### How the page boots today (`web/src/main.tsx`)

1. `index.html` loads `main.tsx`.
2. `createRoot(#root).render("Carregando…")`.
3. `await loadBoot(API_URL)` → `GET /api/onboarding/config` (and, with a saved session, `POST /api/onboarding/session`).
4. Only then `await import("./router")` (on purpose: `lib/api.ts` reads the session once at module load, so it must not load before the boot, see the comment in `main.tsx`).
5. The router lazy-loads `routes/landing.tsx`, which **uses `getBoot()`** and `platformEntry` (so the landing does depend on the boot result).

So a visitor sees "Carregando…" for at least one API round trip plus two chunk downloads before any product text. A JavaScript crawler that snapshots early may capture "Carregando…".

## 3. Constraints

- **No commits, pushes or PRs by any agent.** The live site only changes after a team member commits and pushes (Vercel builds from the repo).
- **Open, outside this plan:** the regulamento freezes the repository "until the start of the final". Confirm with the organisers that commits are allowed during the programming challenge before pushing.
- Only `web/` and, if unavoidable, `vercel.json` (shared, one line). No change to `api/`, `firmware/`, `shared/`.
- No behaviour change for the app routes (`/painel`, `/alerta/:id`, `/pulseira`, `/entrar`, `/comecar`, …), the evaluator session logic, or the WhatsApp links into `/alerta/<id>` and `/agente/...`.
- No new claims about the product. Static text must say only what the landing already says (scope rule and "do not invent facts" in `AGENTS.md`). The footer rule "Dados sintéticos. Não substitui o 192." stays.
- Product text in pt-BR; this document in English.

## 4. Front A: crawlability, SEO, GEO

### A1. Head metadata (`web/index.html`)

- `<title>`: `Nolie · pulseira que detecta quedas de idosos e chama a família` (≤ 60 chars, pt-BR).
- `<meta name="description">`: ≤ 160 chars, from the hero sentence: "Uma pulseira que percebe a queda, pergunta se está tudo bem e chama a família até alguém responder."
- `<link rel="canonical" href="https://nolieai.vercel.app/">`.
- Open Graph: `og:type=website`, `og:locale=pt_BR`, `og:site_name=Nolie`, `og:title`, `og:description`, `og:url`, `og:image` (new file `web/public/og.jpg`, 1200×630, cut from `hero-falando.jpg`, < 150 KB), `og:image:alt`.
- `twitter:card=summary_large_image` (+ title, description, image).
- JSON-LD (one `<script type="application/ld+json">`): `Organization` (name, url, logo) and `WebSite`. **Not `Product`**: a Product without `offers`/`review` raises validator errors and we have no price. Optional `FAQPage` only if its text is byte-identical to the visible FAQ.
- Because `index.html` is served for every route, these tags describe the landing on all routes. Acceptable for the evaluation; app routes are disallowed in `robots.txt` (A3).

### A2. Static product text for non-JavaScript readers

**Recommended: option 1 (inline content + path guard).**

- Put a semantic block inside `<div id="root">` in `web/index.html`: `<main>` with one `<h1>`, short `<h2>` sections and plain `<p>`/`<ul>`:
  1. What it is (hero headline + hero sentence).
  2. Who it is for (same line as C1).
  3. How it works, 4 steps, from `bracelet-scroll.tsx` (watches movement → free fall + impact + stillness → asks "Tudo bem?" on screen, "tô bem" or the button cancels → WhatsApp, call, then guidance to call 192, one at a time until someone confirms).
  4. What the agent does day to day (from `use-cases.tsx`: remedy, symptom, appointment, routine).
  5. Limits, from the FAQ (Wi-Fi at home only; battery charged daily; not a medical device; does not replace 192).
  6. Privacy in one line + links to `/privacidade` and `/termos`.
  7. Links: "Testar no celular" (same target as the landing CTA), "Ver vídeo" (`/video`).
  8. Footer "Dados sintéticos. Não substitui o 192."
- No hidden text tricks (`display:none` for everyone is cloaking-like). The block is visible until React mounts.
- **Path guard against flashing landing text on app routes:** a tiny inline script in `<head>` adds a class when `location.pathname !== "/"`, and inline CSS hides the static block under that class. Deep links (`/alerta/<id>` from WhatsApp) then show a blank page until JS, exactly like today.
- **Do not let React wipe it early:** in `web/src/main.tsx`, render the "Carregando…" placeholder **only when the path is not `/`**. On `/` the static block stays visible until the real landing renders (createRoot replaces the children on the first real render). This also removes the "Carregando…" flash for the jury on `/`.
- Style the block with inline `<style>` (Onest, ink colour, max width ~720 px), so it reads as a simple page even if the CSS bundle fails.

**Option 2 (alternative): two HTML outputs.** A post-build script writes `dist/index.html` (with the block) and `dist/app.html` (without); `vercel.json` rewrites every non-`/` route to `/app.html`. Cleaner (no path guard), but changes the shared `vercel.json`, the build and the Vite entry handling. Use only if a reviewer finds a real flaw in option 1.

**Option 3 (rejected for now): prerender the React landing (SSR/SSG).** The landing uses `motion` with `initial={{ opacity: 0 }}`, `getBoot()` and browser APIs; prerendering would need guards across many components. Too much risk for the day.

### A3. Crawler files (`web/public/`)

Vercel serves files from the output folder before applying rewrites *[Verify after deploy]*, so adding these files is enough; no `vercel.json` change.

- `robots.txt` (`text/plain`):
  - `User-agent: *` / `Allow: /`.
  - `Disallow:` the app routes that hold personal or session state: `/painel`, `/insights`, `/alerta/`, `/agente/`, `/config`, `/entrar`, `/comecar`, `/pronto`. Keep `/`, `/privacidade`, `/termos`, `/pulseira` (the jury's test page) allowed. Update (PR #38): `/entrada` (old intro, ~4.4 MB of video) and `/video` (a bare player, no text) are disallowed too; neither is linked from the landing or the sitemap.
  - No special block for AI bots (they fall under `*` and are allowed). Explicit `User-agent: GPTBot`, `ClaudeBot`, `PerplexityBot`, `Google-Extended` with `Allow: /` is optional.
  - `Sitemap: https://nolieai.vercel.app/sitemap.xml`.
- `sitemap.xml`: `/`, `/privacidade`, `/termos` (and `/pulseira`, `/video` if allowed above), each with `lastmod` 2026-12-12.
- `llms.txt` (markdown, llmstxt.org shape): `# Nolie`, a one-paragraph `>` summary, sections "Como funciona", "Para quem é", "Limites", "Links" (landing, privacy, terms, video, public repo). Same facts as A2, no new claims.

### A4. Optional, low priority

- `<noscript>` line on app routes: "Ative o JavaScript para usar o painel."
- `web/public/manifest.webmanifest`: not needed for the criteria.

### A done when

- `curl -s https://<preview>/ | sed 's/<[^>]*>//g'` shows the headline, the hero sentence, "para quem é", the 4 steps and the limits.
- `curl -sI` on `robots.txt`, `sitemap.xml`, `llms.txt` → 200 with `text/plain` / `application/xml` / `text/plain` (not `text/html`).
- `/alerta/x` and `/painel` in a real browser: no landing text flash; app behaves as before.
- `/` in a real browser: static text, then the animated landing, no "Carregando…" in between, no layout jump worse than today (CLS measured in B0/B4).
- A JSON-LD validator (or `JSON.parse` of the block) passes.

## 5. Front B: weight and performance

### B0. Measure first

- Mobile Lighthouse (PageSpeed Insights web UI, or `npx lighthouse` if the team allows the download) on `/`, mobile profile. Record LCP, FCP, TBT, CLS, total bytes, and the LCP element. Save the numbers in this file.
- In a browser at 390 px and 1440 px width, read the **rendered** size of every landing image (`getBoundingClientRect` × `devicePixelRatio`) to pick the resize target.

### B1. Recompress landing images (same names, same format)

- Files: `web/public/images/landing/*.jpg` only. **Same file names and JPEG format, so no code changes.**
- Back up the originals first to the session scratchpad (outside the repo) for rollback.
- Resize to the largest rendered size × 2 (from B0); expected ~1000 to 1200 px for the square ones. Re-encode with `cjpeg` (libjpeg-turbo 3.1.4, installed) or `sips -s formatOptions <q>` at quality ~72 to 78, progressive, metadata stripped.
- Target: each file < 150 KB, folder < 1.3 MB (from ~3.3 MB). Visual check side by side at 2× on the hero and one use case: no visible banding on skin and the purple background.
- `entrada/*.jpg`: same treatment only if `/entrada` is in the evaluation path; otherwise leave.
- WebP/AVIF with `<picture>`: **not now** (no `cwebp`/`avifenc` installed; would change components). Note as later.
- The two videos in `web/public/video/` (2.9 MB + 1.6 MB) only load on `/entrada`; leave.

### B2. Remove the wrong preload (`web/index.html`)

- Delete the two `<link rel="preload" as="image" href="/images/entrada/intro-*.jpg">` lines. They cost ~94 to 178 KB of bandwidth on `/` for an image `/` never shows, competing with the real LCP image.
- Check that `/entrada` still looks right (its image now starts after JS; measure).
- Optionally add `<link rel="preload" as="image" href="/images/landing/hero-falando.jpg" fetchpriority="high">` **only on `/`**. Since `index.html` is shared, this needs the path guard (A2) or is skipped. Decide after B0 shows what the LCP element is.

### B3. Fonts (`web/index.html`)

- Drop weight 800 from the Onest request (unused). Keep 400, 500, 600, 700 and Newsreader italic 400.
- Keep `display=swap`. Do not self-host today.

### B4. Boot waterfall (investigate, then decide)

- Today `/` waits for the API (0.6 to 0.75 s here, up to 8 s timeout) before importing the router. With A2 the visitor and the crawler already get text immediately, so this becomes less urgent.
- Cheap, safe improvement to evaluate: start downloading the landing chunk in parallel with the boot **without executing anything that reads the session** (for example `<link rel="modulepreload">` is not possible for a hashed lazy chunk from `index.html`; a `import()` of the landing route module would execute `lib/session`/`getBoot` imports early, so check whether any imported module reads the session at load). **If not provably safe, skip it.** Do not touch the evaluator/session logic today.

### B done when

- Mobile Lighthouse on `/` after the change: total bytes and LCP lower than B0 baseline; CLS not worse.
- `ls -la web/public/images/landing` shows the targets met.
- `pnpm --filter @nolie/web build` passes and `pnpm --filter @nolie/web test` passes.

## 6. Front C: clarity (no social proof)

### C1. "Who it is for" on the landing

- One short line near the hero, in the same voice: proposal "Para famílias com um idoso que passa o dia sozinho em casa." **Robério approves the exact words before it is written.**
- File: `web/src/features/landing/hero.tsx` (or the eyebrow above the `<h1>`). Same line goes into the static block (A2) and `llms.txt` (A3).

### C2. Headline must not depend on animation

- The `<h1>` words animate from `opacity: 0`. With `MotionConfig`/`useReducedMotion` they still end visible; just confirm a screenshot taken at ~1 s after load shows the full headline. No change if it does.

### C3. One `<h1>`, ordered `<h2>`

- Verified today: one `<h1>` in `hero.tsx`, `<h2>` in each section. Keep. The static block (A2) follows the same outline.

### C done when

- A reader of the plain text (`curl` + strip tags) can answer in one sentence each: what it is, who it is for, what benefit, how it works, what it does not do.

## 7. Parallel work split (after approval)

Each implementer owns a disjoint set of files:

| Implementer | Files it may edit |
|---|---|
| **A** | `web/index.html` (all of it, including B2 and B3 lines), `web/src/main.tsx`, new `web/public/robots.txt`, `sitemap.xml`, `llms.txt`, `og.jpg` |
| **B** | `web/public/images/landing/*.jpg` (and `entrada/*.jpg` if decided) only, plus the measurements in this file |
| **C** | `web/src/features/landing/hero.tsx` only, after the wording is approved |

C's line must also appear in A's static block and `llms.txt`: A uses a placeholder sentence and the orchestrator syncs the final wording at the end.

All three work in the same checkout (`/Users/roberiof/Dev/nolie/.claude/worktrees/admiring-tu-2c2a95`), touch only their files, **commit nothing** and switch no branch.

## 8. Verification (orchestrator, after all three)

1. `pnpm --filter @nolie/web build` and `pnpm --filter @nolie/web test`.
2. `pnpm --filter @nolie/web preview`, then:
   - `curl` the HTML of `/` (static text present) and the three crawler files (content types). Note: `vite preview` does not apply `vercel.json`; content types and rewrites must be re-checked on a Vercel preview deploy.
   - Browser pane: `/` at 390 px and 1440 px (no "Carregando…", no flash, images sharp); `/alerta/x`, `/painel`, `/pulseira`, `/entrada` (no landing text flash, behaviour unchanged).
   - Lighthouse mobile again; compare with B0.
3. Diff review: only the files in section 7 changed.
4. Hand-off to the team: list of changed files, what was verified, what was not (live Vercel behaviour), and the reminder to confirm the freeze rule before pushing.

## 9. Risks and edge cases already seen

- **React replacing the static block with "Carregando…"** → handled in A2 (`main.tsx` path check).
- **Landing text flashing on deep links** (`/alerta/<id>` opened from WhatsApp) → path guard in A2.
- **Search engines treating hidden text as cloaking** → the block is visible on `/`, hidden only on other routes, and matches the visible landing.
- **Static text drifting from the React landing** → same sentences, copied; add a comment in `index.html` pointing to the source components.
- **Crawler files served as HTML** if Vercel's precedence differs → verify on a preview deploy; fallback: add explicit rewrites for the three files before the catch-all in `vercel.json`.
- **Over-compressed photos** looking cheap on the projector → visual check at 2×; quality floor ~72.
- **`/entrada` getting slower** after removing the preload → measure; restore the preload with a path guard if needed.
- **Repository freeze** → confirm with the organisers before any push.

## 10. Rollback

- Images: copy the originals back from the scratchpad backup.
- Code: `git checkout -- web/index.html web/src/main.tsx web/src/features/landing/hero.tsx` and delete the new files in `web/public/`. Nothing is committed, so nothing to revert in history.

## 11. Time estimate

A: ~40 min. B: ~30 min (B0 measuring ~10 min). C: ~10 min after the wording is approved. Verification: ~20 min. Total with parallel work: **~1 h to 1 h 15 min**.

## 12. Questions for the reviewers

1. Option 1 vs option 2 in A2: is there a failure mode of the inline block + path guard we have not seen?
2. Is anything in A1/A3 likely to hurt the Firecrawl or Gemini reading instead of helping?
3. Any app route or flow (evaluator mode, WhatsApp deep links, `/pulseira` on iPhone) that these changes could break?
4. Is B4 worth doing today, or is A2 enough?
5. What did this plan miss in the slide's criteria?
