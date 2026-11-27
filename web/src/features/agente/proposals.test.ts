import { describe, expect, it, vi } from "vitest";
import { ApiCodeError } from "../../lib/api";
import { cancelProposal, confirmProposal, proposalOutcome, unescapeLabel } from "./proposals";

describe("proposalOutcome", () => {
  it("maps the server codes to Portuguese messages", () => {
    expect(proposalOutcome(new ApiCodeError(409, "x", "expired_or_taken"))).toBe("Essa proposta já foi respondida ou expirou.");
    expect(proposalOutcome(new ApiCodeError(409, "x", "failed"))).toBe("Não consegui fazer isso agora.");
    expect(proposalOutcome(new Error("boom"))).toBe("Não consegui fazer isso agora.");
    expect(proposalOutcome(new ApiCodeError(404, "x", "not_found"))).toBe("Não consegui fazer isso agora.");
  });
});

describe("confirmProposal / cancelProposal", () => {
  it("post to the confirm and cancel paths with the caregiver", async () => {
    const post = vi.fn().mockResolvedValue({ ok: true, label: "x", done: true });
    await confirmProposal("prop_1", post);
    await cancelProposal("prop_2", post);
    expect(post).toHaveBeenNthCalledWith(1, expect.stringMatching(/^\/api\/persons\/[^/]+\/agent\/proposals\/prop_1\/confirm$/), expect.objectContaining({ caregiver_id: expect.any(String) }));
    expect(post).toHaveBeenNthCalledWith(2, expect.stringMatching(/\/agent\/proposals\/prop_2\/cancel$/), expect.objectContaining({ caregiver_id: expect.any(String) }));
  });
});

describe("unescapeLabel", () => {
  it("shows the characters the API escaped, not the entities", () => {
    expect(unescapeLabel("criar a tarefa “Ligar &lt;urgente&gt; &amp; comprar”")).toBe("criar a tarefa “Ligar <urgente> & comprar”");
  });
  it("decodes &amp; last, so a literal entity is not decoded twice", () => {
    expect(unescapeLabel("&amp;lt;")).toBe("&lt;");
  });
  it("leaves plain text alone", () => {
    expect(unescapeLabel("ficar com a tarefa “Marcar exame”")).toBe("ficar com a tarefa “Marcar exame”");
  });
});
