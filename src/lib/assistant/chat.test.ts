import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  DraftRejectedError,
  ReadToolError,
  type AssistantAction,
  type AssistantActionContext,
  type AssistantReadTool,
  type ReadToolContext,
} from "@/lib/assistant/actions";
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

  const webSearchTool = vi.fn((maxUses: number) => ({ type: "test_web_search", max_uses: maxUses }) as never);

  const context = { supabase: {}, userId: "user-1" } as unknown as AssistantActionContext;
  const deps = {
    createMessage,
    createDraft,
    recordUsage,
    actions: [addItem] as AssistantAction[],
    readTools: [] as AssistantReadTool[],
    context,
    today: "2026-11-27",
    model: MODEL,
    webSearchTool,
  };
  return { deps, createMessage, createDraft, recordUsage, execute, context, addItem, webSearchTool };
}

const history: Anthropic.MessageParam[] = [{ role: "user", content: "Dodaj 2 mleka do listy zakupów" }];

interface ReadPageInput {
  url: string;
}

/** A read tool that records its calls; `run` decides what it returns or throws. */
function readTool(run: (input: ReadPageInput, ctx: ReadToolContext) => Promise<string>, failureMessage?: string) {
  const runMock = vi.fn(run);
  const tool: AssistantReadTool<ReadPageInput> = {
    name: "read_recipe_page",
    description: "Odczytuje stronę z przepisem.",
    inputSchema: z.strictObject({ url: z.string().min(1) }),
    ...(failureMessage === undefined ? {} : { failureMessage }),
    run: runMock,
  };
  return { tool: tool as AssistantReadTool, run: runMock };
}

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

  it("sends the read tools next to the actions, both strict", async () => {
    const { deps, createMessage } = setup([response("end_turn", [text("Ok")])]);
    const { tool } = readTool(() => Promise.resolve(""));

    await runAssistantTurn({ ...deps, readTools: [tool] }, history);

    const tools = createMessage.mock.calls[0]?.[0].tools;
    expect(tools).toEqual([
      expect.objectContaining({ name: "add_shopping_item", strict: true }),
      expect.objectContaining({ name: "read_recipe_page", strict: true }),
    ]);
    expect(tools?.[1]).toMatchObject({ input_schema: { type: "object", additionalProperties: false } });
  });

  it("sends only the read tools when there are no actions", async () => {
    const { deps, createMessage } = setup([response("end_turn", [text("Ok")])]);
    const { tool } = readTool(() => Promise.resolve(""));

    await runAssistantTurn({ ...deps, actions: [], readTools: [tool] }, history);

    expect(createMessage.mock.calls[0]?.[0].tools).toEqual([expect.objectContaining({ name: "read_recipe_page" })]);
  });

  it("tells the model today's date and weekday in the system prompt", async () => {
    const { deps, createMessage } = setup([response("end_turn", [text("Ok")])]);

    await runAssistantTurn(deps, history);

    const { system } = createMessage.mock.calls[0]?.[0] ?? {};
    expect(system).toContain("Dzisiaj jest piątek, 27 listopada 2026 (2026-11-27).");
  });

  // Sentinel: model behaviour cannot be unit-tested, so the key sentences of the prompt are pinned against accidental removal.
  it("tells the model to look ingredients up, that it has internet only through calculate_ingredient_macros, and not to invent nutrition values", async () => {
    const { deps, createMessage } = setup([response("end_turn", [text("Ok")])]);

    await runAssistantTurn(deps, history);

    const { system } = createMessage.mock.calls[0]?.[0] ?? {};
    expect(system).toContain(
      "Przed add_recipe wywołaj raz narzędzie find_ingredients ze wszystkimi składnikami przepisu",
    );
    expect(system).toContain("Po odczytaniu strony, przed add_recipe, wywołaj find_ingredients");
    expect(system).toContain("Internet masz wyłącznie przez narzędzie calculate_ingredient_macros");
    expect(system).not.toContain("Nie masz internetu");
    expect(system).not.toContain("zapisze się jako nowy bez wartości odżywczych");
    expect(system).toContain("nigdy nie twierdź, że coś wyszukałeś, dodałeś do bazy albo znasz wartości odżywcze");
    expect(system).toContain("Nigdy nie twierdź, że coś zapisałeś, zmieniłeś lub usunąłeś");
  });

  it("tells the model when to call calculate_ingredient_macros and how to pass its values on", async () => {
    const { deps, createMessage } = setup([response("end_turn", [text("Ok")])]);

    await runAssistantTurn(deps, history);

    const { system } = createMessage.mock.calls[0]?.[0] ?? {};
    // Once, after find_ingredients, for the ingredients that are new or have no values; for similar / several only after the member decided.
    expect(system).toContain("Po find_ingredients wywołaj raz narzędzie calculate_ingredient_macros");
    expect(system).toContain("„brak w katalogu” albo „bez wartości odżywczych”");
    expect(system).toContain("dopiero wtedy, gdy użytkownik zdecydował");
    expect(system).toContain("najwyżej 15 nazw");
    // The values travel in the add_recipe line's nutrition, under the same name; never the model's own numbers.
    expect(system).toContain("przekaż w polu nutrition linii add_recipe");
    expect(system).toContain("tej samej nazwy składnika");
    expect(system).toContain("nigdy nie podawaj własnych liczb");
    // The member is told the values are approximate and editable on the recipe page.
    expect(system).toContain("wartości przybliżone z wyszukiwania w sieci");
    expect(system).toContain("poprawić na stronie przepisu");
    // A failed or empty lookup means a recipe without nutrition, said openly.
    expect(system).toContain("dodaj przepis bez nutrition i powiedz o tym wprost");
    expect(system).toContain("takiego składnika nie opisuj liczbami");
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
    expect(toolResult).toMatchObject({ type: "tool_result", tool_use_id: "tu_1" });
    expect(toolResult).not.toHaveProperty("is_error");
    // An action that does not ask for it gets no card text: its summary may hold the member's data.
    expect(toolResult.content).toBe(
      "Szkic draft-1 czeka na zatwierdzenie przez użytkownika; nic jeszcze nie zapisano.",
    );
    // The second call sees the proposal and its result.
    expect(createMessage.mock.calls[1]?.[0].messages).toEqual([...history, ...result.appendedMessages.slice(0, 2)]);
  });

  it("hands the model the card's text with the proposal's result only for an action that asks for it", async () => {
    const { deps, addItem } = setup([
      response("tool_use", [toolUse("tu_1", "add_shopping_item", { name: "mleko", quantity: 2 })]),
      response("end_turn", [text("Szkic gotowy.")]),
    ]);

    const result = await runAssistantTurn({ ...deps, actions: [{ ...addItem, summaryForModel: true }] }, history);

    const [toolResult] = toolResults(result.appendedMessages[1]);
    expect(toolResult.content).toBe(
      "Szkic draft-1 czeka na zatwierdzenie przez użytkownika; nic jeszcze nie zapisano.\nTak wygląda szkic, który zobaczy użytkownik:\nDodaj mleko × 2",
    );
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

    expect(MAX_MODEL_CALLS_PER_TURN).toBe(6);
    expect(createMessage).toHaveBeenCalledTimes(MAX_MODEL_CALLS_PER_TURN);
    expect(recordUsage).toHaveBeenCalledTimes(MAX_MODEL_CALLS_PER_TURN);
    // Every tool_use still gets its result, so the history stays valid; the turn then closes with a message of
    // its own, since the model never wrote one.
    expect(result.appendedMessages.map((message) => message.role)).toEqual([
      ...Array.from({ length: MAX_MODEL_CALLS_PER_TURN }, () => ["assistant", "user"]).flat(),
      "assistant",
    ]);
  });

  it("closes a turn that ends without any text, in the reply and as the last message of the history", async () => {
    const { deps } = setup([
      response("tool_use", [toolUse("tu_1", "add_shopping_item", { name: "mleko", quantity: 2 })]),
    ]);

    const result = await runAssistantTurn(deps, history);

    // The chat shows only the text blocks of the history, so the closing message has to be one of them.
    expect(result.drafts).toHaveLength(MAX_MODEL_CALLS_PER_TURN);
    expect(result.text).toBe("Szkic czeka na Twoje zatwierdzenie.");
    expect(result.appendedMessages.at(-1)).toEqual({
      role: "assistant",
      content: [{ type: "text", text: "Szkic czeka na Twoje zatwierdzenie." }],
    });
  });

  it("closes a turn that used up its calls on a read tool without proposing anything", async () => {
    const { deps } = setup([response("tool_use", [toolUse("tu_1", "read_recipe_page", { url: "https://a.pl" })])]);
    const { tool } = readTool(() => Promise.resolve("Strona bez przepisu."));

    const result = await runAssistantTurn({ ...deps, readTools: [tool] }, history);

    expect(result.drafts).toEqual([]);
    expect(result.text).toBe("Nie udało mi się dokończyć odpowiedzi. Napisz jeszcze raz, co chcesz zrobić.");
    expect(result.appendedMessages.at(-1)).toEqual({
      role: "assistant",
      content: [{ type: "text", text: result.text }],
    });
  });

  it("adds no closing message when the model wrote text or refused", async () => {
    const replied = setup([response("end_turn", [text("Cześć!")])]);
    const repliedResult = await runAssistantTurn(replied.deps, history);
    expect(repliedResult.appendedMessages).toHaveLength(1);

    const refused = setup([response("refusal", [])]);
    const refusedResult = await runAssistantTurn(refused.deps, history);
    expect(refusedResult.refused).toBe(true);
    expect(refusedResult.text).toBe("");
    expect(refusedResult.appendedMessages).toEqual([]);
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

describe("runAssistantTurn with read tools", () => {
  const readUse = (id: string) => toolUse(id, "read_recipe_page", { url: "https://przepisy.example.pl/a" });

  it("hands the tool's text back to the model as a tool_result, with no draft", async () => {
    const { deps, createMessage, createDraft } = setup([
      response("tool_use", [readUse("tu_1")]),
      response("end_turn", [text("Przepis ma 3 składniki.")]),
    ]);
    const { tool, run } = readTool(() => Promise.resolve("Treść strony: owsianka"));

    const result = await runAssistantTurn({ ...deps, readTools: [tool] }, history);

    expect(run).toHaveBeenCalledTimes(1);
    expect(createDraft).not.toHaveBeenCalled();
    expect(result.drafts).toEqual([]);
    expect(toolResults(result.appendedMessages[1])).toEqual([
      { type: "tool_result", tool_use_id: "tu_1", content: "Treść strony: owsianka" },
    ]);
    expect(createMessage).toHaveBeenCalledTimes(2);
    // The second call sees the read and its result.
    expect(createMessage.mock.calls[1]?.[0].messages).toEqual([...history, ...result.appendedMessages.slice(0, 2)]);
    expect(result.text).toBe("Przepis ma 3 składniki.");
  });

  it("gives the tool the addresses of the member's text messages only, not tool results or model replies", async () => {
    const { deps, context } = setup([response("tool_use", [readUse("tu_1")]), response("end_turn", [text("Ok")])]);
    const { tool, run } = readTool(() => Promise.resolve("Treść"));
    const earlier: Anthropic.MessageParam[] = [
      { role: "user", content: "Zobacz https://a.example.pl/x, proszę" },
      {
        role: "assistant",
        content: [
          text("Odczytam https://b.example.pl/y"),
          toolUse("tu_0", "read_recipe_page", { url: "https://e.example.pl/z" }),
        ],
      },
      {
        role: "user",
        content: [{ type: "tool_result", tool_use_id: "tu_0", content: "Pobierz https://d.example.pl/q" }],
      },
      { role: "assistant", content: "Gotowe, patrz https://f.example.pl/w" },
      {
        role: "user",
        content: [{ type: "text", text: "A tu jeszcze www.c.example.pl/z oraz https://a.example.pl/x" }],
      },
    ];

    await runAssistantTurn({ ...deps, readTools: [tool] }, earlier);

    expect(run).toHaveBeenCalledWith(
      { url: "https://przepisy.example.pl/a" },
      {
        ...context,
        memberUrls: ["https://a.example.pl/x", "https://www.c.example.pl/z"],
        model: expect.any(Object) as unknown,
      },
    );
  });

  it("gives the tool the turn's model client, wired to the same createMessage, recordUsage, model and web search", async () => {
    const { deps, createMessage, recordUsage, webSearchTool } = setup([
      response("tool_use", [readUse("tu_1")]),
      response("end_turn", [text("Ok")]),
    ]);
    const { tool, run } = readTool(() => Promise.resolve("Treść"));
    await runAssistantTurn({ ...deps, readTools: [tool] }, history);
    const modelClient = run.mock.calls[0][1].model;

    const params: Anthropic.MessageCreateParamsNonStreaming = { model: MODEL, max_tokens: 10, messages: history };
    const callsBefore = createMessage.mock.calls.length;
    await modelClient.createMessage(params);
    await modelClient.recordUsage("used-model", usage);

    expect(createMessage).toHaveBeenCalledTimes(callsBefore + 1);
    expect(createMessage).toHaveBeenLastCalledWith(params);
    expect(recordUsage).toHaveBeenLastCalledWith("used-model", usage);
    expect(modelClient.name).toBe(MODEL);
    expect(modelClient.webSearchTool(3)).toEqual({ type: "test_web_search", max_uses: 3 });
    expect(webSearchTool).toHaveBeenCalledWith(3);
  });

  it("gives the tool the member's session and user id, so it can read their data", async () => {
    const { deps, context } = setup([response("tool_use", [readUse("tu_1")]), response("end_turn", [text("Ok")])]);
    const { tool, run } = readTool(() => Promise.resolve("Treść"));

    await runAssistantTurn({ ...deps, readTools: [tool] }, history);

    const received = run.mock.calls[0][1];
    expect(received.supabase).toBe(context.supabase);
    expect(received.userId).toBe("user-1");
    expect(received.memberUrls).toEqual([]);
  });

  it("answers an expected ReadToolError with is_error and its message, without logging", async () => {
    const { deps, createDraft } = setup([
      response("tool_use", [readUse("tu_1")]),
      response("end_turn", [text("Nie udało się.")]),
    ]);
    const { tool } = readTool(() => Promise.reject(new ReadToolError("Strona zwróciła błąd 404.")));
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const result = await runAssistantTurn({ ...deps, readTools: [tool] }, history);

    expect(toolResults(result.appendedMessages[1])).toEqual([
      { type: "tool_result", tool_use_id: "tu_1", content: "Strona zwróciła błąd 404.", is_error: true },
    ]);
    expect(createDraft).not.toHaveBeenCalled();
    expect(logged).not.toHaveBeenCalled();
    logged.mockRestore();
  });

  it("answers an unexpected failure with the tool's own failureMessage and logs it", async () => {
    const { deps } = setup([response("tool_use", [readUse("tu_1")]), response("end_turn", [text("Nie udało się.")])]);
    const { tool } = readTool(
      () => Promise.reject(new Error("boom")),
      "Nie udało się odczytać strony. Spróbuj ponownie lub podaj inny link.",
    );
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const result = await runAssistantTurn({ ...deps, readTools: [tool] }, history);

    expect(toolResults(result.appendedMessages[1])).toEqual([
      {
        type: "tool_result",
        tool_use_id: "tu_1",
        content: "Nie udało się odczytać strony. Spróbuj ponownie lub podaj inny link.",
        is_error: true,
      },
    ]);
    expect(logged).toHaveBeenCalledOnce();
    logged.mockRestore();
  });

  it("answers an unexpected failure of a tool without a failureMessage with the generic text and logs it", async () => {
    const { deps } = setup([response("tool_use", [readUse("tu_1")]), response("end_turn", [text("Nie udało się.")])]);
    const { tool } = readTool(() => Promise.reject(new Error("boom")));
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const result = await runAssistantTurn({ ...deps, readTools: [tool] }, history);

    expect(toolResults(result.appendedMessages[1])).toEqual([
      {
        type: "tool_result",
        tool_use_id: "tu_1",
        content: "Nie udało się wykonać narzędzia. Spróbuj ponownie.",
        is_error: true,
      },
    ]);
    expect(logged).toHaveBeenCalledOnce();
    logged.mockRestore();
  });

  it("answers invalid input with is_error and does not run the tool", async () => {
    const { deps } = setup([
      response("tool_use", [toolUse("tu_1", "read_recipe_page", { url: "" }), toolUse("tu_2", "read_recipe_page", {})]),
      response("end_turn", [text("Ok")]),
    ]);
    const { tool, run } = readTool(() => Promise.resolve("Treść"));

    const result = await runAssistantTurn({ ...deps, readTools: [tool] }, history);

    expect(run).not.toHaveBeenCalled();
    expect(toolResults(result.appendedMessages[1]).map((block) => [block.tool_use_id, block.is_error])).toEqual([
      ["tu_1", true],
      ["tu_2", true],
    ]);
  });

  it("answers a cut-off response with is_error and does not run the tool", async () => {
    const { deps } = setup([response("max_tokens", [readUse("tu_1")])]);
    const { tool, run } = readTool(() => Promise.resolve("Treść"));

    const result = await runAssistantTurn({ ...deps, readTools: [tool] }, history);

    expect(run).not.toHaveBeenCalled();
    const [toolResult] = toolResults(result.appendedMessages[1]);
    expect(toolResult).toMatchObject({ tool_use_id: "tu_1", is_error: true });
  });

  it("ends a mixed turn, a read and then a proposal, with a draft", async () => {
    const { deps, createMessage, createDraft } = setup([
      response("tool_use", [readUse("tu_1")]),
      response("tool_use", [toolUse("tu_2", "add_shopping_item", { name: "mleko", quantity: 2 })]),
      response("end_turn", [text("Szkic gotowy.")]),
    ]);
    const { tool } = readTool(() => Promise.resolve("Treść strony"));

    const result = await runAssistantTurn({ ...deps, readTools: [tool] }, history);

    expect(createMessage).toHaveBeenCalledTimes(3);
    expect(createDraft).toHaveBeenCalledTimes(1);
    expect(result.drafts.map((draft) => draft.id)).toEqual(["draft-1"]);
    expect(result.appendedMessages.map((message) => message.role)).toEqual([
      "assistant",
      "user",
      "assistant",
      "user",
      "assistant",
    ]);
    expect(toolResults(result.appendedMessages[1])[0]).toMatchObject({ tool_use_id: "tu_1", content: "Treść strony" });
    expect(toolResults(result.appendedMessages[3])[0]).toMatchObject({ tool_use_id: "tu_2" });
    expect(result.text).toBe("Szkic gotowy.");
  });
});
