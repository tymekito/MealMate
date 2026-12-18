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
  /**
   * Whether the model gets the draft card's text back with the proposal's result, so its reply can agree with
   * what the member sees (for example which ingredients are new). Off by default: a summary may hold the
   * member's data (planned meals, recipe names), which the model does not need for most actions.
   */
  summaryForModel?: boolean;
  execute(ctx: AssistantActionContext, input: TInput): Promise<AssistantActionResult>;
}

/** A strict, closed Claude tool definition from a zod object schema. */
function toStrictTool(kind: string, name: string, description: string, inputSchema: z.ZodType): Anthropic.Tool {
  const { $schema: _schema, ...schema } = z.toJSONSchema(inputSchema);
  if (schema.type !== "object") {
    throw new Error(`Assistant ${kind} "${name}" must use an object input schema`);
  }
  return {
    name,
    description,
    // Strict tools require closed objects; enforce it even if the zod schema was loose.
    input_schema: { ...schema, type: "object", additionalProperties: false },
    strict: true,
  };
}

/** Turns registry actions into strict Claude tool definitions. */
export function toTools(actions: AssistantAction[]): Anthropic.Tool[] {
  return actions.map((action) => toStrictTool("action", action.name, action.description, action.inputSchema));
}

export function findActionIn(actions: AssistantAction[], name: string): AssistantAction | undefined {
  return actions.find((action) => action.name === name);
}

/**
 * The turn's model client, for a read tool that needs a model call of its own (for example a web search).
 * It is the same client the turn loop uses, so the call goes through the member's gateway.
 */
export interface ReadToolModel {
  /** Sends one non-streaming request to the gateway's model. */
  createMessage(params: Anthropic.MessageCreateParamsNonStreaming): Promise<Anthropic.Message>;
  /** Records a response's usage and cost; a tool must call it for every response it gets, as the turn loop does. */
  recordUsage(model: string, usage: Anthropic.Usage): Promise<void>;
  /** Model id as the gateway names it, to put in the request's `model`. */
  name: string;
  /** The gateway's web search server tool definition, to put in the request's `tools`; `maxUses` caps searches per request. */
  webSearchTool(maxUses: number): Anthropic.ToolUnion;
}

/**
 * What a read tool may use about the turn it runs in: the member's session (as `summarize` gets it, so
 * the tool reads their data under RLS), the addresses they typed and the turn's model client.
 */
export interface ReadToolContext extends AssistantActionContext {
  /**
   * The addresses the member typed in their own messages (normalised with `URL.href`). A tool that
   * fetches an address must refuse any other one: model output and tool results are not the member's words.
   */
  memberUrls: string[];
  /** For a tool that makes its own model call; tools that only read data ignore it. */
  model: ReadToolModel;
}

/**
 * Thrown by a read tool for an expected failure the model should hear about (an address the member did
 * not type, a page that cannot be read). The message must be Polish; it is handed to the model as the
 * tool's error and is not logged.
 */
export class ReadToolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReadToolError";
  }
}

/** What the model is told when a read tool fails unexpectedly and does not name its own `failureMessage`. */
export const DEFAULT_READ_TOOL_FAILURE_MESSAGE = "Nie udało się wykonać narzędzia. Spróbuj ponownie.";

/**
 * A tool that reads data for the model and proposes nothing: its text result goes straight back to the
 * model in the same turn. It writes nothing and never creates a draft; changes still go through an
 * `AssistantAction` and the member's approval.
 */
export interface AssistantReadTool<TInput = unknown> {
  /** Tool name, snake_case, unique across actions and read tools. */
  name: string;
  /** Tool description for the model. */
  description: string;
  /** Strict object schema; also the source of the tool's JSON Schema. */
  inputSchema: z.ZodType<TInput>;
  /**
   * Polish text the model gets when `run` fails unexpectedly (anything but `ReadToolError`); the failure
   * itself is logged with its cause. Defaults to `DEFAULT_READ_TOOL_FAILURE_MESSAGE`.
   */
  failureMessage?: string;
  /** Reads and returns the text the model gets as the tool result; may throw `ReadToolError`. */
  run(input: TInput, ctx: ReadToolContext): Promise<string>;
}

/** Turns read tools into strict Claude tool definitions, by the same rules as `toTools`. */
export function toReadTools(tools: AssistantReadTool[]): Anthropic.Tool[] {
  return tools.map((tool) => toStrictTool("read tool", tool.name, tool.description, tool.inputSchema));
}

export function findReadToolIn(tools: AssistantReadTool[], name: string): AssistantReadTool | undefined {
  return tools.find((tool) => tool.name === name);
}
