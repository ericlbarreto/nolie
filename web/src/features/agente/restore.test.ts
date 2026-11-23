import { describe, expect, it } from "vitest";
import { restoreAction, type LiveData } from "./live";
import { agenteReducer, initialAgenteState } from "./state";

describe("restoreAction", () => {
  it("does nothing until the server has answered", () => {
    expect(restoreAction(undefined)).toBeNull();
  });
  it("puts a task back on the last server state after a failed optimistic take", () => {
    const task = initialAgenteState.tasks.find((t) => t.owner.kind === "none")!;
    const server: LiveData = { recados: [], tasks: initialAgenteState.tasks, weekDays: [], weekGroups: [] };
    const taken = agenteReducer({ ...initialAgenteState, tasks: server.tasks }, { type: "take", taskId: task.id });
    expect(taken.tasks.find((t) => t.id === task.id)!.owner.kind).toBe("person");
    const back = agenteReducer(taken, restoreAction(server)!);
    expect(back.tasks.find((t) => t.id === task.id)!.owner.kind).toBe("none");
  });
});
