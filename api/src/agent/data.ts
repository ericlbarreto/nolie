import type { AppointmentRow, EventRow, MedRow, PeopleDirectory, Store, TodoRow } from "../voice/store.js";
import { weeklySummary } from "../voice/summary.js";

/**
 * Everything the agent may read, for ONE person. The tools see only this port, so they are tested without a database
 * and nothing outside it can reach an answer.
 */
export interface AgentData {
  personName(): Promise<string>;
  /** What the person said between two moments (UTC ISO strings). */
  events(fromIso: string, toIso: string): Promise<EventRow[]>;
  todos(): Promise<TodoRow[]>;
  /** The appointments from now on, nearest first. */
  appointments(): Promise<AppointmentRow[]>;
  /** The factual weekly summary text; `endYmd` is the last day of the week. */
  week(endYmd?: string): Promise<string>;
  medications(): Promise<MedRow[]>;
  caregiverNames(): Promise<Map<string, string>>;
}

export function storeAgentData(o: { store: Store; directory: PeopleDirectory; personId: string; now: () => Date }): AgentData {
  const { store, directory, personId } = o;
  return {
    personName: async () => (await directory.person(personId))?.name ?? "a pessoa",
    events: (fromIso, toIso) => store.eventsBetween(personId, fromIso, toIso),
    todos: () => store.todosOf(personId, 200),
    appointments: () => store.appointmentsFrom(personId, o.now().toISOString()),
    week: async (endYmd) => (await weeklySummary(store, personId, endYmd, o.now())).text,
    medications: () => store.medsOf(personId),
    caregiverNames: async () => new Map((await directory.caregivers(personId)).map((c) => [c.id, c.name])),
  };
}
