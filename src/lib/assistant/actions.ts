import type Anthropic from "@anthropic-ai/sdk";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database } from "@/db/database.types";

export interface AssistantActionContext {
  supabase: SupabaseClient<Database>;
  userId: string;
}

/**
 * Thrown by `summarize` when a request cannot become a draft for a reason the member should hear
 * about (for example, no planned meals on the chosen days). It is an expected outcome, not a failure:
 * the message must be Polish and is handed to the model as the tool's error, so it can tell the member.
 */
export class DraftRejectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DraftRejectedError";
  }
}

export interface AssistantActionResult {
  /** Shown to the member after approval. */
  message: string;
}

/**
 * A chat command the model may propose. Proposals only ever become drafts; `execute` runs
 * solely after the member approves the draft, with the payload re-validated by `inputSchema`.
 */
export interface AssistantAction<TInput = unknown> {
  /** Tool name, snake_case, unique across the registry. */
  name: string;
  /** Tool description for the model. */
  description: string;
  /**
   * Strict object schema; also the source of the tool's JSON Schema. The parsed value is what gets stored as the
   * draft's payload and is parsed again on approval, so parsing must be idempotent: `parse(parse(x))` must
   * equal `parse(x)` (no transform that changes the shape).
   */
  inputSchema: z.ZodType<TInput>;
  /**
   * Polish summary shown on the draft card (may span several lines). It runs when the draft is
   * proposed, before anything is saved, so it may read the member's data through `ctx` but must
   * never write. It may throw `DraftRejectedError` to refuse the proposal with a reason for the member.
   */
  summarize(input: TInput, ctx: AssistantActionContext): string | Promise<string>;
  execute(ctx: AssistantActionContext, input: TInput): Promise<AssistantActionResult>;
}

/** Turns registry actions into strict Claude tool definitions. */
export function toTools(actions: AssistantAction[]): Anthropic.Tool[] {
  return actions.map((action) => {
    const { $schema: _schema, ...schema } = z.toJSONSchema(action.inputSchema);
    if (schema.type !== "object") {
      throw new Error(`Assistant action "${action.name}" must use an object input schema`);
    }
    return {
      name: action.name,
      description: action.description,
      // Strict tools require closed objects; enforce it even if the zod schema was loose.
      input_schema: { ...schema, type: "object", additionalProperties: false },
      strict: true,
    };
  });
}

export function findActionIn(actions: AssistantAction[], name: string): AssistantAction | undefined {
  return actions.find((action) => action.name === name);
}
