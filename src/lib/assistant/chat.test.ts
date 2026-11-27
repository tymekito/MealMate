import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { DraftRejectedError, type AssistantAction, type AssistantActionContext } from "@/lib/assistant/actions";
import { MAX_MODEL_CALLS_PER_TURN, runAssistantTurn, type CreateDraftInput } from "@/lib/assistant/chat";
import type { AssistantDraftDTO } from "@/types";

const MODEL = "test-gateway/claude-haiku";

interface AddItemInput {
  name: string;
  quantity: number;
}

const usage: Anthropic.Usage = {
  cache_creation: null,
  cache_creation_input_tokens: null,
  cache_read_input_tokens: null,
  inference_geo: null,
  input_tokens: 100,
  output_tokens: 20,
  output_tokens_details: null,
  server_tool_use: null,
  service_tier: "standard",
  speed: null,
};

function response(stopReason: Anthropic.StopReason, content: Anthropic.ContentBlock[]): Anthropic.Message {
  return {
    id: "msg_test",
    type: "message",
    role: "assistant",
    model: MODEL,
    container: null,
    diagnostics: null,
    stop_details: null,
    stop_reason: stopReason,
    stop_sequence: null,
    content,
    usage,
  };
}

function text(value: string): Anthropic.TextBlock {
  return { type: "text", text: value, citations: null };
}

function thinking(value: string): Anthropic.ThinkingBlock {
  return { type: "thinking", thinking: value, signature: "sig_test" };
}

function toolUse(id: string, name: string, input: unknown): Anthropic.ToolUseBlock {
  return { type: "tool_use", id, name, input, caller: { type: "direct" } };
}

function setup(responses: Anthropic.Message[]) {
  const execute = vi.fn(() => Promise.resolve({ message: "Dodano." }));
  const addItem: AssistantAction<AddItemInput> = {
    name: "add_shopping_item",
    description: "Dodaje produkt do listy zakupów.",
    inputSchema: z.strictObject({ name: z.string().min(1), quantity: z.number().positive() }),
    summarize: (input) => `Dodaj ${input.name} × ${input.quantity}`,
    execute,
  };

  let next = 0;
  const createMessage = vi.fn((_params: Anthropic.MessageCreateParamsNonStreaming) => {
    const scripted = responses[Math.min(next, responses.length - 1)];
    next += 1;
    return Promise.resolve(scripted);
  });
  let draftCount = 0;
  const createDraft = vi.fn((input: CreateDraftInput): Promise<AssistantDraftDTO> => {
    draftCount += 1;
    return Promise.resolve({
      id: `draft-${draftCount}`,
      action: input.action,
      summary: input.summary,
      status: "pending",
      resultMessage: null,
      error: null,
      createdAt: "2026-11-11T12:00:00Z",
    });
  });
  const recordUsage = vi.fn((_model: string, _usage: Anthropic.Usage) => Promise.resolve());

  const context = { supabase: {}, userId: "user-1" } as unknown as AssistantActionContext;
  const deps = {
    createMessage,
    createDraft,
    recordUsage,
    actions: [addItem] as AssistantAction[],
    context,
    today: "2026-11-27",
    model: MODEL,
  };
  return { deps, createMessage, createDraft, recordUsage, execute, context };
}

const history: Anthropic.MessageParam[] = [{ role: "user", content: "Dodaj 2 mleka do listy zakupów" }];

function toolResults(message: Anthropic.MessageParam | undefined): Anthropic.ToolResultBlockParam[] {
  expect(message?.role).toBe("user");
  const content = message?.content;
  if (!Array.isArray(content)) {
    throw new Error("Expected a block array");
  }
  return content.flatMap((block) => (block.type === "tool_result" ? [block] : []));
}

describe("runAssistantTurn", () => {
  it("returns a text-only reply after one model call and one usage record", async () => {
    const { deps, createMessage, createDraft, recordUsage } = setup([response("end_turn", [text("Cześć!")])]);

    const result = await runAssistantTurn(deps, history);

    expect(result.text).toBe("Cześć!");
    expect(result.drafts).toEqual([]);
    expect(result.refused).toBe(false);
    expect(createMessage).toHaveBeenCalledTimes(1);
    expect(createDraft).not.toHaveBeenCalled();
    expect(recordUsage).toHaveBeenCalledTimes(1);
    expect(recordUsage).toHaveBeenCalledWith(MODEL, usage);
  });

  it("calls the model with the plan's parameters and strict tools", async () => {
    const { deps, createMessage } = setup([response("end_turn", [text("Ok")])]);

    await runAssistantTurn(deps, history);

    const params = createMessage.mock.calls[0]?.[0];
    expect(params).toMatchObject({
      model: MODEL,
      max_tokens: 4096,
      output_config: { effort: "low" },
      messages: history,
    });
    expect(typeof params.system).toBe("string");
    expect(params.tools).toEqual([expect.objectContaining({ name: "add_shopping_item", strict: true })]);
  });

  it("tells the model today's date and weekday in the system prompt", async () => {
    const { deps, createMessage } = setup([response("end_turn", [text("Ok")])]);

    await runAssistantTurn(deps, history);

    const { system } = createMessage.mock.calls[0]?.[0] ?? {};
    expect(system).toContain("Dzisiaj jest piątek, 27 listopada 2026 (2026-11-27).");
  });

  it("sends no tools when the registry is empty", async () => {
    const { deps, createMessage } = setup([response("end_turn", [text("Ok")])]);

    await runAssistantTurn({ ...deps, actions: [] }, history);

    expect(createMessage.mock.calls[0]?.[0]).not.toHaveProperty("tools");
  });

  it("passes the model from its dependencies to every model call", async () => {
    const { deps, createMessage } = setup([
      response("tool_use", [toolUse("tu_1", "add_shopping_item", { name: "mleko", quantity: 2 })]),
    ]);

    await runAssistantTurn({ ...deps, model: "other-gateway/model" }, history);

    expect(createMessage).toHaveBeenCalledTimes(MAX_MODEL_CALLS_PER_TURN);
    expect(createMessage.mock.calls.map(([params]) => params.model)).toEqual(
      Array<string>(MAX_MODEL_CALLS_PER_TURN).fill("other-gateway/model"),
    );
  });

  it("turns a valid tool_use into a draft without executing the action", async () => {
    const { deps, createMessage, createDraft, recordUsage, execute } = setup([
      response("tool_use", [toolUse("tu_1", "add_shopping_item", { name: "mleko", quantity: 2 })]),
      response("end_turn", [text("Przygotowałem szkic do zatwierdzenia.")]),
    ]);

    const result = await runAssistantTurn(deps, history);

    expect(createDraft).toHaveBeenCalledWith({
      action: "add_shopping_item",
      payload: { name: "mleko", quantity: 2 },
      summary: "Dodaj mleko × 2",
    });
    expect(result.drafts.map((draft) => draft.id)).toEqual(["draft-1"]);
    expect(execute).not.toHaveBeenCalled();
    expect(createMessage).toHaveBeenCalledTimes(2);
    expect(recordUsage).toHaveBeenCalledTimes(2);
    expect(result.text).toBe("Przygotowałem szkic do zatwierdzenia.");

    const [toolResult] = toolResults(result.appendedMessages[1]);
    expect(toolResult).toEqual({
      type: "tool_result",
      tool_use_id: "tu_1",
      content: "Szkic draft-1 czeka na zatwierdzenie przez użytkownika; nic jeszcze nie zapisano.",
    });
    // The second call sees the proposal and its result.
    expect(createMessage.mock.calls[1]?.[0].messages).toEqual([...history, ...result.appendedMessages.slice(0, 2)]);
  });

  it("hands the member's context to summarize and uses an async summary as the draft's summary", async () => {
    const { deps, createDraft, context } = setup([
      response("tool_use", [toolUse("tu_1", "add_recipe", { name: "owsianka", quantity: 1 })]),
      response("end_turn", [text("Szkic gotowy.")]),
    ]);
    const summarize = vi.fn((input: AddItemInput, _ctx: AssistantActionContext) =>
      Promise.resolve(`Przepis ${input.name}\nSkładniki: ${String(input.quantity)}`),
    );
    const recipe: AssistantAction<AddItemInput> = {
      name: "add_recipe",
      description: "Dodaje przepis.",
      inputSchema: z.strictObject({ name: z.string().min(1), quantity: z.number().positive() }),
      summarize,
      execute: () => Promise.resolve({ message: "Dodano." }),
    };

    const result = await runAssistantTurn({ ...deps, actions: [recipe] }, history);

    expect(summarize).toHaveBeenCalledWith({ name: "owsianka", quantity: 1 }, context);
    expect(createDraft).toHaveBeenCalledWith({
      action: "add_recipe",
      payload: { name: "owsianka", quantity: 1 },
      summary: "Przepis owsianka\nSkładniki: 1",
    });
    expect(result.drafts).toHaveLength(1);
  });

  it("stores the schema-validated payload: a loose schema strips an unknown key before summarize and createDraft", async () => {
    const { deps, createDraft } = setup([
      response("tool_use", [toolUse("tu_1", "add_recipe", { name: "owsianka", quantity: 1, injected: "extra" })]),
      response("end_turn", [text("Szkic gotowy.")]),
    ]);
    const summarize = vi.fn((input: AddItemInput, _ctx: AssistantActionContext) =>
      Promise.resolve(`Przepis ${input.name} × ${String(input.quantity)}`),
    );
    const loose: AssistantAction<AddItemInput> = {
      name: "add_recipe",
      description: "Dodaje przepis.",
      inputSchema: z.object({ name: z.string().min(1), quantity: z.number().positive() }),
      summarize,
      execute: () => Promise.resolve({ message: "Dodano." }),
    };

    await runAssistantTurn({ ...deps, actions: [loose] }, history);

    // The payload is exactly what summarize received: the unknown key is gone.
    expect(summarize.mock.calls[0]?.[0]).toEqual({ name: "owsianka", quantity: 1 });
    expect(createDraft).toHaveBeenCalledTimes(1);
    const stored = createDraft.mock.calls[0]?.[0];
    expect(stored.payload).toEqual({ name: "owsianka", quantity: 1 });
    expect(stored.payload).toEqual(summarize.mock.calls[0]?.[0]);
    expect(stored.payload).not.toHaveProperty("injected");
  });

  it("answers with is_error and creates no draft when summarize fails", async () => {
    const { deps, createDraft } = setup([
      response("tool_use", [toolUse("tu_1", "add_recipe", { name: "owsianka", quantity: 1 })]),
      response("end_turn", [text("Nie udało się.")]),
    ]);
    const recipe: AssistantAction<AddItemInput> = {
      name: "add_recipe",
      description: "Dodaje przepis.",
      inputSchema: z.strictObject({ name: z.string().min(1), quantity: z.number().positive() }),
      summarize: () => Promise.reject(new Error("db down")),
      execute: () => Promise.resolve({ message: "Dodano." }),
    };
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const result = await runAssistantTurn({ ...deps, actions: [recipe] }, history);

    expect(createDraft).not.toHaveBeenCalled();
    expect(result.drafts).toEqual([]);
    const [toolResult] = toolResults(result.appendedMessages[1]);
    expect(toolResult).toMatchObject({
      tool_use_id: "tu_1",
      is_error: true,
      content: "Nie udało się przygotować szkicu. Nie utworzono szkicu.",
    });
    expect(logged).toHaveBeenCalledOnce();
    logged.mockRestore();
  });

  it("hands a rejection's reason to the model, without a draft and without logging an error", async () => {
    const { deps, createDraft } = setup([
      response("tool_use", [toolUse("tu_1", "add_recipe", { name: "owsianka", quantity: 1 })]),
      response("end_turn", [text("W tych dniach nic nie zaplanowano.")]),
    ]);
    const recipe: AssistantAction<AddItemInput> = {
      name: "add_recipe",
      description: "Dodaje przepis.",
      inputSchema: z.strictObject({ name: z.string().min(1), quantity: z.number().positive() }),
      summarize: () => Promise.reject(new DraftRejectedError("W wybranych dniach nie ma posiłków.")),
      execute: () => Promise.resolve({ message: "Dodano." }),
    };
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const result = await runAssistantTurn({ ...deps, actions: [recipe] }, history);

    expect(createDraft).not.toHaveBeenCalled();
    expect(result.drafts).toEqual([]);
    const [toolResult] = toolResults(result.appendedMessages[1]);
    expect(toolResult).toEqual({
      type: "tool_result",
      tool_use_id: "tu_1",
      content: "W wybranych dniach nie ma posiłków. Nie utworzono szkicu.",
      is_error: true,
    });
    expect(logged).not.toHaveBeenCalled();
    logged.mockRestore();
  });

  it("puts the results of two tool_use blocks into a single user message", async () => {
    const { deps, createDraft } = setup([
      response("tool_use", [
        toolUse("tu_1", "add_shopping_item", { name: "mleko", quantity: 2 }),
        toolUse("tu_2", "add_shopping_item", { name: "chleb", quantity: 1 }),
      ]),
      response("end_turn", [text("Dwa szkice gotowe.")]),
    ]);

    const result = await runAssistantTurn(deps, history);

    expect(createDraft).toHaveBeenCalledTimes(2);
    expect(result.drafts).toHaveLength(2);
    expect(result.appendedMessages).toHaveLength(3);
    const results = toolResults(result.appendedMessages[1]);
    expect(results.map((block) => block.tool_use_id)).toEqual(["tu_1", "tu_2"]);
    expect(results.every((block) => block.is_error !== true)).toBe(true);
  });

  it("answers an unknown action or invalid input with is_error and creates no draft", async () => {
    const { deps, createDraft } = setup([
      response("tool_use", [
        toolUse("tu_1", "delete_everything", {}),
        toolUse("tu_2", "add_shopping_item", { name: "mleko", quantity: -1 }),
        toolUse("tu_3", "add_shopping_item", { name: "mleko", quantity: 2, extra: true }),
      ]),
      response("end_turn", [text("Nie mogę tego zrobić.")]),
    ]);

    const result = await runAssistantTurn(deps, history);

    expect(createDraft).not.toHaveBeenCalled();
    expect(result.drafts).toEqual([]);
    const results = toolResults(result.appendedMessages[1]);
    expect(results.map((block) => [block.tool_use_id, block.is_error])).toEqual([
      ["tu_1", true],
      ["tu_2", true],
      ["tu_3", true],
    ]);
  });

  it("stops on a refusal with refused = true and no drafts", async () => {
    const { deps, createMessage, createDraft, recordUsage } = setup([
      response("refusal", [toolUse("tu_1", "add_shopping_item", { name: "mleko", quantity: 2 })]),
    ]);

    const result = await runAssistantTurn(deps, history);

    expect(result.refused).toBe(true);
    expect(result.drafts).toEqual([]);
    expect(result.appendedMessages).toEqual([]);
    expect(createDraft).not.toHaveBeenCalled();
    expect(createMessage).toHaveBeenCalledTimes(1);
    expect(recordUsage).toHaveBeenCalledTimes(1);
  });

  it(`ends the loop after ${MAX_MODEL_CALLS_PER_TURN} model calls when the model keeps calling tools`, async () => {
    const { deps, createMessage, recordUsage } = setup([
      response("tool_use", [toolUse("tu_1", "add_shopping_item", { name: "mleko", quantity: 2 })]),
    ]);

    const result = await runAssistantTurn(deps, history);

    expect(MAX_MODEL_CALLS_PER_TURN).toBe(3);
    expect(createMessage).toHaveBeenCalledTimes(3);
    expect(recordUsage).toHaveBeenCalledTimes(3);
    // Every tool_use still gets its result, so the history stays valid.
    expect(result.appendedMessages.map((message) => message.role)).toEqual([
      "assistant",
      "user",
      "assistant",
      "user",
      "assistant",
      "user",
    ]);
  });

  it("appends model responses unchanged, thinking blocks included, followed by tool results", async () => {
    const first = response("tool_use", [
      thinking("Użytkownik chce dodać mleko."),
      text("Przygotuję szkic."),
      toolUse("tu_1", "add_shopping_item", { name: "mleko", quantity: 2 }),
    ]);
    const second = response("end_turn", [thinking("Gotowe."), text("Szkic czeka na zatwierdzenie.")]);
    const { deps } = setup([first, second]);

    const result = await runAssistantTurn(deps, history);

    expect(result.appendedMessages).toHaveLength(3);
    expect(result.appendedMessages[0]).toEqual({ role: "assistant", content: first.content });
    expect(result.appendedMessages[0]?.content).toBe(first.content);
    expect(toolResults(result.appendedMessages[1])).toHaveLength(1);
    expect(result.appendedMessages[2]).toEqual({ role: "assistant", content: second.content });
    expect(result.text).toBe("Przygotuję szkic.\n\nSzkic czeka na zatwierdzenie.");
  });
});
