import type Anthropic from "@anthropic-ai/sdk";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createShoppingListAction } from "@/lib/assistant/create-shopping-list";
import { runAssistantTurn } from "@/lib/assistant/chat";
import { approveDraft, rejectDraft, type ApproveDraftDeps } from "@/lib/assistant/drafts";
import { createAssistantRepository } from "@/lib/assistant/repository";
import { todayInAppTimeZone } from "@/lib/services/daily-targets";
import { shiftDate } from "@/lib/services/meal-plan";
import { addMealToPlan, removeMealFromPlan } from "@/lib/services/meal-plan-repository";
import { deleteRecipe, saveRecipe } from "@/lib/services/recipes-repository";
import { formatShortDate } from "@/lib/services/shopping-list";
import {
  buildShoppingDraft,
  createShoppingList,
  getCurrentShoppingList,
  setShoppingItemChecked,
} from "@/lib/services/shopping-list-repository";
import { createUserPair, seedIngredientIds, uniqueName, type TestUser } from "@/test/integration/supabase";
import type { ShoppingList } from "@/types";

/*
 * The `create_shopping_list` chat command against the real database (S-08): the model proposes the
 * days, the draft shows what the list will cover, nothing is written until the member approves, and
 * approval creates the same list as the `/shopping/new` form. Nothing in the database is mocked; the
 * only scripted part is the model (`createMessage`). Drafts come from the real `runAssistantTurn` and
 * the real repository, decisions from the real `approveDraft` / `rejectDraft`.
 *
 * The member has one current list (`shopping_lists` is unique per member), so one user serves the
 * file and each `it` plans its meals on its own day offset, 0 to 13 days from today (the days the
 * command accepts). Expected quantities are computed by hand from `supabase/seed.sql`: jajko 60 g
 * per piece, 1 g per ml for mleko 2%.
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

/** The model calls `create_shopping_list` once with `input`, then ends its turn. */
async function proposeViaModel(user: TestUser, input: unknown) {
  const scripted = [
    response("tool_use", [
      { type: "tool_use", id: "tu_1", name: "create_shopping_list", input, caller: { type: "direct" } },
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
      actions: [createShoppingListAction],
      readTools: [],
      context: { supabase: user.supabase, userId: user.userId },
      today: todayInAppTimeZone(),
      model: MODEL,
      webSearchTool: () => ({ type: "test_web_search" }) as unknown as Anthropic.ToolUnion,
    },
    [{ role: "user", content: "Zrób listę zakupów" }],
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
    actions: [createShoppingListAction],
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

describe("create_shopping_list against the database", () => {
  let a: TestUser;
  // Another member with meals on every day of the command's window and a list of their own: nothing
  // of theirs may show up in a's drafts or lists, and approving a's drafts must not touch theirs.
  let b: TestUser;
  let bList: ShoppingList | null;
  let omelette: string;
  let pancakes: string;
  const today = todayInAppTimeZone();
  // The clock stands still from here on, so a run that crosses midnight cannot move "today" under the
  // test (the action reads the clock itself). Only `Date` is faked: timers and the network stay real.
  vi.useFakeTimers({ toFake: ["Date"] });

  afterAll(() => {
    vi.useRealTimers();
  });

  /** The day `offset` days from today (0 to 13 are inside the command's window). */
  const day = (offset: number) => shiftDate(today, offset);

  beforeAll(async () => {
    ({ a, b } = await createUserPair());
    const ids = await seedIngredientIds(a.supabase, ["jajko", "mąka pszenna", "mleko 2%", "olej rzepakowy"]);
    // Two servings: 2 eggs and 100 g flour.
    omelette = await saveRecipe(a.supabase, null, {
      name: uniqueName("Omlet"),
      servings: 2,
      steps: "",
      ingredients: [
        { ingredientId: ids.jajko, quantity: 2, unit: "piece" },
        { ingredientId: ids["mąka pszenna"], quantity: 100, unit: "g" },
      ],
    });
    // One serving: 200 ml milk and 1 egg.
    pancakes = await saveRecipe(a.supabase, null, {
      name: uniqueName("Naleśniki"),
      servings: 1,
      steps: "",
      ingredients: [
        { ingredientId: ids["mleko 2%"], quantity: 200, unit: "ml" },
        { ingredientId: ids.jajko, quantity: 1, unit: "piece" },
      ],
    });

    // b's recipe uses an ingredient none of a's recipes use, so any leak adds an item to a's lists.
    const bRecipe = await saveRecipe(b.supabase, null, {
      name: uniqueName("Smazone b"),
      servings: 1,
      steps: "",
      ingredients: [{ ingredientId: ids["olej rzepakowy"], quantity: 50, unit: "ml" }],
    });
    for (let offset = 0; offset <= 11; offset++) {
      await addMealToPlan(b.supabase, { date: day(offset), recipeId: bRecipe, servings: 1 });
    }
    await createShoppingList(b.supabase, [day(0), day(1)]);
    bList = await getCurrentShoppingList(b.supabase);
  });

  /** One omelette (both servings) on `first` and one pancake serving on `second`: three items. */
  async function planTwoDays(first: string, second: string) {
    await addMealToPlan(a.supabase, { date: first, recipeId: omelette, servings: 2 });
    await addMealToPlan(a.supabase, { date: second, recipeId: pancakes, servings: 1 });
  }

  it("proposes a draft with the days and the item count and creates no list until the member approves", async () => {
    const [first, second] = [day(0), day(1)];
    await planTwoDays(first, second);
    const before = await getCurrentShoppingList(a.supabase);

    const draft = await proposeOneDraft(a, { dates: [second, first] });

    expect(draft.status).toBe("pending");
    expect(draft.summary).toContain("Utworzyć listę zakupów na 2 dni?");
    expect(draft.summary).toContain(`- Dziś, ${formatShortDate(first)} — 1 posiłek`);
    expect(draft.summary).toContain(`- Jutro, ${formatShortDate(second)} — 1 posiłek`);
    // jajko, mąka pszenna, mleko 2%.
    expect(draft.summary).toContain("Na liście: 3 pozycje.");
    expect((await draftRow(a, draft.id)).status).toBe("pending");
    expect((await getCurrentShoppingList(a.supabase))?.id).toBe(before?.id);
  });

  it("creates on approval the same list as the form, with the hand-computed quantities", async () => {
    const [first, second] = [day(2), day(3)];
    await planTwoDays(first, second);
    const draft = await proposeOneDraft(a, { dates: [first, second] });

    const result = await approveDraft(approvalDeps(a), draft.id);

    expect(result).toMatchObject({ ok: true, draft: { status: "applied" } });
    expect((await draftRow(a, draft.id)).result_message).toBe(
      "Utworzono listę zakupów: 3 pozycje na 2 dni. Znajdziesz ją na stronie Zakupy.",
    );
    const list = await getCurrentShoppingList(a.supabase);
    expect(list?.dates).toEqual([first, second]);
    // 2 eggs (omelette) + 1 egg (pancakes) = 3 pieces = 180 g.
    expect(list?.items.map((item) => [item.name, item.amounts, item.checked])).toEqual([
      ["jajko", [{ unit: "piece", quantity: 3, grams: 180, reason: null }], false],
      ["mąka pszenna", [{ unit: "g", quantity: 100, grams: 100, reason: null }], false],
      ["mleko 2%", [{ unit: "ml", quantity: 200, grams: 200, reason: null }], false],
    ]);
    expect(await getCurrentShoppingList(b.supabase)).toEqual(bList);
    // The form's code path builds the very same items.
    const { draft: formDraft } = await buildShoppingDraft(a.supabase, [first, second]);
    expect(list?.items.map((item) => [item.name, item.amounts])).toEqual(
      formDraft.items.map((item) => [item.name, item.amounts]),
    );
  });

  it("warns about the list it replaces, with its progress, and approval replaces it and clears the ticks", async () => {
    const [old, next] = [day(4), day(5)];
    await addMealToPlan(a.supabase, { date: old, recipeId: omelette, servings: 2 });
    await addMealToPlan(a.supabase, { date: next, recipeId: pancakes, servings: 1 });
    await createShoppingList(a.supabase, [old]);
    const current = await getCurrentShoppingList(a.supabase);
    await setShoppingItemChecked(a.supabase, current?.items[0].id ?? "", true);
    await setShoppingItemChecked(a.supabase, current?.items[1].id ?? "", true);

    const draft = await proposeOneDraft(a, { dates: [next] });

    expect(draft.summary).toContain("Uwaga: zastąpi Twoją obecną listę (2 z 2 pozycji odhaczone).");
    expect((await getCurrentShoppingList(a.supabase))?.id).toBe(current?.id);

    await approveDraft(approvalDeps(a), draft.id);

    const replaced = await getCurrentShoppingList(a.supabase);
    expect(replaced?.id).not.toBe(current?.id);
    expect(replaced?.dates).toEqual([next]);
    expect(replaced?.items.map((item) => item.name)).toEqual(["jajko", "mleko 2%"]);
    expect(replaced?.items.every((item) => !item.checked)).toBe(true);
    expect(await getCurrentShoppingList(b.supabase)).toEqual(bList);
  });

  it("marks a day without meals as skipped and builds the list from the other days", async () => {
    const [withMeal, empty] = [day(6), day(7)];
    await addMealToPlan(a.supabase, { date: withMeal, recipeId: pancakes, servings: 1 });

    const draft = await proposeOneDraft(a, { dates: [withMeal, empty] });

    expect(draft.summary).toContain("Utworzyć listę zakupów na 2 dni?");
    expect(draft.summary).toContain(`- ${formatShortDate(withMeal)} — 1 posiłek\n`);
    expect(draft.summary).toContain(`- ${formatShortDate(empty)} — brak posiłków (pominięty)`);
    expect(draft.summary).toContain("Na liście: 2 pozycje.");

    await approveDraft(approvalDeps(a), draft.id);

    const list = await getCurrentShoppingList(a.supabase);
    expect(list?.items.map((item) => item.name)).toEqual(["jajko", "mleko 2%"]);
  });

  it("answers days without any meal with the reason for the model and creates no draft", async () => {
    const before = await getCurrentShoppingList(a.supabase);

    const result = await proposeViaModel(a, { dates: [day(8), day(9)] });

    expect(result.drafts).toEqual([]);
    expect(toolResultText(result)).toContain("W wybranych dniach nie ma zaplanowanych posiłków.");
    expect((await getCurrentShoppingList(a.supabase))?.id).toBe(before?.id);
  });

  it("answers days whose meals all lost their recipe with the reason for the model and creates no draft", async () => {
    const orphaned = day(12);
    const ids = await seedIngredientIds(a.supabase, ["jajko"]);
    const recipeId = await saveRecipe(a.supabase, null, {
      name: uniqueName("Przepis do usuniecia"),
      servings: 1,
      steps: "",
      ingredients: [{ ingredientId: ids.jajko, quantity: 1, unit: "piece" }],
    });
    await addMealToPlan(a.supabase, { date: orphaned, recipeId, servings: 1 });
    await deleteRecipe(a.supabase, recipeId);
    const before = await getCurrentShoppingList(a.supabase);

    const result = await proposeViaModel(a, { dates: [orphaned] });

    expect(result.drafts).toEqual([]);
    expect(toolResultText(result)).toContain("pochodzą z usuniętych przepisów");
    expect((await getCurrentShoppingList(a.supabase))?.id).toBe(before?.id);
  });

  it("fails the approval with a Polish message when the plan was emptied after the proposal, and keeps the current list", async () => {
    const planned = day(13);
    const { id: mealId } = await addMealToPlan(a.supabase, { date: planned, recipeId: pancakes, servings: 1 });
    const draft = await proposeOneDraft(a, { dates: [planned] });
    const before = await getCurrentShoppingList(a.supabase);
    await removeMealFromPlan(a.supabase, mealId);

    const result = await approveDraft(approvalDeps(a), draft.id);

    expect(result).toMatchObject({
      ok: true,
      draft: { status: "failed", error: "W wybranych dniach nie ma już zaplanowanych posiłków." },
    });
    expect((await getCurrentShoppingList(a.supabase))?.id).toBe(before?.id);
  });

  it("answers a day outside today to today + 13, and invalid input, with an error for the model and no draft", async () => {
    const yesterday = await proposeViaModel(a, { dates: [day(-1)] });
    expect(yesterday.drafts).toEqual([]);
    expect(toolResultText(yesterday)).toContain(`do ${day(13)}, a ${day(-1)} jest poza tym zakresem.`);

    const tooFar = await proposeViaModel(a, { dates: [day(14)] });
    expect(tooFar.drafts).toEqual([]);
    expect(toolResultText(tooFar)).toContain(`a ${day(14)} jest poza tym zakresem.`);

    const empty = await proposeViaModel(a, { dates: [] });
    expect(empty.drafts).toEqual([]);
    expect(toolResultText(empty)).toContain("Zaznacz co najmniej jeden dzień.");
  });

  it("leaves the current list alone when the member rejects the draft", async () => {
    const [first, second] = [day(10), day(11)];
    await planTwoDays(first, second);
    const before = await getCurrentShoppingList(a.supabase);
    const draft = await proposeOneDraft(a, { dates: [first, second] });

    const rejected = await rejectDraft({ store: approvalDeps(a).store }, draft.id);

    expect(rejected).toMatchObject({ ok: true, draft: { status: "rejected" } });
    expect((await getCurrentShoppingList(a.supabase))?.id).toBe(before?.id);
    expect(await approveDraft(approvalDeps(a), draft.id)).toEqual({ ok: false, reason: "not_pending" });
    expect((await getCurrentShoppingList(a.supabase))?.id).toBe(before?.id);
  });
});
