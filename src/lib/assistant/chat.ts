import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { findActionIn, toTools, type AssistantAction, type AssistantActionContext } from "@/lib/assistant/actions";
import type { AssistantDraftDTO } from "@/types";

/** Upper bound on model calls handling one member message. */
export const MAX_MODEL_CALLS_PER_TURN = 3;

const MAX_TOKENS = 4096;

const SYSTEM_PROMPT = `Jesteś asystentem aplikacji MealMate, która pomaga planować posiłki, przepisy i zakupy.
Odpowiadaj po polsku, zwięźle i rzeczowo.
Nigdy nie twierdź, że coś zapisałeś, zmieniłeś lub usunąłeś — sam niczego nie zapisujesz.
Zmiany w danych użytkownika proponujesz wyłącznie za pomocą dostępnych narzędzi. Każde wywołanie narzędzia tworzy jedynie szkic, który użytkownik musi zatwierdzić, zanim cokolwiek zostanie zapisane — powiedz mu o tym.
Jeśli żadne narzędzie nie pasuje do prośby, powiedz to wprost i nie udawaj, że możesz ją wykonać.
Przepis proponujesz narzędziem add_recipe dopiero wtedy, gdy znasz nazwę, liczbę porcji i ilość z jednostką każdego składnika. Gdy czegoś brakuje, dopytaj użytkownika; nigdy nie zgaduj ani nie wymyślaj ilości.`;

export interface CreateDraftInput {
  action: string;
  /** Tool input exactly as the model sent it (already validated against the action schema). */
  payload: unknown;
  summary: string;
}

export interface AssistantTurnDeps {
  createMessage(params: Anthropic.MessageCreateParamsNonStreaming): Promise<Anthropic.Message>;
  createDraft(input: CreateDraftInput): Promise<AssistantDraftDTO>;
  recordUsage(model: string, usage: Anthropic.Usage): Promise<void>;
  actions: AssistantAction[];
  /** The member's session, handed to `summarize` so a draft's summary can read their data. */
  context: AssistantActionContext;
  /** Model id as the chosen gateway names it. */
  model: string;
}

export interface AssistantTurnResult {
  /** Model responses (unchanged) and tool results to append to the client-side history. */
  appendedMessages: Anthropic.MessageParam[];
  text: string;
  drafts: AssistantDraftDTO[];
  refused: boolean;
}

function toolError(toolUse: Anthropic.ToolUseBlock, message: string): Anthropic.ToolResultBlockParam {
  return { type: "tool_result", tool_use_id: toolUse.id, content: message, is_error: true };
}

/** Turns one proposed tool call into a draft (never executing it) and returns its tool result. */
async function proposeDraft(
  deps: AssistantTurnDeps,
  toolUse: Anthropic.ToolUseBlock,
  truncated: boolean,
  drafts: AssistantDraftDTO[],
): Promise<Anthropic.ToolResultBlockParam> {
  if (truncated) {
    return toolError(toolUse, "Odpowiedź została ucięta, więc dane narzędzia mogą być niepełne. Nie utworzono szkicu.");
  }
  const action = findActionIn(deps.actions, toolUse.name);
  if (!action) {
    return toolError(toolUse, `Nieznane narzędzie: ${toolUse.name}. Nie utworzono szkicu.`);
  }
  const parsed = action.inputSchema.safeParse(toolUse.input);
  if (!parsed.success) {
    return toolError(toolUse, `Nieprawidłowe dane narzędzia:\n${z.prettifyError(parsed.error)}\nNie utworzono szkicu.`);
  }

  let summary: string;
  try {
    summary = await action.summarize(parsed.data, deps.context);
  } catch (error) {
    // eslint-disable-next-line no-console -- server-side log; the model is told the draft was not created
    console.error(`Failed to summarize a "${action.name}" draft`, error);
    return toolError(toolUse, "Nie udało się przygotować szkicu. Nie utworzono szkicu.");
  }

  const draft = await deps.createDraft({ action: action.name, payload: toolUse.input, summary });
  drafts.push(draft);
  return {
    type: "tool_result",
    tool_use_id: toolUse.id,
    content: `Szkic ${draft.id} czeka na zatwierdzenie przez użytkownika; nic jeszcze nie zapisano.`,
  };
}

/**
 * Handles one member message: calls the model, turns proposed actions into drafts and returns the reply text,
 * the new drafts and the messages to append to the history. Never executes an action.
 * `history` must end with the member's message.
 */
export async function runAssistantTurn(
  deps: AssistantTurnDeps,
  history: Anthropic.MessageParam[],
): Promise<AssistantTurnResult> {
  const tools = deps.actions.length > 0 ? toTools(deps.actions) : undefined;
  const appendedMessages: Anthropic.MessageParam[] = [];
  const texts: string[] = [];
  const drafts: AssistantDraftDTO[] = [];
  let refused = false;

  for (let call = 1; call <= MAX_MODEL_CALLS_PER_TURN; call++) {
    const response = await deps.createMessage({
      model: deps.model,
      max_tokens: MAX_TOKENS,
      output_config: { effort: "low" },
      system: SYSTEM_PROMPT,
      messages: [...history, ...appendedMessages],
      ...(tools ? { tools } : {}),
    });
    await deps.recordUsage(response.model, response.usage);

    // A refused response may hold cut-off tool calls; it is neither acted on nor kept in the history.
    if (response.stop_reason === "refusal") {
      refused = true;
      break;
    }

    // Passed back unchanged, thinking blocks included: the API verifies history continuity.
    appendedMessages.push({ role: "assistant", content: response.content });
    for (const block of response.content) {
      if (block.type === "text" && block.text.trim() !== "") {
        texts.push(block.text);
      }
    }

    const toolUses = response.content.filter((block): block is Anthropic.ToolUseBlock => block.type === "tool_use");
    if (toolUses.length === 0) {
      break;
    }

    // Every tool_use needs a result, all of them in one user message, rejected ones included.
    const truncated = response.stop_reason === "max_tokens";
    const results: Anthropic.ToolResultBlockParam[] = [];
    for (const toolUse of toolUses) {
      results.push(await proposeDraft(deps, toolUse, truncated, drafts));
    }
    appendedMessages.push({ role: "user", content: results });

    if (response.stop_reason !== "tool_use") {
      break;
    }
  }

  return { appendedMessages, text: texts.join("\n\n"), drafts, refused };
}
