/**
 * `VITE_API_URL=same-origin` means "the page's own origin" (the phone opens one HTTPS tunnel and Vite proxies
 * `/api` and `/ws` to the API). Otherwise the value without a trailing slash, or `undefined` when unset.
 */
export function resolveApiUrl(raw: string | undefined, origin: string | undefined): string | undefined {
  if (raw === "same-origin") return origin;
  return raw?.replace(/\/$/, "") || undefined;
}

/**
 * The server the screens read from. With `VITE_API_URL` unset the app keeps using its built-in demo data
 * (fixtures), so the web app still works on its own. See `.env.example`. Apart from `api.ts` so the boot
 * (`main.tsx`) can read it before `api.ts` loads.
 */
export const API_URL = resolveApiUrl(import.meta.env.VITE_API_URL as string | undefined, globalThis.location?.origin);
