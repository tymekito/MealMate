import type Anthropic from "@anthropic-ai/sdk";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { runAssistantTurn } from "@/lib/assistant/chat";
import type { ReadToolModel } from "@/lib/assistant/actions";
import { findIngredientsTool } from "@/lib/assistant/find-ingredients";
import { createAssistantRepository } from "@/lib/assistant/repository";
import { todayInAppTimeZone } from "@/lib/services/daily-targets";
import { SEED_INGREDIENTS } from "@/test/fixtures/seed-catalog";
import { createSignedInClient, uniqueName, type TestUser } from "@/test/integration/supabase";

/*
 * The chat tool `find_ingredients` against the real database (the catalog of `supabase/seed.sql`): it
 * answers, for each name the model intends to use, what the catalog holds under the member's session
 * (RLS), and it writes nothing: no row appears in `ingredients` for the names it was asked about (counted by name: other test files add catalog
 * rows at the same time, so the table's total cannot be compared).
 * Nothing in the database is mocked; the scripted part of the chat test is the model (`createMessage`).
 *
 * The seed names are fixed (`SEED_INGREDIENTS`). Phrases for the "several" case use a run-unique
 * prefix on two ingredients the test adds first (the member may add catalog names, the same way a
 * saved recipe does), so other tests' catalog rows cannot change the outcome. One file = one sign-up.
 */

const MODEL = "test-gateway/claude-haiku";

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

/** How many catalog rows have exactly one of `names`. */
async function ingredientCount(user: TestUser, names: string[]): Promise<number> {
  const { count, error } = await user.supabase
    .from("ingredients")
    .select("id", { count: "exact", head: true })
    .in("name", names);
  if (error) {
    throw new Error(`Ingredient count failed: ${error.message}`);
  }
  return count ?? 0;
}

describe("find_ingredients against the database", () => {
  let a: TestUser;
  /** Two catalog names sharing a run-unique stem: the stem alone fits both. */
  let stem: string;
  /** A run-unique stem of a third catalog name, "<kasza> jaglana": the one entry its phrases fit. */
  let kasza: string;

  const ctx = () => ({ supabase: a.supabase, userId: a.userId, memberUrls: [], model: {} as ReadToolModel });

  beforeAll(async () => {
    a = await createSignedInClient();
    stem = uniqueName("Twaróg");
    kasza = uniqueName("Kasza");
    const { error } = await a.supabase
      .from("ingredients")
      .insert([{ name: `${stem} biały` }, { name: `${stem} chudy` }, { name: `${kasza} jaglana` }]);
    if (error) {
      throw new Error(`Adding the test ingredients failed: ${error.message}`);
    }
  });

  it("reads the seed catalog under the member's session: found, ambiguous and none, and writes nothing", async () => {
    const seedName = SEED_INGREDIENTS[0].name;
    const unknown = uniqueName("Kardamon");
    const asked = [seedName, "cukier", unknown, `${stem} biały`, `${stem} chudy`, `${kasza} jaglana`];
    const before = await ingredientCount(a, asked);

    const result = await findIngredientsTool.run(
      { names: [seedName.toUpperCase(), "cukier biały", stem, unknown] },
      ctx(),
    );

    expect(result.split("\n")).toEqual([
      `${seedName.toUpperCase()} → w katalogu: „${seedName}” — użyj tej nazwy`,
      // A more specific phrase than the catalog's "cukier" is only similar: the member is asked, nothing is swapped.
      "cukier biały → podobne w katalogu: „cukier” — zapytaj użytkownika, czy chodzi o któryś z nich; jeśli nie, zapisze się jako nowy składnik — jego makro policzy narzędzie calculate_ingredient_macros (po tym, jak użytkownik potwierdzi nowy składnik)",
      `${stem} → pasuje kilka: ${stem} biały, ${stem} chudy — zapytaj użytkownika, którego użyć; nie wybieraj sam`,
      `${unknown} → brak w katalogu — zostanie zapisany jako nowy składnik; jego makro policz narzędziem calculate_ingredient_macros`,
    ]);
    expect(before).toBe(asked.length - 1);
    expect(await ingredientCount(a, asked)).toBe(before);
  });

  it("finds a phrase shorter than the catalog name, and only calls a longer one that contains it similar", async () => {
    const result = await findIngredientsTool.run({ names: [kasza, `${kasza} jaglana typ 2`] }, ctx());

    expect(result.split("\n")).toEqual([
      // Added without nutrition values, so the model is told to count them.
      `${kasza} → w katalogu: „${kasza} jaglana” (bez wartości odżywczych) — użyj tej nazwy i policz makro narzędziem calculate_ingredient_macros`,
      `${kasza} jaglana typ 2 → podobne w katalogu: „${kasza} jaglana” — zapytaj użytkownika, czy chodzi o któryś z nich; jeśli nie, zapisze się jako nowy składnik — jego makro policzy narzędzie calculate_ingredient_macros (po tym, jak użytkownik potwierdzi nowy składnik)`,
    ]);
  });

  it("runs through the chat loop with the member's session and hands the model the answer, with no draft", async () => {
    const unknown = uniqueName("Szafran");
    const asked = ["jajko", unknown];
    const before = await ingredientCount(a, asked);
    const scripted = [
      response("tool_use", [
        {
          type: "tool_use",
          id: "tu_1",
          name: "find_ingredients",
          input: { names: ["jajko", unknown] },
          caller: { type: "direct" },
        },
      ]),
      response("end_turn", [{ type: "text", text: "Sprawdziłem katalog.", citations: null }]),
    ];
    let next = 0;
    const repository = createAssistantRepository(a.supabase);

    const result = await runAssistantTurn(
      {
        createMessage: vi.fn((_params: Anthropic.MessageCreateParamsNonStreaming) => {
          const message = scripted[Math.min(next, scripted.length - 1)];
          next += 1;
          return Promise.resolve(message);
        }),
        createDraft: (draft) => repository.createDraft(draft),
        recordUsage: vi.fn((_model: string, _usage: Anthropic.Usage) => Promise.resolve()),
        actions: [],
        readTools: [findIngredientsTool],
        context: { supabase: a.supabase, userId: a.userId },
        today: todayInAppTimeZone(),
        model: MODEL,
        webSearchTool: () => ({ type: "test_web_search" }) as unknown as Anthropic.ToolUnion,
      },
      [{ role: "user", content: "Dodaj przepis z jajkiem i szafranem" }],
    );

    const toolResultMessage = result.appendedMessages[1];
    const blocks = Array.isArray(toolResultMessage.content) ? toolResultMessage.content : [];
    expect(blocks).toEqual([
      {
        type: "tool_result",
        tool_use_id: "tu_1",
        content: [
          "jajko → w katalogu: „jajko” — użyj tej nazwy",
          `${unknown} → brak w katalogu — zostanie zapisany jako nowy składnik; jego makro policz narzędziem calculate_ingredient_macros`,
        ].join("\n"),
      },
    ]);
    expect(result.drafts).toEqual([]);
    expect(before).toBe(1);
    expect(await ingredientCount(a, asked)).toBe(before);
  });
});
