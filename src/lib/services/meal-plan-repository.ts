import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/db/database.types";
import { getTargetForDate } from "@/lib/services/daily-targets-repository";
import { loadIngredientCatalog } from "@/lib/services/ingredient-catalog";
import { summarizeDay, summarizePlanMeal, type MealPlanInput } from "@/lib/services/meal-plan";
import type { DayPlan, PlanEntry, QuantityLine } from "@/types";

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

/** A recipe as a plan meal sees it: its servings and its lines in recipe order. */
export interface PlannedRecipe {
  name: string;
  servings: number;
  lines: QuantityLine[];
}

/**
 * The member's recipes with the given ids, each with its servings and lines in recipe order (the shape
 * of `PlanEntry.recipe`, so a meant-to-be-planned recipe is counted by the same code as a planned
 * one). One query. Ids that do not exist or are not the member's are left out of the map.
 */
export async function loadRecipesForPlan(
  supabase: SupabaseClient<Database>,
  ids: string[],
): Promise<Map<string, PlannedRecipe>> {
  const uniqueIds = [...new Set(ids)];
  const recipes = new Map<string, PlannedRecipe>();
  if (uniqueIds.length === 0) {
    return recipes;
  }

  const { data, error } = await supabase
    .from("recipes")
    .select("id, name, servings, recipe_ingredients(ingredient_id, quantity, unit, position)")
    .in("id", uniqueIds);
  if (error) {
    throw new Error(`Failed to load recipes for the plan: ${error.message}`);
  }

  for (const row of data) {
    recipes.set(row.id, {
      name: row.name,
      servings: row.servings,
      lines: [...row.recipe_ingredients]
        .sort((a, b) => a.position - b.position)
        .map((line) => ({ ingredientId: line.ingredient_id, quantity: line.quantity, unit: line.unit })),
    });
  }
  return recipes;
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

/**
 * Adds several of the member's recipes to their plan in one go (an approved chat command): the
 * recipes are checked first, then all rows are written by a single `insert`, so either every meal
 * lands in the plan or none does. The meals of one day show up in the plan in input order. Returns the
 * new entries' ids in input order.
 * Throws `PlanRecipeNotFoundError` for the first recipe that does not exist or is not the member's.
 */
export async function addMealsToPlan(
  supabase: SupabaseClient<Database>,
  inputs: MealPlanInput[],
): Promise<{ ids: string[] }> {
  if (inputs.length === 0) {
    return { ids: [] };
  }

  const recipeIds = [...new Set(inputs.map((input) => input.recipeId))];
  const recipes = await supabase.from("recipes").select("id").in("id", recipeIds);
  if (recipes.error) {
    throw new Error(`Failed to load recipes for the plan: ${recipes.error.message}`);
  }
  const known = new Set(recipes.data.map((recipe) => recipe.id));
  const missing = recipeIds.find((id) => !known.has(id));
  if (missing !== undefined) {
    throw new PlanRecipeNotFoundError(missing);
  }

  // The rows of one statement would all get the same `now()`, and a day lists its meals by `created_at`
  // and then by id (random), so the order of a command would be lost. One millisecond apart keeps it.
  const startedAt = Date.now();
  const { data, error } = await supabase
    .from("meal_plan_entries")
    .insert(
      inputs.map((input, index) => ({
        plan_date: input.date,
        recipe_id: input.recipeId,
        servings: input.servings,
        created_at: new Date(startedAt + index).toISOString(),
      })),
    )
    .select("id");
  if (error) {
    throw new Error(`Failed to add meals to plan: ${error.message}`);
  }
  return { ids: data.map((row) => row.id) };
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
