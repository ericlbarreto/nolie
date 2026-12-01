import { describe, expect, it } from "vitest";
import { parseVideo } from "./source";

describe("parseVideo", () => {
  it("is null for empty or unusable input", () => {
    expect(parseVideo(undefined)).toBeNull();
    expect(parseVideo("  ")).toBeNull();
    expect(parseVideo("not a url")).toBeNull();
    expect(parseVideo("javascript:alert(1)")).toBeNull();
    expect(parseVideo("https://www.youtube.com/watch?v=short")).toBeNull();
  });
  it("turns YouTube links into a privacy-friendly embed", () => {
    const want = { kind: "embed", src: "https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ?rel=0" };
    expect(parseVideo("https://www.youtube.com/watch?v=aqz-KE-bpKQ&t=3s")).toEqual(want);
    expect(parseVideo("https://youtu.be/aqz-KE-bpKQ")).toEqual(want);
    expect(parseVideo("https://m.youtube.com/shorts/aqz-KE-bpKQ")).toEqual(want);
    expect(parseVideo("https://www.youtube.com/embed/aqz-KE-bpKQ")).toEqual(want);
  });
  it("turns Vimeo links into an embed", () => {
    expect(parseVideo("https://vimeo.com/123456789")).toEqual({ kind: "embed", src: "https://player.vimeo.com/video/123456789" });
  });
  it("takes any other http(s) URL as a direct file", () => {
    expect(parseVideo("https://cdn.example.com/a/demo.mp4")).toEqual({ kind: "file", src: "https://cdn.example.com/a/demo.mp4" });
  });
});
