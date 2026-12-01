/**
 * What `/video` plays, from one URL (the `VITE_VIDEO_URL` build variable): a YouTube or Vimeo link becomes an
 * embed, anything else is taken as a direct video file. Empty or unusable → `null` (the page says so).
 */
export type VideoSource = { kind: "embed"; src: string } | { kind: "file"; src: string };

const YT_ID = /^[A-Za-z0-9_-]{11}$/;
const VIMEO_ID = /^\d+$/;

export function parseVideo(raw: string | undefined): VideoSource | null {
  const text = (raw ?? "").trim();
  if (!text) return null;
  let u: URL;
  try { u = new URL(text); } catch { return null; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const host = u.hostname.replace(/^www\.|^m\./, "");

  let yt: string | null = null;
  if (host === "youtu.be") yt = u.pathname.split("/")[1] ?? null;
  else if (host === "youtube.com" || host === "youtube-nocookie.com") {
    const parts = u.pathname.split("/").filter(Boolean);
    if (parts[0] === "watch") yt = u.searchParams.get("v");
    else if (["embed", "shorts", "live", "v"].includes(parts[0] ?? "")) yt = parts[1] ?? null;
  }
  if (yt !== null) return YT_ID.test(yt) ? { kind: "embed", src: `https://www.youtube-nocookie.com/embed/${yt}?rel=0` } : null;

  if (host === "vimeo.com" || host === "player.vimeo.com") {
    const id = u.pathname.split("/").filter(Boolean).find((p) => VIMEO_ID.test(p));
    return id ? { kind: "embed", src: `https://player.vimeo.com/video/${id}` } : null;
  }
  return { kind: "file", src: u.toString() };
}
