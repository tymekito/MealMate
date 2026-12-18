import type Anthropic from "@anthropic-ai/sdk";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { addMealToPlanAction } from "@/lib/assistant/add-meal-to-plan";
import { runAssistantTurn } from "@/lib/assistant/chat";
import { approveDraft, rejectDraft, type ApproveDraftDeps } from "@/lib/assistant/drafts";
import { createAssistantRepository } from "@/lib/assistant/repository";
import { saveTargetFromToday } from "@/lib/services/daily-targets-repository";
import { todayInAppTimeZone } from "@/lib/services/daily-targets";
import { addMealsToPlan, getDayPlan, loadPlanEntries } from "@/lib/services/meal-plan-repository";
import { deleteRecipe, saveRecipe } from "@/lib/services/recipes-repository";
import { formatShortDate } from "@/lib/services/shopping-list";
import { createUserPair, seedIngredientIds, type TestUser } from "@/test/integration/supabase";

/*
 * The `add_meal_to_plan` chat command against the real database (S-07): the model names recipes and
 * days, the draft shows each meal and the day's total against the target, nothing is written until
 * the member approves, and approval adds what the draft showed. Nothing in the database is mocked; the
 * only scripted part is the model (`createMessage`). Drafts come from the real `runAssistantTurn` and
 * the real repository, decisions from the real `approveDraft` / `rejectDraft`.
 *
 * Expected kcal are computed by hand from `supabase/seed.sql` (jajko 143 kcal per 100 g, 60 g a piece;
 * mąka pszenna 364 kcal; mleko 2% 50 kcal, 1 g a millilitre):
 *   Omlet (2 servings): 2 eggs + 100 g flour = 535.6 kcal, 267.8 a serving
 *   Naleśniki (1 serving): 200 ml milk + 1 egg = 185.8 kcal
 *   Owsianka (1 serving): 300 ml milk = 150 kcal
 *   Owsianka z bananem (1 serving): 300 ml milk + 20 g flour = 222.8 kcal
 *   Kurczak b (1 serving, the other member's): 3 eggs = 257.4 kcal
 *
 * Plans use days in 2030, each test its own, so the tests do not depend on each other. The library is
 * the member's own and fixed in `beforeAll`. One file = two sign-ups.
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

/** The model calls `add_meal_to_plan` once with `input`, then ends its turn. */
async function proposeViaModel(user: TestUser, input: unknown) {
  const scripted = [
    response("tool_use", [
      { type: "tool_use", id: "tu_1", name: "add_meal_to_plan", input, caller: { type: "direct" } },
    ]),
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
      actions: [addMealToPlanAction],
      readTools: [],
      context: { supabase: user.supabase, userId: user.userId },
      today: todayInAppTimeZone(),
      model: MODEL,
      webSearchTool: () => ({ type: "test_web_search" }) as unknown as Anthropic.ToolUnion,
    },
    [{ role: "user", content: "Dodaj do planu" }],
  );
}

async function proposeOneDraft(user: TestUser, input: unknown) {
  const result = await proposeViaModel(user, input);
  expect(result.drafts).toHaveLength(1);
  return result.drafts[0];
}

/** What the model is told about a proposal that did not become a draft. */
function toolResultText(result: Awaited<ReturnType<typeof proposeViaModel>>): string {
  const content = result.appendedMessages[1]?.content;
  return Array.isArray(content) ? JSON.stringify(content) : "";
}

function approvalDeps(user: TestUser): ApproveDraftDeps {
  return {
    store: createAssistantRepository(user.supabase).drafts,
    actions: [addMealToPlanAction],
    context: { supabase: user.supabase, userId: user.userId },
  };
}

async function draftRow(user: TestUser, id: string) {
  const { data, error } = await user.supabase.from("assistant_drafts").select().eq("id", id).single();
  if (error) {
    throw new Error(`Draft ${id} not readable: ${error.message}`);
  }
  return data;
}

describe("add_meal_to_plan against the database", () => {
  let a: TestUser;
  let b: TestUser;
  const recipeIds = new Map<string, string>();
  let ids: Record<string, string>;

  beforeAll(async () => {
    ({ a, b } = await createUserPair());
    ids = await seedIngredientIds(a.supabase, ["jajko", "mąka pszenna", "mleko 2%"]);

    async function recipe(
      user: TestUser,
      name: string,
      servings: number,
      lines: [string, number, "g" | "ml" | "piece"][],
    ) {
      const id = await saveRecipe(user.supabase, null, {
        name,
        servings,
        steps: "",
        ingredients: lines.map(([ingredient, quantity, unit]) => ({ ingredientId: ids[ingredient], quantity, unit })),
      });
      recipeIds.set(`${user === a ? "a" : "b"}:${name}`, id);
    }

    await recipe(a, "Omlet", 2, [
      ["jajko", 2, "piece"],
      ["mąka pszenna", 100, "g"],
    ]);
    await recipe(a, "Naleśniki", 1, [
      ["mleko 2%", 200, "ml"],
      ["jajko", 1, "piece"],
    ]);
    await recipe(a, "Owsianka", 1, [["mleko 2%", 300, "ml"]]);
    await recipe(a, "Owsianka z bananem", 1, [
      ["mleko 2%", 300, "ml"],
      ["mąka pszenna", 20, "g"],
    ]);
    await recipe(a, "Zupa pomidorowa", 1, [["jajko", 1, "piece"]]);
    await recipe(a, "Zupa ogórkowa", 1, [["jajko", 1, "piece"]]);
    // The other member's recipes: never matched for a, and their meals never counted in a's days.
    await recipe(b, "Kurczak b", 1, [["jajko", 3, "piece"]]);
    await recipe(b, "Zupa b", 1, [["jajko", 1, "piece"]]);

    await saveTargetFromToday(a.supabase, { kcalTarget: 2000, mealsPerDay: 3 }, "2030-01-01");
    // b plans on the day of the first test: a leak into a's total would show.
    await addMealsToPlan(b.supabase, [
      { date: "2030-01-07", recipeId: recipeIds.get("b:Kurczak b") ?? "", servings: 1 },
    ]);
  });

  const recipeId = (name: string) => recipeIds.get(`a:${name}`) ?? "";

  it("proposes a draft with the meal and the day's total against the target, and writes nothing until the member approves", async () => {
    const day = "2030-01-07";

    const draft = await proposeOneDraft(a, { meals: [{ recipe: "omlet", date: day }] });

    expect(draft.status).toBe("pending");
    // 267.8 kcal for one serving (no servings given); b's meal on the same day is not counted.
    expect(draft.summary).toBe(
      `Dodać do planu 1 posiłek?\n- ${formatShortDate(day)}: Omlet — 1 porcja, 268 kcal\n\nPo dodaniu — ${formatShortDate(day)}: 268 z 2000 kcal`,
    );
    expect((await draftRow(a, draft.id)).status).toBe("pending");
    expect(await loadPlanEntries(a.supabase, [day])).toEqual([]);
  });

  it("adds several meals on approval, exactly as the draft showed, in the order given", async () => {
    const [first, second] = ["2030-02-04", "2030-02-05"];
    const draft = await proposeOneDraft(a, {
      meals: [
        { recipe: "omlet", date: first, servings: 2 },
        { recipe: "naleśniki", date: first },
        { recipe: "owsianka", date: second, servings: 0.5 },
      ],
    });
    // 535.6 + 185.8 = 721.4 on the first day; 0.5 x 150 = 75 on the second.
    expect(draft.summary).toContain("Dodać do planu 3 posiłki?");
    expect(draft.summary).toContain(`Po dodaniu — ${formatShortDate(first)}: 721 z 2000 kcal`);
    expect(draft.summary).toContain(`Po dodaniu — ${formatShortDate(second)}: 75 z 2000 kcal`);
    expect(await loadPlanEntries(a.supabase, [first, second])).toEqual([]);

    const result = await approveDraft(approvalDeps(a), draft.id);

    expect(result).toMatchObject({ ok: true, draft: { status: "applied" } });
    expect((await draftRow(a, draft.id)).result_message).toBe(
      "Dodano do planu: 3 posiłki. Zobaczysz je na stronie Plan.",
    );
    const entries = await loadPlanEntries(a.supabase, [first, second]);
    expect(entries.map((entry) => [entry.date, entry.recipeId, entry.servings])).toEqual([
      [first, recipeId("Omlet"), 2],
      [first, recipeId("Naleśniki"), 1],
      [second, recipeId("Owsianka"), 0.5],
    ]);
    // The plan view counts the day the way the draft did.
    const dayPlan = await getDayPlan(a.supabase, first);
    expect(Math.round(dayPlan.totals.kcal)).toBe(721);
    expect(dayPlan.kcal).toMatchObject({ totalKcal: 721, targetKcal: 2000 });
  });

  it("takes the recipe whose name equals the phrase, and a phrase contained in one name only", async () => {
    const day = "2030-03-04";

    const exact = await proposeOneDraft(a, { meals: [{ recipe: "OWSIANKA", date: day }] });
    const partial = await proposeOneDraft(a, { meals: [{ recipe: "banan", date: day }] });

    // "Owsianka" also appears in "Owsianka z bananem", but the equal name wins.
    expect(exact.summary).toContain(`${formatShortDate(day)}: Owsianka — 1 porcja, 150 kcal`);
    expect(partial.summary).toContain(`${formatShortDate(day)}: Owsianka z bananem — 1 porcja, 223 kcal`);
  });

  it("answers a phrase that fits several recipes with their names for the model and creates no draft", async () => {
    const day = "2030-04-08";

    const result = await proposeViaModel(a, { meals: [{ recipe: "zupa", date: day }] });

    expect(result.drafts).toEqual([]);
    const text = toolResultText(result);
    expect(text).toContain(
      "pasuje do kilku przepisów: Zupa ogórkowa, Zupa pomidorowa. Zapytaj użytkownika, o który chodzi.",
    );
    // Another member's "Zupa b" is not offered.
    expect(text).not.toContain("Zupa b");
    expect(await loadPlanEntries(a.supabase, [day])).toEqual([]);
  });

  it("answers an unknown recipe, and another member's recipe, with an error for the model and creates no draft", async () => {
    const day = "2030-05-06";

    const unknown = await proposeViaModel(a, { meals: [{ recipe: "pizza", date: day }] });
    const foreign = await proposeViaModel(a, { meals: [{ recipe: "kurczak", date: day }] });

    expect(unknown.drafts).toEqual([]);
    expect(toolResultText(unknown)).toContain("Nie ma przepisu pasującego do „pizza”.");
    expect(foreign.drafts).toEqual([]);
    expect(toolResultText(foreign)).toContain("Nie ma przepisu pasującego do „kurczak”.");
  });

  it("rejects the whole command when one of several meals cannot be resolved, naming the problem", async () => {
    const day = "2030-06-10";

    const result = await proposeViaModel(a, {
      meals: [
        { recipe: "omlet", date: day },
        { recipe: "pizza", date: day },
      ],
    });

    expect(result.drafts).toEqual([]);
    expect(toolResultText(result)).toContain("Nie ma przepisu pasującego do „pizza”.");
    expect(await loadPlanEntries(a.supabase, [day])).toEqual([]);
  });

  it("warns about a recipe already planned that day, and still adds it on approval", async () => {
    const day = "2030-07-01";
    await addMealsToPlan(a.supabase, [{ date: day, recipeId: recipeId("Omlet"), servings: 2 }]);

    const draft = await proposeOneDraft(a, { meals: [{ recipe: "omlet", date: day }] });

    expect(draft.summary).toContain(`Uwaga: „Omlet” jest już w planie na ${formatShortDate(day)}.`);
    // 535.6 planned + 267.8 new = 803.4.
    expect(draft.summary).toContain("803 z 2000 kcal");
    await approveDraft(approvalDeps(a), draft.id);
    expect(await loadPlanEntries(a.supabase, [day])).toHaveLength(2);
  });

  it("says there is no target for a member who set none", async () => {
    const day = "2030-08-05";

    const draft = await proposeOneDraft(b, { meals: [{ recipe: "zupa", date: day }] });

    expect(draft.summary).toContain(`Po dodaniu — ${formatShortDate(day)}: 86 kcal (brak celu)`);
  });

  it("saves nothing when the member rejects the draft", async () => {
    const day = "2030-09-02";
    const draft = await proposeOneDraft(a, { meals: [{ recipe: "omlet", date: day }] });

    const rejected = await rejectDraft({ store: approvalDeps(a).store }, draft.id);

    expect(rejected).toMatchObject({ ok: true, draft: { status: "rejected" } });
    expect(await loadPlanEntries(a.supabase, [day])).toEqual([]);
    expect(await approveDraft(approvalDeps(a), draft.id)).toEqual({ ok: false, reason: "not_pending" });
    expect(await loadPlanEntries(a.supabase, [day])).toEqual([]);
  });

  it("fails the approval with a Polish message and adds nothing when the recipe was deleted after the proposal", async () => {
    const day = "2030-10-07";
    await saveRecipe(a.supabase, null, {
      name: "Tymczasowy",
      servings: 1,
      steps: "",
      ingredients: [{ ingredientId: ids.jajko, quantity: 1, unit: "piece" }],
    });
    const { data } = await a.supabase.from("recipes").select("id").eq("name", "Tymczasowy").single();
    const draft = await proposeOneDraft(a, { meals: [{ recipe: "tymczasowy", date: day }] });
    await deleteRecipe(a.supabase, data?.id ?? "");

    const result = await approveDraft(approvalDeps(a), draft.id);

    expect(result).toMatchObject({
      ok: true,
      draft: {
        status: "failed",
        error: "Biblioteka przepisów zmieniła się od propozycji. Nie ma już przepisu „tymczasowy”. Spróbuj ponownie.",
      },
    });
    expect(await loadPlanEntries(a.supabase, [day])).toEqual([]);
  });

  it("answers invalid input with an error for the model and creates no draft", async () => {
    const empty = await proposeViaModel(a, { meals: [] });
    const badDay = await proposeViaModel(a, { meals: [{ recipe: "omlet", date: "2030-02-30" }] });
    const badServings = await proposeViaModel(a, { meals: [{ recipe: "omlet", date: "2030-11-04", servings: 0 }] });

    expect(empty.drafts).toEqual([]);
    expect(toolResultText(empty)).toContain("Podaj co najmniej jeden posiłek.");
    expect(badDay.drafts).toEqual([]);
    expect(toolResultText(badDay)).toContain("Nieprawidłowa data.");
    expect(badServings.drafts).toEqual([]);
    expect(toolResultText(badServings)).toContain("Liczba porcji musi wynosić od 0,5 do 20, co 0,5.");
  });
});
