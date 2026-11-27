import { describe, expect, it } from "vitest";
import { errorMessage } from "./notice";

describe("errorMessage", () => {
  it("says another person already did the task", () => {
    expect(errorMessage(409, "task_already_done")).toBe("Outra pessoa já marcou essa tarefa como feita.");
  });
  it("says when the server is unreachable", () => {
    expect(errorMessage(0, undefined)).toBe("Sem conexão com o servidor. Nada foi salvo.");
  });
  it("falls back for anything else", () => {
    expect(errorMessage(500, undefined)).toBe("Não deu para salvar. A tela voltou ao que está no servidor.");
    expect(errorMessage(409, "other")).toBe("Não deu para salvar. A tela voltou ao que está no servidor.");
  });
});
