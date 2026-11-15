import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/db/database.types";
import { getTargetForDate } from "@/lib/services/daily-targets-repository";
import { loadIngredientCatalog } from "@/lib/services/ingredient-catalog";
import { summarizeDay, summarizePlanMeal, type MealPlanInput } from "@/lib/services/meal-plan";
import type { DayPlan, PlanEntry } from "@/types";

const ENTRY_COLUMNS =
  "id, plan_date, servings, recipe_id, recipe_name, recipes(name, servings, recipe_ingredients(ingredient_id, quantity, unit, position))";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Most days one `loadPlanEntries` call may read (a month, e.g. a shopping list range in S-04). */
export const PLAN_DATES_MAX = 31;

/** The recipe does not exist or belongs to another member; the two cases are deliberately the same. */
export class PlanRecipeNotFoundError extends Error {
  constructor(recipeId: string) {
    super(`Recipe not found for the plan: ${recipeId}`);
    this.name = "PlanRecipeNotFoundError";
  }
}

/*
 * Supabase-backed reads and writes of the meal plan, run on the member's session: RLS limits every
 * query to the member's own entries (and lets them plan only their own recipes), and `user_id`
 * defaults to `auth.uid()` on insert. Functions throw on Supabase errors; presenting them is up to
 * the caller.
 */

/**
 * The member's plan entries for the given days (`YYYY-MM-DD`), ordered by day and then in the order
 * they were added, each with its recipe's servings and lines in recipe order (`recipe: null` for a
 * deleted recipe). One query. Throws for more than `PLAN_DATES_MAX` distinct days, so the read stays
 * bounded; callers reading longer ranges must split them.
 */
export async function loadPlanEntries(supabase: SupabaseClient<Database>, dates: string[]): Promise<PlanEntry[]> {
  const uniqueDates = [...new Set(dates)];
  if (uniqueDates.length === 0) {
    return [];
  }
  if (uniqueDates.length > PLAN_DATES_MAX) {
    throw new Error(`Failed to load meal plan: ${uniqueDates.length} days requested, at most ${PLAN_DATES_MAX}`);
  }

  const { data, error } = await supabase
    .from("meal_plan_entries")
    .select(ENTRY_COLUMNS)
    .in("plan_date", uniqueDates)
    .order("plan_date", { ascending: true })
    .order("created_at", { ascending: true })
    .order("id", { ascending: true });
  if (error) {
    throw new Error(`Failed to load meal plan: ${error.message}`);
  }

  return data.map((row) => {
    const recipe = row.recipes;
    return {
      id: row.id,
      date: row.plan_date,
      // PostgREST returns numeric(3,1) as a JSON number, as the generated types say.
      servings: row.servings,
      recipeId: row.recipe_id,
      name: recipe?.name ?? row.recipe_name ?? "",
      recipe:
        recipe === null
          ? null
          : {
              servings: recipe.servings,
              lines: [...recipe.recipe_ingredients]
                .sort((a, b) => a.position - b.position)
                .map((line) => ({ ingredientId: line.ingredient_id, quantity: line.quantity, unit: line.unit })),
            },
    };
  });
}

/**
 * The member's plan for `date` (`YYYY-MM-DD`): meals with their nutrition, the day's totals and the
 * target in effect on that day. A fixed number of queries: entries and target in parallel, then the
 * catalog for the meals' ingredients.
 */
export async function getDayPlan(supabase: SupabaseClient<Database>, date: string): Promise<DayPlan> {
  const [entries, target] = await Promise.all([loadPlanEntries(supabase, [date]), getTargetForDate(supabase, date)]);
  if (entries.length === 0) {
    return summarizeDay(date, [], target);
  }

  const catalog = await loadIngredientCatalog(
    supabase,
    entries.flatMap((entry) => entry.recipe?.lines.map((line) => line.ingredientId) ?? []),
  );
  return summarizeDay(
    date,
    entries.map((entry) => summarizePlanMeal(entry, catalog)),
    target,
  );
}

/**
 * Adds one of the member's recipes to their plan. Returns the new entry's id.
 * Throws `PlanRecipeNotFoundError` when the recipe does not exist or is not the member's.
 */
export async function addMealToPlan(supabase: SupabaseClient<Database>, input: MealPlanInput): Promise<{ id: string }> {
  const recipe = await supabase.from("recipes").select("id").eq("id", input.recipeId).maybeSingle();
  if (recipe.error) {
    throw new Error(`Failed to load recipe for the plan: ${recipe.error.message}`);
  }
  if (recipe.data === null) {
    throw new PlanRecipeNotFoundError(input.recipeId);
  }

  const { data, error } = await supabase
    .from("meal_plan_entries")
    .insert({ plan_date: input.date, recipe_id: input.recipeId, servings: input.servings })
    .select("id")
    .single();
  if (error) {
    throw new Error(`Failed to add meal to plan: ${error.message}`);
  }
  return { id: data.id };
}

/** Removes a meal from the member's plan; `false` when it does not exist (any more) or is not theirs. */
export async function removeMealFromPlan(supabase: SupabaseClient<Database>, id: string): Promise<boolean> {
  // A malformed id cannot match any row; Postgres would reject it as an error instead.
  if (!UUID_PATTERN.test(id)) {
    return false;
  }

  const { data, error } = await supabase.from("meal_plan_entries").delete().eq("id", id).select("id");
  if (error) {
    throw new Error(`Failed to remove meal from plan: ${error.message}`);
  }
  return data.length > 0;
}
