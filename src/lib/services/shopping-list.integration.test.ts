import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/db/database.types";
import { addMealToPlan, loadPlanEntries } from "@/lib/services/meal-plan-repository";
import type { RecipeInput } from "@/lib/services/recipes";
import { deleteRecipe, saveRecipe } from "@/lib/services/recipes-repository";
import { formatShoppingItem } from "@/lib/services/shopping-list";
import {
  NoPlannedMealsError,
  createShoppingList,
  getCurrentShoppingList,
  setShoppingItemChecked,
} from "@/lib/services/shopping-list-repository";
import type { ShoppingList } from "@/types";
import { createSignedInClient, seedIngredientIds, uniqueName } from "@/test/integration/supabase";

type RecipeLine = RecipeInput["ingredients"][number];

/*
 * The shopping list through the real repositories and the local database: recipes saved with
 * `save_recipe`, meals planned, recipes deleted, the list built and read back as the stored snapshot.
 *
 * The member has a single current list, so tests in this file run in order (the Vitest default),
 * but none depends on another: each `it` uses its own week in 2030 and its own recipes, and builds
 * the list it asserts on.
 *
 * Expected values are computed by hand from supabase/seed.sql and the generic conversions in the
 * ingredient catalog migration (ml 1 g, tbsp 15 g, tsp 5 g, cup 250 g), never from a run. They
 * match the "buildShoppingList with the seed catalog" unit tests in shopping-list.test.ts.
 */
describe("shopping list against the database", () => {
  let supabase: SupabaseClient<Database>;
  let EGG: string;
  let FLOUR: string;
  let MILK: string;
  let AVOCADO: string;

  beforeAll(async () => {
    ({ supabase } = await createSignedInClient());
    const ids = await seedIngredientIds(supabase, ["jajko", "mąka pszenna", "mleko 2%", "awokado"]);
    EGG = ids.jajko;
    FLOUR = ids["mąka pszenna"];
    MILK = ids["mleko 2%"];
    AVOCADO = ids.awokado;
  });

  function seedLine(ingredientId: string, quantity: number, unit: RecipeLine["unit"]): RecipeLine {
    return { ingredientId, quantity, unit };
  }

  function newLine(newName: string, quantity: number, unit: RecipeLine["unit"]): RecipeLine {
    return { newName, quantity, unit };
  }

  function recipeInput(name: string, servings: number, ingredients: RecipeLine[]): RecipeInput {
    return { name, servings, steps: "", ingredients };
  }

  /** Saves a new recipe under a run-unique name; returns its id and name. */
  async function createRecipe(prefix: string, servings: number, ingredients: RecipeLine[]) {
    const name = uniqueName(prefix);
    const id = await saveRecipe(supabase, null, recipeInput(name, servings, ingredients));
    return { id, name };
  }

  async function plan(date: string, recipeId: string, servings: number): Promise<void> {
    await addMealToPlan(supabase, { date, recipeId, servings });
  }

  async function currentList(): Promise<ShoppingList> {
    const list = await getCurrentShoppingList(supabase);
    if (list === null) {
      throw new Error("Expected a current shopping list, got none");
    }
    return list;
  }

  it("sums a three-day plan with a deleted recipe into one row per ingredient and keeps the gap", async () => {
    const MONDAY = "2030-01-07";
    const TUESDAY = "2030-01-08";
    const WEDNESDAY = "2030-01-09";

    const recipeA = await createRecipe("Placki", 2, [seedLine(EGG, 2, "piece"), seedLine(FLOUR, 100, "g")]);
    const recipeB = await createRecipe("Pasta z awokado", 1, [
      seedLine(AVOCADO, 1, "piece"),
      seedLine(MILK, 200, "ml"),
    ]);
    const recipeC = await createRecipe("Zupa", 1, [seedLine(EGG, 1, "piece")]);

    await plan(MONDAY, recipeA.id, 1);
    await plan(TUESDAY, recipeA.id, 1.5);
    await plan(TUESDAY, recipeB.id, 1);
    await plan(WEDNESDAY, recipeC.id, 1);
    expect(await deleteRecipe(supabase, recipeC.id)).toEqual({ deleted: true, photoPath: null });

    // The delete trigger copied C's name before the foreign key set recipe_id to null.
    const wednesday = await loadPlanEntries(supabase, [WEDNESDAY]);
    expect(wednesday).toHaveLength(1);
    expect(wednesday[0]).toMatchObject({ date: WEDNESDAY, recipeId: null, recipe: null, name: recipeC.name });

    const created = await createShoppingList(supabase, [MONDAY, TUESDAY, WEDNESDAY]);
    const list = await currentList();

    expect(list.id).toBe(created.id);
    expect(list.dates).toEqual([MONDAY, TUESDAY, WEDNESDAY]);
    // Recipe A factors: Mon 1/2 = 0.5, Tue 1.5/2 = 0.75. Recipe B factor: Tue 1/1 = 1.
    // Recipe C's ingredients (Wed) are missing: it was deleted, so jajko gets nothing from it.
    // Exactly one row per ingredient, sorted by name.
    expect(list.items.map((item) => [item.ingredientId, item.name])).toEqual([
      [AVOCADO, "awokado"],
      [EGG, "jajko"],
      [FLOUR, "mąka pszenna"],
      [MILK, "mleko 2%"],
    ]);
    const [avocado, egg, flour, milk] = list.items;

    // awokado: 1 x 1 = 1 szt.; the seed has no "piece" for it and generic never covers "piece".
    expect(avocado.amounts).toEqual([{ unit: "piece", quantity: 1, grams: null, reason: "missing_conversion" }]);

    // jajko: 2 x 0.5 + 2 x 0.75 = 1 + 1.5 = 2.5 szt.; 2.5 x 60 g (seed piece) = 150 g
    expect(egg.amounts).toHaveLength(1);
    expect(egg.amounts[0]).toMatchObject({ unit: "piece", reason: null });
    expect(egg.amounts[0].quantity).toBeCloseTo(2.5, 9);
    expect(egg.amounts[0].grams).toBeCloseTo(150, 9);

    // mąka pszenna: 100 x 0.5 + 100 x 0.75 = 50 + 75 = 125 g
    expect(flour.amounts).toHaveLength(1);
    expect(flour.amounts[0]).toMatchObject({ unit: "g", reason: null });
    expect(flour.amounts[0].quantity).toBeCloseTo(125, 9);
    expect(flour.amounts[0].grams).toBeCloseTo(125, 9);

    // mleko 2%: 200 x 1 = 200 ml; no own ml conversion, generic ml 1 g -> 200 g
    expect(milk.amounts).toEqual([{ unit: "ml", quantity: 200, grams: 200, reason: null }]);

    expect(list.items.every((item) => !item.checked)).toBe(true);
    expect(list.gaps).toEqual([{ date: WEDNESDAY, name: recipeC.name }]);

    // Only awokado lacks a weight.
    expect(list.items.map((item) => [item.name, formatShoppingItem(item).hasGap])).toEqual([
      ["awokado", true],
      ["jajko", false],
      ["mąka pszenna", false],
      ["mleko 2%", false],
    ]);
  });

  it("keeps the saved list unchanged when a planned recipe is edited or deleted afterwards", async () => {
    const MONDAY = "2030-01-14";

    const recipeA = await createRecipe("Placki", 2, [seedLine(EGG, 2, "piece"), seedLine(FLOUR, 100, "g")]);
    const recipeB = await createRecipe("Pasta z awokado", 1, [
      seedLine(AVOCADO, 1, "piece"),
      seedLine(MILK, 200, "ml"),
    ]);
    await plan(MONDAY, recipeA.id, 1);
    await plan(MONDAY, recipeB.id, 1);

    await createShoppingList(supabase, [MONDAY]);
    const before = await currentList();
    // mąka pszenna: 100 g x (1/2) = 50 g; after the edit a rebuild would give 300 g x (1/2) = 150 g.
    expect(before.items.find((item) => item.ingredientId === FLOUR)?.amounts).toEqual([
      { unit: "g", quantity: 50, grams: 50, reason: null },
    ]);

    await saveRecipe(
      supabase,
      recipeA.id,
      recipeInput(recipeA.name, 2, [seedLine(EGG, 2, "piece"), seedLine(FLOUR, 300, "g")]),
    );
    expect((await deleteRecipe(supabase, recipeB.id)).deleted).toBe(true);

    expect(await currentList()).toEqual(before);
  });

  it("replaces the list with a new one built only from the new days, nothing ticked", async () => {
    const DAY_X = "2030-01-21";
    const DAY_Y = "2030-01-22";

    const flourRecipe = await createRecipe("Naleśniki", 1, [seedLine(FLOUR, 100, "g")]);
    const eggRecipe = await createRecipe("Jajecznica", 1, [seedLine(EGG, 1, "piece")]);
    await plan(DAY_X, flourRecipe.id, 1);
    await plan(DAY_Y, eggRecipe.id, 1);

    await createShoppingList(supabase, [DAY_X]);
    const first = await currentList();
    expect(first.items).toHaveLength(1);
    expect(await setShoppingItemChecked(supabase, first.items[0].id, true)).toBe(true);
    expect((await currentList()).items[0].checked).toBe(true);

    await createShoppingList(supabase, [DAY_Y]);
    const second = await currentList();

    expect(second.id).not.toBe(first.id);
    expect(second.dates).toEqual([DAY_Y]);
    expect(second.gaps).toEqual([]);
    // jajko: 1 szt. x (1/1) = 1 szt.; 1 x 60 g (seed piece) = 60 g. Nothing from day X.
    expect(
      second.items.map(({ ingredientId, name, amounts, checked }) => ({ ingredientId, name, amounts, checked })),
    ).toEqual([
      {
        ingredientId: EGG,
        name: "jajko",
        amounts: [{ unit: "piece", quantity: 1, grams: 60, reason: null }],
        checked: false,
      },
    ]);
  });

  it("saves a list with no items and one gap when the day holds only a deleted recipe", async () => {
    const DAY = "2030-01-28";

    const recipe = await createRecipe("Gulasz", 1, [seedLine(EGG, 1, "piece")]);
    await plan(DAY, recipe.id, 1);
    expect((await deleteRecipe(supabase, recipe.id)).deleted).toBe(true);

    const created = await createShoppingList(supabase, [DAY]);
    const list = await currentList();

    expect(list.id).toBe(created.id);
    expect(list.dates).toEqual([DAY]);
    expect(list.items).toEqual([]);
    expect(list.gaps).toEqual([{ date: DAY, name: recipe.name }]);
  });

  it("reports no planned meals and leaves the saved list unchanged", async () => {
    const PLANNED_DAY = "2030-02-04";
    const EMPTY_DAY = "2030-02-05";

    const recipe = await createRecipe("Owsianka", 1, [seedLine(MILK, 250, "ml")]);
    await plan(PLANNED_DAY, recipe.id, 1);
    await createShoppingList(supabase, [PLANNED_DAY]);
    const baseline = await currentList();

    await expect(createShoppingList(supabase, [EMPTY_DAY])).rejects.toBeInstanceOf(NoPlannedMealsError);

    expect(await currentList()).toEqual(baseline);
  });

  it("collapses a new ingredient typed in two cases into one row", async () => {
    const DAY = "2030-02-11";

    const saltName = uniqueName("Sól");
    // Same name in lower case with surrounding spaces; built typed (not parsed), so the padding
    // reaches save_recipe, which trims it and reuses the ingredient by lower(name).
    const saltVariant = `  ${saltName.toLowerCase()}  `;
    const first = await createRecipe("Ziemniaki", 1, [newLine(saltName, 5, "g")]);
    const second = await createRecipe("Kasza", 1, [newLine(saltVariant, 5, "g")]);
    await plan(DAY, first.id, 1);
    await plan(DAY, second.id, 1);

    await createShoppingList(supabase, [DAY]);
    const list = await currentList();

    // One ingredient (the first spelling saved wins): 5 g x 1 + 5 g x 1 = 10 g.
    expect(list.items.map(({ name, amounts }) => ({ name, amounts }))).toEqual([
      { name: saltName, amounts: [{ unit: "g", quantity: 10, grams: 10, reason: null }] },
    ]);
  });
});
