import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/db/database.types";
import type { RecipeInput } from "@/lib/services/recipes";
import { getRecipe, listRecipes, saveRecipe } from "@/lib/services/recipes-repository";
import type { RecipeDetail, RecipeNutritionSummary } from "@/types";
import { createSignedInClient, seedIngredientIds, uniqueName } from "@/test/integration/supabase";

type RecipeLine = RecipeInput["ingredients"][number];

/*
 * Recipe macros through the real repositories and the local database: recipes saved with
 * `save_recipe`, read back with `getRecipe` / `listRecipes`, and the summary computed on read from
 * the real ingredient catalog.
 *
 * Each `it` saves its own recipes under run-unique names and asserts only on them, so none depends
 * on another.
 *
 * Expected values are computed by hand from supabase/seed.sql (per 100 g: kcal / protein / fat /
 * carbs) and the generic conversions in the ingredient catalog migration (tsp 5 g), never from a
 * run. They match the "with the seed catalog" unit tests in recipes.test.ts and nutrition.test.ts.
 */
describe("recipe macros against the database", () => {
  let supabase: SupabaseClient<Database>;
  let EGG: string;
  let FLOUR: string;
  let AVOCADO: string;
  let SPICE: string;

  beforeAll(async () => {
    ({ supabase } = await createSignedInClient());
    const ids = await seedIngredientIds(supabase, ["jajko", "mąka pszenna", "awokado", "przyprawa domowa"]);
    EGG = ids.jajko;
    FLOUR = ids["mąka pszenna"];
    AVOCADO = ids.awokado;
    SPICE = ids["przyprawa domowa"];
  });

  function seedLine(ingredientId: string, quantity: number, unit: RecipeLine["unit"]): RecipeLine {
    return { ingredientId, quantity, unit };
  }

  function newLine(newName: string, quantity: number, unit: RecipeLine["unit"]): RecipeLine {
    return { newName, quantity, unit };
  }

  /** Saves a new recipe under a run-unique name; returns its id and name. */
  async function createRecipe(prefix: string, servings: number, ingredients: RecipeLine[]) {
    const name = uniqueName(prefix);
    const id = await saveRecipe(supabase, null, { name, servings, steps: "", ingredients });
    return { id, name };
  }

  async function readRecipe(id: string): Promise<RecipeDetail> {
    const recipe = await getRecipe(supabase, id);
    if (recipe === null) {
      throw new Error(`Expected recipe ${id}, got none`);
    }
    return recipe;
  }

  /** Who is missing and why; the line is the read recipe line (with name and position), checked separately. */
  function missingNames(summary: RecipeNutritionSummary) {
    return summary.missing.map(({ ingredientName, reason }) => ({ ingredientName, reason }));
  }

  it("computes totals and per-serving macros of a complete recipe (2 jajko + 100 g mąka pszenna, 2 servings)", async () => {
    const recipe = await createRecipe("Placki", 2, [seedLine(EGG, 2, "piece"), seedLine(FLOUR, 100, "g")]);

    const { summary } = await readRecipe(recipe.id);

    expect(summary.complete).toBe(true);
    expect(summary.missing).toEqual([]);
    // jajko 2 x 60 g = 120 g: 1.2 x (143 / 12.6 / 9.9 / 0.7) = 171.6 / 15.12 / 11.88 / 0.84
    // mąka pszenna 100 g:      1 x (364 / 10.3 / 1.0 / 76.3) = 364 / 10.3 / 1.0 / 76.3
    // totals: 535.6 / 25.42 / 12.88 / 77.14
    expect(summary.totals.kcal).toBeCloseTo(535.6);
    expect(summary.totals.protein).toBeCloseTo(25.42);
    expect(summary.totals.fat).toBeCloseTo(12.88);
    expect(summary.totals.carbs).toBeCloseTo(77.14);
    // per serving, totals / 2: 267.8 / 12.71 / 6.44 / 38.57
    expect(summary.perServing.kcal).toBeCloseTo(267.8);
    expect(summary.perServing.protein).toBeCloseTo(12.71);
    expect(summary.perServing.fat).toBeCloseTo(6.44);
    expect(summary.perServing.carbs).toBeCloseTo(38.57);
  });

  it("flags a piece with no conversion and counts only the rest (1 awokado + 100 g mąka pszenna)", async () => {
    const recipe = await createRecipe("Pasta z awokado", 1, [seedLine(AVOCADO, 1, "piece"), seedLine(FLOUR, 100, "g")]);

    const { summary } = await readRecipe(recipe.id);

    expect(summary.complete).toBe(false);
    // awokado: the seed has no "piece" for it and generic never covers "piece".
    expect(missingNames(summary)).toEqual([{ ingredientName: "awokado", reason: "missing_conversion" }]);
    expect(summary.missing[0].line).toMatchObject({ ingredientId: AVOCADO, quantity: 1, unit: "piece" });
    // Only mąka pszenna counts: 100 g -> 1 x (364 / 10.3 / 1.0 / 76.3) = 364 / 10.3 / 1.0 / 76.3
    expect(summary.totals.kcal).toBeCloseTo(364);
    expect(summary.totals.protein).toBeCloseTo(10.3);
    expect(summary.totals.fat).toBeCloseTo(1.0);
    expect(summary.totals.carbs).toBeCloseTo(76.3);
  });

  it("flags an ingredient with no nutrition and counts only the rest (1 tsp przyprawa domowa + 1 jajko)", async () => {
    const recipe = await createRecipe("Jajko w przyprawach", 1, [seedLine(SPICE, 1, "tsp"), seedLine(EGG, 1, "piece")]);

    const { summary } = await readRecipe(recipe.id);

    expect(summary.complete).toBe(false);
    // przyprawa domowa: generic tsp 5 g converts, but the seed has no nutrition values for it.
    expect(missingNames(summary)).toEqual([{ ingredientName: "przyprawa domowa", reason: "missing_nutrition" }]);
    expect(summary.missing[0].line).toMatchObject({ ingredientId: SPICE, quantity: 1, unit: "tsp" });
    // Only the egg counts: 1 x 60 g; 0.6 x (143 / 12.6 / 9.9 / 0.7) = 85.8 / 7.56 / 5.94 / 0.42
    expect(summary.totals.kcal).toBeCloseTo(85.8);
    expect(summary.totals.protein).toBeCloseTo(7.56);
    expect(summary.totals.fat).toBeCloseTo(5.94);
    expect(summary.totals.carbs).toBeCloseTo(0.42);
  });

  it("flags a new ingredient typed in the form by its name (name-only, no nutrition)", async () => {
    const sauceName = uniqueName("sos");
    const recipe = await createRecipe("Makaron z sosem", 1, [newLine(sauceName, 50, "g")]);

    const detail = await readRecipe(recipe.id);

    expect(detail.ingredients.map((line) => line.ingredientName)).toEqual([sauceName]);
    expect(detail.summary.complete).toBe(false);
    // 50 g needs no conversion; save_recipe adds the ingredient by name only, so it has no nutrition.
    expect(missingNames(detail.summary)).toEqual([{ ingredientName: sauceName, reason: "missing_nutrition" }]);
    // Nothing else in the recipe: 0 / 0 / 0 / 0.
    expect(detail.summary.totals).toEqual({ kcal: 0, protein: 0, fat: 0, carbs: 0 });
  });

  it("lists incomplete recipes with summary.complete false and complete ones with true", async () => {
    const complete = await createRecipe("Placki", 2, [seedLine(EGG, 2, "piece"), seedLine(FLOUR, 100, "g")]);
    const noConversion = await createRecipe("Pasta z awokado", 1, [
      seedLine(AVOCADO, 1, "piece"),
      seedLine(FLOUR, 100, "g"),
    ]);
    const noNutrition = await createRecipe("Jajko w przyprawach", 1, [
      seedLine(SPICE, 1, "tsp"),
      seedLine(EGG, 1, "piece"),
    ]);
    const typedName = await createRecipe("Makaron z sosem", 1, [newLine(uniqueName("sos"), 50, "g")]);

    const list = await listRecipes(supabase);

    // The flag behind the "niepełne dane" badge, per recipe saved here.
    const completeById = new Map(list.map((item) => [item.id, item.summary.complete]));
    expect([complete, noConversion, noNutrition, typedName].map((recipe) => completeById.get(recipe.id))).toEqual([
      true,
      false,
      false,
      false,
    ]);
    // Same totals as the detail read: 535.6 kcal for the complete recipe (see the first test).
    expect(list.find((item) => item.id === complete.id)?.summary.totals.kcal).toBeCloseTo(535.6);
  });

  it("rejects a member's ingredient insert that carries nutrition, and accepts a name-only one", async () => {
    const fakeName = uniqueName("sos z kaloriami");
    const rejected = await supabase.from("ingredients").insert({ name: fakeName, kcal_per_100g: 100 }).select("id");

    expect(rejected.error).not.toBeNull();
    const stored = await supabase.from("ingredients").select("id").eq("name", fakeName);
    expect(stored.error).toBeNull();
    expect(stored.data).toEqual([]);

    // Control: the same insert without nutrition goes through, so the nutrition is what was refused.
    const nameOnly = uniqueName("sos bez kalorii");
    const accepted = await supabase.from("ingredients").insert({ name: nameOnly }).select("id");
    expect(accepted.error).toBeNull();
    expect(accepted.data).toHaveLength(1);
  });
});
