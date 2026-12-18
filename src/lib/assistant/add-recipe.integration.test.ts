import type Anthropic from "@anthropic-ai/sdk";
import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/database.types";
import { addRecipeAction } from "@/lib/assistant/add-recipe";
import { runAssistantTurn } from "@/lib/assistant/chat";
import { approveDraft, rejectDraft, type ApproveDraftDeps } from "@/lib/assistant/drafts";
import { findIngredientsTool } from "@/lib/assistant/find-ingredients";
import { createAssistantRepository } from "@/lib/assistant/repository";
import { todayInAppTimeZone } from "@/lib/services/daily-targets";
import { getRecipe, saveRecipe } from "@/lib/services/recipes-repository";
import { createUserPair, seedIngredientIds, uniqueName } from "@/test/integration/supabase";

/*
 * The `add_recipe` chat command against the real database (S-05): the model proposes a recipe, the
 * draft shows what will be saved (macros included), nothing is written until the member approves, and
 * approval saves what the draft showed. Nothing in the database is mocked; the only scripted part is
 * the model (`createMessage`). Drafts come from the real `runAssistantTurn` and the real repository,
 * decisions from the real `approveDraft` / `rejectDraft`.
 *
 * Expected macros are computed by hand from `supabase/seed.sql` (jajko 143 kcal, 60 g per piece;
 * mąka pszenna 364 kcal; mleko 2% 50 kcal, generic 1 g per ml): 2 jajka + 100 g mąki + 200 ml mleka =
 * 635,6 kcal in total, 317,8 per serving of 2.
 *
 * Each `it` uses run-unique names, so tests do not depend on each other. One file = two sign-ups.
 */

interface TestUser {
  supabase: SupabaseClient<Database>;
  userId: string;
}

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

/** The model calls `add_recipe` once with `input`, then ends its turn. */
async function proposeViaModel(user: TestUser, input: unknown) {
  const scripted = [
    response("tool_use", [{ type: "tool_use", id: "tu_1", name: "add_recipe", input, caller: { type: "direct" } }]),
    response("end_turn", [{ type: "text", text: "Gotowe.", citations: null }]),
  ];
  let next = 0;
  const repository = createAssistantRepository(user.supabase);
  return runAssistantTurn(
    {
      createMessage: vi.fn((_params: Anthropic.MessageCreateParamsNonStreaming) => {
        const message = scripted[Math.min(next, scripted.length - 1)];
        next += 1;
        return Promise.resolve(message);
      }),
      createDraft: (draft) => repository.createDraft(draft),
      recordUsage: vi.fn((_model: string, _usage: Anthropic.Usage) => Promise.resolve()),
      actions: [addRecipeAction],
      readTools: [],
      context: { supabase: user.supabase, userId: user.userId },
      today: todayInAppTimeZone(),
      model: MODEL,
      webSearchTool: () => ({ type: "test_web_search" }) as unknown as Anthropic.ToolUnion,
    },
    [{ role: "user", content: "Dodaj przepis" }],
  );
}

async function proposeOneDraft(user: TestUser, input: unknown) {
  const result = await proposeViaModel(user, input);
  expect(result.drafts).toHaveLength(1);
  return result.drafts[0];
}

function approvalDeps(user: TestUser): ApproveDraftDeps {
  return {
    store: createAssistantRepository(user.supabase).drafts,
    actions: [addRecipeAction],
    context: { supabase: user.supabase, userId: user.userId },
  };
}

async function recipesNamed(user: TestUser, name: string) {
  const { data, error } = await user.supabase.from("recipes").select("id, name, servings, steps").eq("name", name);
  if (error) {
    throw new Error(`Recipe lookup failed: ${error.message}`);
  }
  return data;
}

async function ingredientsNamed(user: TestUser, name: string) {
  const { data, error } = await user.supabase.from("ingredients").select("id, name, kcal_per_100g").ilike("name", name);
  if (error) {
    throw new Error(`Ingredient lookup failed: ${error.message}`);
  }
  return data;
}

async function draftRow(user: TestUser, id: string) {
  const { data, error } = await user.supabase.from("assistant_drafts").select().eq("id", id).single();
  if (error) {
    throw new Error(`Draft ${id} not readable: ${error.message}`);
  }
  return data;
}

function ownRecipe(name: string, ingredientId: string) {
  return {
    name,
    servings: 1,
    steps: "",
    ingredients: [{ ingredientId, quantity: 1, unit: "piece" as const }],
  };
}

describe("add_recipe against the database", () => {
  let a: TestUser;
  let b: TestUser;
  let egg: string;

  beforeAll(async () => {
    ({ a, b } = await createUserPair());
    egg = (await seedIngredientIds(a.supabase, ["jajko"])).jajko;
  });

  function oatmeal(name: string) {
    return {
      name,
      servings: 2,
      steps: "Wymieszać.\nUsmażyć.",
      // The member's wording differs from the catalog's in case: the match is case-insensitive.
      ingredients: [
        { name: "Jajko", quantity: 2, unit: "piece" },
        { name: "Mąka pszenna", quantity: 100, unit: "g" },
        { name: "mleko 2%", quantity: 200, unit: "ml" },
      ],
    };
  }

  it("proposes a draft with the macros and writes nothing until the member approves", async () => {
    const name = uniqueName("Owsianka proposed");

    const draft = await proposeOneDraft(a, oatmeal(name));

    expect(draft.status).toBe("pending");
    expect(draft.summary).toContain(`Dodać przepis „${name}” (2 porcje)?`);
    expect(draft.summary).toContain("- 2 szt. jajko\n- 100 g mąka pszenna\n- 200 ml mleko 2%");
    expect(draft.summary).toContain("Kroki:\nWymieszać.\nUsmażyć.");
    expect(draft.summary).toContain("Makro łącznie: 636 kcal · B 32,0 g · T 16,9 g · W 86,7 g");
    expect(draft.summary).toContain("Na porcję: 318 kcal · B 16,0 g · T 8,4 g · W 43,4 g");
    expect(draft.summary).not.toContain("Nie wliczono");
    expect(draft.summary).not.toContain("Masz już");
    expect((await draftRow(a, draft.id)).status).toBe("pending");
    expect(await recipesNamed(a, name)).toEqual([]);
  });

  it("saves on approval exactly what the draft showed, with the lines in order", async () => {
    const name = uniqueName("Owsianka approved");
    const draft = await proposeOneDraft(a, oatmeal(name));
    expect(await recipesNamed(a, name)).toEqual([]);

    const result = await approveDraft(approvalDeps(a), draft.id);

    expect(result).toMatchObject({ ok: true, draft: { status: "applied" } });
    const stored = await draftRow(a, draft.id);
    expect(stored.result_message).toBe(`Dodano przepis „${name}” (318 kcal na porcję).`);
    const recipes = await recipesNamed(a, name);
    expect(recipes).toHaveLength(1);
    expect(recipes[0]).toMatchObject({ servings: 2, steps: "Wymieszać.\nUsmażyć." });
    const saved = await getRecipe(a.supabase, recipes[0].id);
    expect(saved?.ingredients.map((line) => [line.ingredientName, line.quantity, line.unit])).toEqual([
      ["jajko", 2, "piece"],
      ["mąka pszenna", 100, "g"],
      ["mleko 2%", 200, "ml"],
    ]);
    expect(saved?.summary.complete).toBe(true);
    expect(saved?.summary.perServing.kcal).toBeCloseTo(317.8, 1);
  });

  it("flags a new ingredient, adds it to the catalog once without nutrition values, and says the macros are incomplete", async () => {
    const exotic = uniqueName("Egzotyk");
    const name = uniqueName("Przepis z nowym skladnikiem");
    const input = {
      name,
      servings: 1,
      ingredients: [
        { name: "mąka pszenna", quantity: 100, unit: "g" },
        { name: exotic, quantity: 1, unit: "tsp" },
      ],
    };

    const draft = await proposeOneDraft(a, input);

    expect(draft.summary).toContain(`- 1 łyżeczka ${exotic} (nowy składnik)`);
    expect(draft.summary).toContain(`Nie wliczono do makro: ${exotic} (nowy składnik, brak wartości odżywczych).`);
    expect(draft.summary).not.toContain("Kroki:");
    // A proposal does not touch the catalog.
    expect(await ingredientsNamed(a, exotic)).toEqual([]);

    const result = await approveDraft(approvalDeps(a), draft.id);

    expect(result).toMatchObject({ ok: true, draft: { status: "applied" } });
    expect((await draftRow(a, draft.id)).result_message).toBe(
      `Dodano przepis „${name}”. Makro jest niepełne — nie wszystkie składniki mają wartości odżywcze w katalogu.`,
    );
    const added = await ingredientsNamed(a, exotic);
    expect(added).toHaveLength(1);
    expect(added[0].kcal_per_100g).toBeNull();

    // The same ingredient typed in capitals is the catalog's ingredient, not a second one.
    const again = await proposeOneDraft(a, {
      name: uniqueName("Drugi z nowym skladnikiem"),
      servings: 1,
      ingredients: [{ name: exotic.toUpperCase(), quantity: 1, unit: "tsp" }],
    });
    // Shown under the catalog's own wording, not the capitals the member typed.
    expect(again.summary).toContain(`- 1 łyżeczka ${exotic}\n`);
    expect(again.summary).not.toContain("(nowy składnik)");
    await approveDraft(approvalDeps(a), again.id);
    expect(await ingredientsNamed(a, exotic)).toHaveLength(1);
  });

  it("looks the ingredients up first: the draft uses the catalog's name, flags the unknown one, and the model gets the card's text", async () => {
    const unknown = uniqueName("Kardamon");
    const name = uniqueName("Przepis z wyszukiwaniem");
    const scripted = [
      response("tool_use", [
        {
          type: "tool_use",
          id: "tu_1",
          name: "find_ingredients",
          input: { names: ["MĄKA PSZENNA", unknown] },
          caller: { type: "direct" },
        },
      ]),
      response("tool_use", [
        {
          type: "tool_use",
          id: "tu_2",
          name: "add_recipe",
          // The catalog's own name for the first line, the unknown one as it is.
          input: {
            name,
            servings: 1,
            ingredients: [
              { name: "mąka pszenna", quantity: 100, unit: "g" },
              { name: unknown, quantity: 1, unit: "tsp" },
            ],
          },
          caller: { type: "direct" },
        },
      ]),
      response("end_turn", [{ type: "text", text: "Szkic gotowy.", citations: null }]),
    ];
    let next = 0;
    const createMessage = vi.fn((_params: Anthropic.MessageCreateParamsNonStreaming) => {
      const message = scripted[Math.min(next, scripted.length - 1)];
      next += 1;
      return Promise.resolve(message);
    });
    const repository = createAssistantRepository(a.supabase);

    const result = await runAssistantTurn(
      {
        createMessage,
        createDraft: (draft) => repository.createDraft(draft),
        recordUsage: vi.fn((_model: string, _usage: Anthropic.Usage) => Promise.resolve()),
        actions: [addRecipeAction],
        readTools: [findIngredientsTool],
        context: { supabase: a.supabase, userId: a.userId },
        today: todayInAppTimeZone(),
        model: MODEL,
        webSearchTool: () => ({ type: "test_web_search" }) as unknown as Anthropic.ToolUnion,
      },
      [{ role: "user", content: "Dodaj przepis z mąką i kardamonem" }],
    );

    expect(createMessage).toHaveBeenCalledTimes(3);
    expect(result.drafts).toHaveLength(1);
    const draft = result.drafts[0];
    // The card: the catalog's name without a flag, the unknown ingredient flagged and left out of the macros.
    expect(draft.summary).toContain(`- 100 g mąka pszenna\n- 1 łyżeczka ${unknown} (nowy składnik)`);
    expect(draft.summary).not.toContain("mąka pszenna (nowy składnik)");
    expect(draft.summary).toContain(`Nie wliczono do makro: ${unknown} (nowy składnik, brak wartości odżywczych).`);

    // The model's two tool results: the lookup answer, then the draft's text with the card's content.
    const results = result.appendedMessages.flatMap((message) =>
      message.role === "user" && Array.isArray(message.content)
        ? message.content.flatMap((block) =>
            block.type === "tool_result" && typeof block.content === "string" ? [block.content] : [],
          )
        : [],
    );
    expect(results).toHaveLength(2);
    expect(results[0].split("\n")).toEqual([
      "MĄKA PSZENNA → w katalogu: „mąka pszenna” — użyj tej nazwy",
      `${unknown} → brak w katalogu — zostanie zapisany jako nowy składnik bez wartości odżywczych`,
    ]);
    expect(results[1]).toContain(
      `Szkic ${draft.id} czeka na zatwierdzenie przez użytkownika; nic jeszcze nie zapisano.`,
    );
    expect(results[1]).toContain(`Tak wygląda szkic, który zobaczy użytkownik:\n${draft.summary}`);
    // Neither the lookup nor the proposal touched the catalog.
    expect(await ingredientsNamed(a, unknown)).toEqual([]);

    const approved = await approveDraft(approvalDeps(a), draft.id);

    expect(approved).toMatchObject({ ok: true, draft: { status: "applied" } });
    const message = (await draftRow(a, draft.id)).result_message;
    expect(message).toBe(
      `Dodano przepis „${name}”. Makro jest niepełne — nie wszystkie składniki mają wartości odżywcze w katalogu.`,
    );
    expect(message).not.toContain("uzupełnij");
  });

  it("explains a catalog ingredient that cannot be counted without dropping its line", async () => {
    const draft = await proposeOneDraft(a, {
      name: uniqueName("Przepis bez przelicznika"),
      servings: 1,
      ingredients: [
        { name: "jajko", quantity: 2, unit: "piece" },
        { name: "przyprawa domowa", quantity: 1, unit: "tsp" },
        { name: "mąka pszenna", quantity: 1, unit: "piece" },
      ],
    });

    expect(draft.summary).toContain("- 1 łyżeczka przyprawa domowa");
    expect(draft.summary).toContain("- 1 szt. mąka pszenna");
    expect(draft.summary).toContain(
      "Nie wliczono do makro: przyprawa domowa (brak wartości odżywczych), mąka pszenna (brak przelicznika dla tej jednostki).",
    );
    expect(draft.summary).toContain("Makro łącznie: 172 kcal");
  });

  it("warns about a recipe with the same name, but still saves it on approval; another member's recipe does not count", async () => {
    const name = uniqueName("Duplikat");
    await saveRecipe(a.supabase, null, ownRecipe(name, egg));
    const input = { ...oatmeal(name.toUpperCase()), steps: undefined };

    const draft = await proposeOneDraft(a, input);

    expect(draft.summary.endsWith("\n\nMasz już przepis o tej nazwie.")).toBe(true);
    await approveDraft(approvalDeps(a), draft.id);
    expect(await recipesNamed(a, name)).toHaveLength(1);
    expect(await recipesNamed(a, name.toUpperCase())).toHaveLength(1);

    const forB = await proposeOneDraft(b, input);
    expect(forB.summary).not.toContain("Masz już");
  });

  it("saves nothing when the member rejects the draft", async () => {
    const name = uniqueName("Owsianka rejected");
    const draft = await proposeOneDraft(a, oatmeal(name));

    const rejected = await rejectDraft({ store: approvalDeps(a).store }, draft.id);

    expect(rejected).toMatchObject({ ok: true, draft: { status: "rejected" } });
    expect(await recipesNamed(a, name)).toEqual([]);
    expect(await approveDraft(approvalDeps(a), draft.id)).toEqual({ ok: false, reason: "not_pending" });
    expect(await recipesNamed(a, name)).toEqual([]);
  });

  it("answers invalid input with an error for the model and creates no draft", async () => {
    const name = uniqueName("Owsianka invalid");

    const result = await proposeViaModel(a, { ...oatmeal(name), servings: 0 });

    expect(result.drafts).toEqual([]);
    const content = result.appendedMessages[1]?.content;
    expect(Array.isArray(content) ? JSON.stringify(content) : "").toContain("Liczba porcji musi wynosić od 1 do 50.");
    expect(await recipesNamed(a, name)).toEqual([]);
  });
});
