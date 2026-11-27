import type { Block } from "./blocks.js";
import type { Tool, ToolEnv, ToolSpec } from "./tools.js";

/** The content blocks of the Anthropic Messages API that the loop uses. */
export type ContentBlock =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: unknown }
  | { type: "tool_result"; tool_use_id: string; content: string; is_error?: boolean };
export interface Msg {
  role: "user" | "assistant";
  content: string | ContentBlock[];
}
export interface CompleteRequest {
  system: string;
  tools: ToolSpec[];
  messages: Msg[];
}
export interface CompleteResponse {
  content: ContentBlock[];
  stop_reason: string;
}
/** One call to the model. The port the loop depends on: Claude in production, a script in tests. */
export type Complete = (req: CompleteRequest) => Promise<CompleteResponse>;

export const MAX_ROUNDS = 5;
export const DEADLINE_MS = 25_000;
const MAX_BLOCKS = 2;

export interface LoopResult {
  text: string;
  blocks: Block[];
  rounds: number;
}

type ToolUse = Extract<ContentBlock, { type: "tool_use" }>;
type TextBlock = Extract<ContentBlock, { type: "text" }>;

/**
 * Asks the model, runs the tools it chooses, gives the results back (as data inside <dados>), and repeats until it
 * answers in text. A tool that fails or does not exist becomes an error result: the model may try again.
 */
export async function runLoop(o: {
  complete: Complete;
  system: string;
  tools: Tool[];
  env: ToolEnv;
  messages: Msg[];
  maxRounds?: number;
  deadlineMs?: number;
}): Promise<LoopResult> {
  const messages = [...o.messages];
  const blocks: Block[] = [];
  const specs: ToolSpec[] = o.tools.map(({ name, description, input_schema }) => ({ name, description, input_schema }));
  const started = Date.now();
  const maxRounds = o.maxRounds ?? MAX_ROUNDS;
  for (let round = 1; round <= maxRounds; round++) {
    if (Date.now() - started > (o.deadlineMs ?? DEADLINE_MS)) throw new Error("agent_deadline");
    const res = await o.complete({ system: o.system, tools: specs, messages });
    const uses = res.content.filter((b): b is ToolUse => b.type === "tool_use");
    if (!uses.length) {
      const text = res.content.filter((b): b is TextBlock => b.type === "text").map((b) => b.text).join("\n");
      return { text, blocks: blocks.slice(0, MAX_BLOCKS), rounds: round };
    }
    messages.push({ role: "assistant", content: res.content });
    const results: ContentBlock[] = [];
    for (const use of uses) {
      const tool = o.tools.find((t) => t.name === use.name);
      if (!tool) {
        results.push({ type: "tool_result", tool_use_id: use.id, content: "Ferramenta desconhecida.", is_error: true });
        continue;
      }
      try {
        const r = await tool.run(use.input, o.env);
        blocks.push(...(r.blocks ?? []));
        results.push({ type: "tool_result", tool_use_id: use.id, content: `<dados>\n${r.text}\n</dados>` });
      } catch {
        results.push({ type: "tool_result", tool_use_id: use.id, content: "Não foi possível consultar isso agora.", is_error: true });
      }
    }
    messages.push({ role: "user", content: results });
  }
  throw new Error("agent_too_many_rounds");
}
