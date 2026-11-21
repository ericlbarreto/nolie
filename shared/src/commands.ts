// Commands the server sends to a wristband, and what it answers. Draft contract (docs/24-api-contract-draft.md, section 3).
// Additive changes only.

import { z } from "zod";

/** The text must be plain printable ASCII, without quotes or backslashes: the wristband reads it with a very simple parser and its font has no accents. */
const showMessageArgs = z.object({
  text: z
    .string()
    .min(1)
    .max(60)
    .regex(/^[\x20\x21\x23-\x5b\x5d-\x7e]+$/),
  seconds: z.number().int().min(1).max(60),
});
const ringArgs = z.object({ seconds: z.number().int().min(1).max(30) });

/** What a caller supplies; the bus adds the id and the expiry. */
export const newCommandSchema = z.discriminatedUnion("name", [
  z.object({ name: z.literal("show_message"), args: showMessageArgs }),
  z.object({ name: z.literal("ring"), args: ringArgs }),
]);
export type NewCommand = z.infer<typeof newCommandSchema>;

const envelope = { type: z.literal("command"), id: z.string().min(1), expires_at: z.string().datetime() };

/** What goes over `/ws/device`. A command is valid for 60 s and is never kept longer. */
export const serverCommandSchema = z.discriminatedUnion("name", [
  z.object({ ...envelope, name: z.literal("show_message"), args: showMessageArgs }),
  z.object({ ...envelope, name: z.literal("ring"), args: ringArgs }),
]);
export type ServerCommand = z.infer<typeof serverCommandSchema>;
