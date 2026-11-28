import { describe, expect, it } from "vitest";
import type { Recado, Task } from "./data";
import { recadoOwnerState } from "./recados";

const task = (owner: Task["owner"], done?: Task["done"]): Task => ({
  id: "t-1",
  category: "Remédio",
  requestedAt: "10h00",
  title: "Comprar losartana",
  short: "Losartana",
  quote: "“Acabou o remédio.”",
  owner,
  done,
});
const recado = (over: Partial<Recado> = {}): Recado => ({ id: "r-1", time: "10h00", quote: "Acabou o remédio.", action: "Criou uma tarefa.", category: "Remédio", ...over });

describe("recadoOwnerState", () => {
  it("is null for a recado without a task: the steps already say what happened", () => {
    expect(recadoOwnerState(recado({ status: "Registrado" }), [])).toBeNull();
  });

  it("is null when the task is not loaded", () => {
    expect(recadoOwnerState(recado({ taskId: "t-9" }), [task({ kind: "none" })])).toBeNull();
  });

  it("says nobody has it yet", () => {
    expect(recadoOwnerState(recado({ taskId: "t-1" }), [task({ kind: "none" })])).toEqual({ text: "Sem responsável", tone: "pending" });
  });

  it("names who looks after it", () => {
    const s = recadoOwnerState(recado({ taskId: "t-1" }), [task({ kind: "person", person: "maria", since: "agora" })]);
    expect(s?.text).toMatch(/cuida disso$/);
  });
});
