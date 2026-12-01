import { Link } from "react-router";
import { parseVideo } from "../features/video/source";

/**
 * `/video`: a fixed address that plays whatever `VITE_VIDEO_URL` points at (YouTube, Vimeo or a direct file).
 * To change the video, change the variable on the host and redeploy; no code changes. Public (outside the evaluator lock).
 */
const URL_ENV = import.meta.env.VITE_VIDEO_URL as string | undefined;
const TITLE = ((import.meta.env.VITE_VIDEO_TITLE as string | undefined) ?? "").trim() || "Nolie";

export default function Video() {
  const video = parseVideo(URL_ENV);
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-[1100px] flex-col justify-center gap-4 px-4 py-8">
      <Link to="/" className="text-[14px] leading-5 text-primary underline">← Nolie</Link>
      <h1 className="text-[22px] leading-7 font-semibold text-ink">{TITLE}</h1>
      <div className="aspect-video w-full overflow-hidden rounded-[14px] bg-black">
        {video?.kind === "embed" && (
          <iframe title={TITLE} src={video.src} className="h-full w-full" allow="accelerometer; autoplay; encrypted-media; fullscreen; picture-in-picture" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" />
        )}
        {video?.kind === "file" && <video src={video.src} controls playsInline preload="metadata" className="h-full w-full" />}
        {!video && <p className="flex h-full items-center justify-center p-6 text-center text-[16px] leading-6 text-white">O vídeo ainda não foi configurado.</p>}
      </div>
    </main>
  );
}
