import { beforeAll, describe, expect, it } from "vitest";
import { listTargets, saveTargetFromToday } from "@/lib/services/daily-targets-repository";
import {
  PlanRecipeNotFoundError,
  addMealsToPlan,
  loadPlanEntries,
  loadRecipesForPlan,
} from "@/lib/services/meal-plan-repository";
import { listRecipeNames, saveRecipe } from "@/lib/services/recipes-repository";
import { createUserPair, seedIngredientIds, uniqueName, type TestUser } from "@/test/integration/supabase";

/*
 * The repository functions the chat command "add a meal to the plan" (S-07) relies on, against the
 * real database: the member's recipe names, recipes with their lines in plan shape, all targets, and
 * adding several meals in one atomic step. RLS shows each member only their own rows, so every test
 * also looks at the other member.
 *
 * Each `it` plans on its own days in 2030 and uses run-unique recipe names, so tests do not depend on
 * each other. One file = two sign-ups.
 */

describe("meal plan repository functions for the chat command", () => {
  let a: TestUser;
  let b: TestUser;
  let EGG: string;
  let FLOUR: string;
  let MILK: string;

  beforeAll(async () => {
    ({ a, b } = await createUserPair());
    const ids = await seedIngredientIds(a.supabase, ["jajko", "mąka pszenna", "mleko 2%"]);
    EGG = ids.jajko;
    FLOUR = ids["mąka pszenna"];
    MILK = ids["mleko 2%"];
  });

  async function createRecipe(user: TestUser, name: string, servings = 1) {
    return saveRecipe(user.supabase, null, {
      name,
      servings,
      steps: "",
      ingredients: [{ ingredientId: EGG, quantity: 1, unit: "piece" }],
    });
  }

  describe("listRecipeNames", () => {
    it("returns only the member's recipes, sorted by name, with id and name", async () => {
      const second = uniqueName("Bbb Zupa");
      const first = uniqueName("Aaa Sałatka");
      const secondId = await createRecipe(a, second);
      const firstId = await createRecipe(a, first);
      await createRecipe(b, uniqueName("Ccc Cudzy"));

      const names = await listRecipeNames(a.supabase);

      expect(names).toEqual([
        { id: firstId, name: first },
        { id: secondId, name: second },
      ]);
    });
  });

  describe("loadRecipesForPlan", () => {
    it("returns each recipe's servings and lines in recipe order, and leaves out other members' and unknown ids", async () => {
      const name = uniqueName("Omlet plan");
      const recipeId = await saveRecipe(a.supabase, null, {
        name,
        servings: 2,
        steps: "",
        ingredients: [
          { ingredientId: MILK, quantity: 200, unit: "ml" },
          { ingredientId: EGG, quantity: 2, unit: "piece" },
          { ingredientId: FLOUR, quantity: 100, unit: "g" },
        ],
      });
      const foreignId = await createRecipe(b, uniqueName("Cudzy omlet"));
      const unknownId = "00000000-0000-4000-8000-0000000000aa";

      const recipes = await loadRecipesForPlan(a.supabase, [recipeId, foreignId, unknownId, recipeId]);

      expect([...recipes.keys()]).toEqual([recipeId]);
      expect(recipes.get(recipeId)).toEqual({
        name,
        servings: 2,
        lines: [
          { ingredientId: MILK, quantity: 200, unit: "ml" },
          { ingredientId: EGG, quantity: 2, unit: "piece" },
          { ingredientId: FLOUR, quantity: 100, unit: "g" },
        ],
      });
    });

    it("returns an empty map for no ids without asking the database", async () => {
      expect((await loadRecipesForPlan(a.supabase, [])).size).toBe(0);
    });
  });

  describe("listTargets", () => {
    it("returns all of the member's targets, oldest first, and none of another member's", async () => {
      await saveTargetFromToday(a.supabase, { kcalTarget: 2200, mealsPerDay: 4 }, "2030-02-01");
      await saveTargetFromToday(a.supabase, { kcalTarget: 1800, mealsPerDay: 3 }, "2030-01-01");

      expect(await listTargets(a.supabase)).toEqual([
        { kcalTarget: 1800, mealsPerDay: 3, effectiveFrom: "2030-01-01" },
        { kcalTarget: 2200, mealsPerDay: 4, effectiveFrom: "2030-02-01" },
      ]);
      expect(await listTargets(b.supabase)).toEqual([]);
    });
  });

  describe("addMealsToPlan", () => {
    it("adds several meals in one call, with their days and servings, and returns the ids in input order", async () => {
      const first = await createRecipe(a, uniqueName("Plan pierwszy"));
      const second = await createRecipe(a, uniqueName("Plan drugi"));
      const days = ["2030-03-04", "2030-03-05"];

      const { ids } = await addMealsToPlan(a.supabase, [
        { date: days[0], recipeId: first, servings: 1.5 },
        { date: days[1], recipeId: second, servings: 2 },
        { date: days[1], recipeId: first, servings: 1 },
        { date: days[1], recipeId: second, servings: 0.5 },
        { date: days[1], recipeId: first, servings: 3 },
        { date: days[1], recipeId: second, servings: 4 },
      ]);

      expect(ids).toHaveLength(6);
      const entries = await loadPlanEntries(a.supabase, days);
      // Five meals share a day: they show up in the order they were given, not in an arbitrary one
      // (an unordered result would match by chance only 1 time in 120).
      expect(entries.map((entry) => entry.id)).toEqual(ids);
      expect(entries.map((entry) => [entry.date, entry.recipeId, entry.servings])).toEqual([
        [days[0], first, 1.5],
        [days[1], second, 2],
        [days[1], first, 1],
        [days[1], second, 0.5],
        [days[1], first, 3],
        [days[1], second, 4],
      ]);
      // The other member sees none of it.
      expect(await loadPlanEntries(b.supabase, days)).toEqual([]);
    });

    it("adds nothing when one of the recipes is another member's, and names it in the error", async () => {
      const own = await createRecipe(a, uniqueName("Plan wlasny"));
      const foreign = await createRecipe(b, uniqueName("Plan cudzy"));
      const day = "2030-04-08";

      await expect(
        addMealsToPlan(a.supabase, [
          { date: day, recipeId: own, servings: 1 },
          { date: day, recipeId: foreign, servings: 1 },
        ]),
      ).rejects.toThrow(new PlanRecipeNotFoundError(foreign));

      expect(await loadPlanEntries(a.supabase, [day])).toEqual([]);
      expect(await loadPlanEntries(b.supabase, [day])).toEqual([]);
    });

    it("adds nothing when a recipe does not exist", async () => {
      const own = await createRecipe(a, uniqueName("Plan istniejacy"));
      const unknown = "00000000-0000-4000-8000-0000000000bb";
      const day = "2030-05-06";

      await expect(
        addMealsToPlan(a.supabase, [
          { date: day, recipeId: unknown, servings: 1 },
          { date: day, recipeId: own, servings: 1 },
        ]),
      ).rejects.toBeInstanceOf(PlanRecipeNotFoundError);

      expect(await loadPlanEntries(a.supabase, [day])).toEqual([]);
    });

    it("does nothing for an empty list", async () => {
      expect(await addMealsToPlan(a.supabase, [])).toEqual({ ids: [] });
    });
  });
});
