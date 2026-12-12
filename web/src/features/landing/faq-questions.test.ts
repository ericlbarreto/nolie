import { describe, expect, it } from "vitest";
import indexHtml from "../../../index.html?raw";
import { FAQ_QUESTIONS } from "./faq-questions";
import { HERO_SIZES, HERO_WIDTHS, responsive } from "./images";

type Node = { "@type": string; mainEntity?: { name: string; acceptedAnswer: { text: string } }[] };

function jsonLdGraph(): Node[] {
  const m = indexHtml.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  if (!m?.[1]) throw new Error("no JSON-LD in web/index.html");
  return (JSON.parse(m[1]) as { "@graph": Node[] })["@graph"];
}

describe("web/index.html", () => {
  it("has a FAQPage with the landing FAQ, word for word and in order", () => {
    const faq = jsonLdGraph().find((n) => n["@type"] === "FAQPage");
    expect(faq?.mainEntity?.map((e) => ({ q: e.name, a: e.acceptedAnswer.text }))).toEqual(FAQ_QUESTIONS);
  });

  it("preloads the same hero files and sizes the landing renders", () => {
    const hero = responsive("/images/landing/hero-falando", HERO_WIDTHS);
    expect(indexHtml).toContain(`l.href = "${hero.src}"`);
    expect(indexHtml).toContain(`"imagesrcset", "${hero.srcSet}"`);
    expect(indexHtml).toContain(`"imagesizes", "${HERO_SIZES}"`);
  });
});
