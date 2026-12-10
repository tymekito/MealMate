import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/db/database.types";
import type { RecipeInput } from "@/lib/services/recipes";
import {
  getRecipe,
  listIngredientNames,
  listIngredientOptions,
  listRecipes,
  saveRecipe,
  updateIngredientNutrition,
} from "@/lib/services/recipes-repository";
import type { NutritionValues, RecipeDetail, RecipeNutritionSummary } from "@/types";
import { createSignedInClient, seedIngredientIds, uniqueName } from "@/test/integration/supabase";

type RecipeLine = RecipeInput["ingredients"][number];
type SaveRecipeArgs = Database["public"]["Functions"]["save_recipe"]["Args"];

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

    const { summary, ingredients } = await readRecipe(recipe.id);

    // Each line carries its ingredient's values per 100 g (the recipe page starts its editors from them):
    // the seed's jajko has them, przyprawa domowa has none.
    expect(ingredients.map((line) => ({ ingredientId: line.ingredientId, nutrition: line.nutritionPer100g }))).toEqual([
      { ingredientId: SPICE, nutrition: null },
      { ingredientId: EGG, nutrition: { kcal: 143, protein: 12.6, fat: 9.9, carbs: 0.7 } },
    ]);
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
    expect(detail.ingredients.map((line) => line.nutritionPer100g)).toEqual([null]);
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

  describe("save_recipe with per-line nutrition (ingredient values written atomically with the recipe)", () => {
    const NUTRITION = { kcal: 200, protein: 10, fat: 5, carbs: 30 };

    /**
     * `save_recipe` straight through the RPC, where `p_recipe_id: null` creates a recipe. The generated types do not
     * model nullable function arguments, so the cast mirrors the one in `saveRecipe` (recipes-repository.ts).
     */
    function callSaveRecipe(args: Omit<SaveRecipeArgs, "p_recipe_id"> & { p_recipe_id: string | null }) {
      return supabase.rpc("save_recipe", args as SaveRecipeArgs);
    }

    /** The catalog row(s) with this name as the member sees them (read from the database, not from a call's response). */
    async function catalogRows(name: string) {
      const { data, error } = await supabase
        .from("ingredients")
        .select("id, name, kcal_per_100g, protein_per_100g, fat_per_100g, carbs_per_100g")
        .eq("name", name);
      if (error) {
        throw new Error(`Reading the catalog failed: ${error.message}`);
      }
      return data;
    }

    async function recipesNamed(name: string) {
      const { data, error } = await supabase.from("recipes").select("id, name, servings").eq("name", name);
      if (error) {
        throw new Error(`Reading recipes failed: ${error.message}`);
      }
      return data;
    }

    /** A name-only catalog row inserted by the member (the one allowed insert); returns its id. */
    async function insertBareIngredient(prefix: string): Promise<{ id: string; name: string }> {
      const name = uniqueName(prefix);
      const { data, error } = await supabase.from("ingredients").insert({ name }).select("id").single();
      if (error) {
        throw new Error(`Seeding an ingredient failed: ${error.message}`);
      }
      return { id: data.id, name };
    }

    it("saves the recipe and the nutrition of a new ingredient, and the macros of the recipe are complete", async () => {
      const recipeName = uniqueName("Przepis z wartościami");
      const ingredientName = uniqueName("groszek");

      const { data, error } = await callSaveRecipe({
        p_recipe_id: null,
        p_name: recipeName,
        p_servings: 1,
        p_steps: "",
        p_lines: [{ new_name: ingredientName, quantity: 50, unit: "g", nutrition: NUTRITION }],
      });

      expect(error).toBeNull();
      expect(await recipesNamed(recipeName)).toHaveLength(1);
      expect(await catalogRows(ingredientName)).toMatchObject([
        { kcal_per_100g: 200, protein_per_100g: 10, fat_per_100g: 5, carbs_per_100g: 30 },
      ]);
      // 50 g = half of the per-100 g values.
      const { summary } = await readRecipe(data ?? "");
      expect(summary.complete).toBe(true);
      expect(summary.totals).toEqual({ kcal: 100, protein: 5, fat: 2.5, carbs: 15 });
    });

    it("overwrites the nutrition of an existing ingredient given by id, and fills a name found in the catalog", async () => {
      const bare = await insertBareIngredient("sos do nadpisania");
      const byName = await insertBareIngredient("sos po nazwie");

      const first = await callSaveRecipe({
        p_recipe_id: null,
        p_name: uniqueName("Nadpisanie"),
        p_servings: 1,
        p_steps: "",
        p_lines: [
          { ingredient_id: bare.id, quantity: 10, unit: "g", nutrition: NUTRITION },
          // The name already exists (case-insensitively): reused, and its values are filled in.
          { new_name: byName.name.toUpperCase(), quantity: 10, unit: "g", nutrition: NUTRITION },
        ],
      });
      expect(first.error).toBeNull();
      expect(await catalogRows(bare.name)).toMatchObject([{ id: bare.id, kcal_per_100g: 200 }]);
      expect(await catalogRows(byName.name)).toMatchObject([{ id: byName.id, kcal_per_100g: 200 }]);

      const corrected = { kcal: 300, protein: 20, fat: 15, carbs: 40 };
      const second = await callSaveRecipe({
        p_recipe_id: null,
        p_name: uniqueName("Poprawka"),
        p_servings: 1,
        p_steps: "",
        p_lines: [{ ingredient_id: bare.id, quantity: 10, unit: "g", nutrition: corrected }],
      });
      expect(second.error).toBeNull();
      expect(await catalogRows(bare.name)).toMatchObject([
        { kcal_per_100g: 300, protein_per_100g: 20, fat_per_100g: 15, carbs_per_100g: 40 },
      ]);
    });

    it("leaves the nutrition of an ingredient alone when its line carries none", async () => {
      const filled = await insertBareIngredient("sos wypełniony");
      const fill = await supabase
        .from("ingredients")
        .update({ kcal_per_100g: 50, protein_per_100g: 1, fat_per_100g: 1, carbs_per_100g: 10 })
        .eq("id", filled.id);
      expect(fill.error).toBeNull();

      const { error } = await callSaveRecipe({
        p_recipe_id: null,
        p_name: uniqueName("Bez wartości"),
        p_servings: 1,
        p_steps: "",
        p_lines: [{ ingredient_id: filled.id, quantity: 10, unit: "g" }],
      });

      expect(error).toBeNull();
      expect(await catalogRows(filled.name)).toMatchObject([{ kcal_per_100g: 50, protein_per_100g: 1 }]);
    });

    it.each([
      ["kcal with a fraction", { kcal: 200.5, protein: 10, fat: 5, carbs: 30 }],
      ["kcal above 900", { kcal: 901, protein: 10, fat: 5, carbs: 30 }],
      ["protein above 100", { kcal: 400, protein: 101, fat: 0, carbs: 0 }],
      ["macros summing to 102", { kcal: 400, protein: 34, fat: 34, carbs: 34 }],
    ])("a bad value (%s) saves neither the recipe nor the new ingredients", async (_label, nutrition) => {
      const recipeName = uniqueName("Przepis z błędem");
      const goodName = uniqueName("dobry składnik");
      const badName = uniqueName("zły składnik");

      const { error } = await callSaveRecipe({
        p_recipe_id: null,
        p_name: recipeName,
        p_servings: 1,
        p_steps: "",
        p_lines: [
          { new_name: goodName, quantity: 10, unit: "g", nutrition: NUTRITION },
          { new_name: badName, quantity: 10, unit: "g", nutrition },
        ],
      });

      expect(error?.code).toBe("23514");
      // The state of the database, not the response: nothing of the call is left behind.
      expect(await recipesNamed(recipeName)).toEqual([]);
      expect(await catalogRows(goodName)).toEqual([]);
      expect(await catalogRows(badName)).toEqual([]);
    });

    it("a bad value on an update leaves the recipe, its lines and the ingredient nutrition untouched", async () => {
      const existing = await insertBareIngredient("sos istniejący");
      const recipeName = uniqueName("Do zmiany");
      const recipe = await saveRecipe(supabase, null, {
        name: recipeName,
        servings: 2,
        steps: "stare kroki",
        ingredients: [{ ingredientId: EGG, quantity: 1, unit: "piece" }],
      });
      const before = await readRecipe(recipe);

      const { error } = await callSaveRecipe({
        p_recipe_id: recipe,
        p_name: uniqueName("Zmieniona nazwa"),
        p_servings: 9,
        p_steps: "nowe kroki",
        p_lines: [{ ingredient_id: existing.id, quantity: 10, unit: "g", nutrition: { ...NUTRITION, kcal: 901 } }],
      });

      expect(error?.code).toBe("23514");
      expect(await readRecipe(recipe)).toEqual(before);
      expect(await catalogRows(existing.name)).toMatchObject([{ kcal_per_100g: null }]);
    });

    it.each([
      ["a missing key", { kcal: 200, protein: 10, fat: 5 }],
      ["a string instead of a number", { kcal: "200", protein: 10, fat: 5, carbs: 30 }],
      ["a null value", { kcal: 200, protein: null, fat: 5, carbs: 30 }],
      ["an array instead of an object", [200, 10, 5, 30]],
      ["a string instead of an object", "200/10/5/30"],
    ])("a malformed nutrition (%s) is rejected with 22023 and nothing is saved", async (_label, nutrition) => {
      const recipeName = uniqueName("Zły kształt");
      const ingredientName = uniqueName("składnik zły kształt");

      const { error } = await callSaveRecipe({
        p_recipe_id: null,
        p_name: recipeName,
        p_servings: 1,
        p_steps: "",
        p_lines: [{ new_name: ingredientName, quantity: 10, unit: "g", nutrition }],
      });

      expect(error?.code).toBe("22023");
      expect(await recipesNamed(recipeName)).toEqual([]);
      expect(await catalogRows(ingredientName)).toEqual([]);
    });
  });

  describe("ingredient options and nutrition update", () => {
    const VALUES: NutritionValues = { kcal: 200, protein: 10, fat: 5, carbs: 30 };

    it("lists every catalog ingredient with whether it has nutrition values", async () => {
      const emptyName = uniqueName("opcje bez wartości");
      const filledName = uniqueName("opcje z wartościami");
      await createRecipe("Opcje", 1, [newLine(emptyName, 1, "g"), newLine(filledName, 1, "g")]);
      const filled = await supabase.from("ingredients").select("id").eq("name", filledName).single();
      expect(filled.error).toBeNull();
      expect(await updateIngredientNutrition(supabase, filled.data?.id ?? "", VALUES)).toBe(true);

      const options = await listIngredientOptions(supabase);
      const names = await listIngredientNames(supabase);

      // Same rows, in the same order, as the plain name list.
      expect(options.map(({ id, name }) => ({ id, name }))).toEqual(names);
      expect(options.find((option) => option.name === emptyName)?.hasNutrition).toBe(false);
      expect(options.find((option) => option.name === filledName)?.hasNutrition).toBe(true);
      // Seed: jajko has values, "przyprawa domowa" has none.
      expect(options.find((option) => option.id === EGG)?.hasNutrition).toBe(true);
      expect(options.find((option) => option.id === SPICE)?.hasNutrition).toBe(false);
    });

    it("updateIngredientNutrition writes the four values and says false for an id that is not there", async () => {
      const name = uniqueName("składnik do aktualizacji");
      await createRecipe("Aktualizacja", 1, [newLine(name, 1, "g")]);
      const row = await supabase.from("ingredients").select("id").eq("name", name).single();
      const id = row.data?.id ?? "";

      expect(await updateIngredientNutrition(supabase, id, VALUES)).toBe(true);
      expect(await updateIngredientNutrition(supabase, crypto.randomUUID(), VALUES)).toBe(false);
      expect(await updateIngredientNutrition(supabase, "not-a-uuid", VALUES)).toBe(false);

      const stored = await supabase
        .from("ingredients")
        .select("kcal_per_100g, protein_per_100g, fat_per_100g, carbs_per_100g")
        .eq("id", id)
        .single();
      expect(stored.data).toEqual({
        kcal_per_100g: 200,
        protein_per_100g: 10,
        fat_per_100g: 5,
        carbs_per_100g: 30,
      });
    });

    it("updateIngredientNutrition throws a data access error when the database refuses the values", async () => {
      const name = uniqueName("składnik odrzucony");
      await createRecipe("Odrzucenie", 1, [newLine(name, 1, "g")]);
      const row = await supabase.from("ingredients").select("id").eq("name", name).single();

      // kcal above 900 breaks ingredients_nutrition_ranges (check_violation).
      await expect(
        updateIngredientNutrition(supabase, row.data?.id ?? "", { ...VALUES, kcal: 901 }),
      ).rejects.toMatchObject({ name: "DataAccessError", code: "23514" });
    });
  });
});
