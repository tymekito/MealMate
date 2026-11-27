import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/db/database.types";
import { loadIngredientCatalog } from "@/lib/services/ingredient-catalog";
import { loadPlanEntries } from "@/lib/services/meal-plan-repository";
import { buildShoppingList, storedAmountsSchema, storedGapsSchema } from "@/lib/services/shopping-list";
import type { PlanEntry, ShoppingList, ShoppingListDraft } from "@/types";

const LIST_COLUMNS =
  "id, plan_dates, gaps, created_at, shopping_list_items(id, ingredient_id, ingredient_name, amounts, position, checked)";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** None of the chosen days has a planned meal, so there is nothing to build a list from. */
export class NoPlannedMealsError extends Error {
  constructor(dates: string[]) {
    super(`No planned meals for the shopping list: ${dates.join(", ")}`);
    this.name = "NoPlannedMealsError";
  }
}

/*
 * Supabase-backed reads and writes of the shopping list, run on the member's session: RLS limits
 * every query to the member's own list and its items, and a column grant lets them change only
 * `checked`. Functions throw on Supabase errors; presenting them is up to the caller.
 */

/** How many meals the member planned on each day in `[from, to]` (`YYYY-MM-DD`); days without meals are absent. */
export async function countPlanMealsByDate(
  supabase: SupabaseClient<Database>,
  from: string,
  to: string,
): Promise<Map<string, number>> {
  const { data, error } = await supabase
    .from("meal_plan_entries")
    .select("plan_date")
    .gte("plan_date", from)
    .lte("plan_date", to);
  if (error) {
    throw new Error(`Failed to count planned meals: ${error.message}`);
  }

  const counts = new Map<string, number>();
  for (const row of data) {
    counts.set(row.plan_date, (counts.get(row.plan_date) ?? 0) + 1);
  }
  return counts;
}

/**
 * The shopping list for the meals planned on `dates`, built but not saved, with the plan entries it
 * was built from (so a caller can tell which days had meals). `dates` must already be validated with
 * `shoppingInputSchema`. Shared by `createShoppingList` and the chat command's draft preview, so both
 * count the same way.
 */
export async function buildShoppingDraft(
  supabase: SupabaseClient<Database>,
  dates: string[],
): Promise<{ draft: ShoppingListDraft; entries: PlanEntry[] }> {
  const entries = await loadPlanEntries(supabase, dates);
  const catalog = await loadIngredientCatalog(
    supabase,
    entries.flatMap((entry) => entry.recipe?.lines.map((line) => line.ingredientId) ?? []),
  );
  return { draft: buildShoppingList(dates, entries, catalog), entries };
}

/**
 * Builds the member's shopping list from the meals planned on `dates` and saves it in place of
 * their current list, in one transaction. Returns the new list's id and the draft it was saved
 * from. `dates` must already be validated with `shoppingInputSchema` (the chat command reuses this).
 * Throws `NoPlannedMealsError` when none of the days has a meal.
 */
export async function createShoppingList(
  supabase: SupabaseClient<Database>,
  dates: string[],
): Promise<{ id: string; draft: ShoppingListDraft }> {
  const { draft, entries } = await buildShoppingDraft(supabase, dates);
  if (entries.length === 0) {
    throw new NoPlannedMealsError(dates);
  }

  const { data, error } = await supabase.rpc("replace_shopping_list", {
    p_dates: draft.dates,
    p_gaps: draft.gaps.map((gap) => ({ date: gap.date, name: gap.name })),
    p_items: draft.items.map((item) => ({
      ingredient_id: item.ingredientId,
      ingredient_name: item.name,
      amounts: item.amounts.map((amount) => ({
        unit: amount.unit,
        quantity: amount.quantity,
        grams: amount.grams,
        reason: amount.reason,
      })),
    })),
  });
  if (error) {
    throw new Error(`Failed to save shopping list: ${error.message}`);
  }
  return { id: data, draft };
}

/** The member's current shopping list with its items in display order; `null` when they have none. One query. */
export async function getCurrentShoppingList(supabase: SupabaseClient<Database>): Promise<ShoppingList | null> {
  const { data, error } = await supabase
    .from("shopping_lists")
    .select(LIST_COLUMNS)
    .order("position", { referencedTable: "shopping_list_items", ascending: true })
    .maybeSingle();
  if (error) {
    throw new Error(`Failed to load shopping list: ${error.message}`);
  }
  if (data === null) {
    return null;
  }

  const gaps = storedGapsSchema.safeParse(data.gaps);
  if (!gaps.success) {
    throw new Error(`Invalid gaps in shopping list ${data.id}: ${gaps.error.message}`);
  }

  const items = data.shopping_list_items.map((row) => {
    const amounts = storedAmountsSchema.safeParse(row.amounts);
    if (!amounts.success) {
      throw new Error(`Invalid amounts in shopping list item ${row.id}: ${amounts.error.message}`);
    }
    return {
      id: row.id,
      ingredientId: row.ingredient_id,
      name: row.ingredient_name,
      amounts: amounts.data,
      checked: row.checked,
    };
  });

  return { id: data.id, dates: data.plan_dates, gaps: gaps.data, items, createdAt: data.created_at };
}

/** Ticks a list item off (or back on); `false` when it does not exist (any more) or is not the member's. */
export async function setShoppingItemChecked(
  supabase: SupabaseClient<Database>,
  id: string,
  checked: boolean,
): Promise<boolean> {
  // A malformed id cannot match any row; Postgres would reject it as an error instead.
  if (!UUID_PATTERN.test(id)) {
    return false;
  }

  const { data, error } = await supabase.from("shopping_list_items").update({ checked }).eq("id", id).select("id");
  if (error) {
    throw new Error(`Failed to update shopping list item: ${error.message}`);
  }
  return data.length > 0;
}
