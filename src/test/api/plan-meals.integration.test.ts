import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/database.types";
import { planErrorMessage, type PlanErrorKey } from "@/lib/services/meal-plan";
import { addMealToPlan, getDayPlan } from "@/lib/services/meal-plan-repository";
import { saveRecipe } from "@/lib/services/recipes-repository";
import { POST as removeMeal } from "@/pages/api/plan/meals/[id]/remove";
import { POST as addMeal } from "@/pages/api/plan/meals";
import { formRequest, jsonRequest, redirectTarget, routeContext } from "@/test/integration/route-context";
import { createSignedInClient, seedIngredientIds, uniqueName } from "@/test/integration/supabase";

const holder = vi.hoisted(() => ({ client: null as SupabaseClient<Database> | null }));
vi.mock("@/lib/supabase", () => ({ createClient: () => holder.client }));

/*
 * The plan meal form routes (`POST /api/plan/meals` and `POST /api/plan/meals/<id>/remove`) through
 * the real handlers and the local database. Every failure is a 303 to a page with a known `error`
 * key, never a 500, and nothing is written. Each `it` uses its own date in 2045 so day reads never
 * overlap. Expected values come from the input and the schema rules (servings 0.5-20 in steps of
 * 0.5, decimal comma accepted), never from a run.
 */

describe("plan meal routes", () => {
  let supabase: SupabaseClient<Database>;
  let userId: string;
  let recipeId: string;

  beforeAll(async () => {
    ({ supabase, userId } = await createSignedInClient());
    holder.client = supabase;
    const ids = await seedIngredientIds(supabase, ["jajko"]);
    recipeId = await saveRecipe(supabase, null, {
      name: uniqueName("Plan routes"),
      servings: 2,
      steps: "",
      ingredients: [{ ingredientId: ids.jajko, quantity: 2, unit: "piece" }],
    });
  });

  function add(fields: Record<string, string>) {
    return addMeal(routeContext({ request: formRequest("/api/plan/meals", fields), userId }));
  }

  function remove(id: string, fields: Record<string, string>) {
    return removeMeal(
      routeContext({ request: formRequest(`/api/plan/meals/${id}/remove`, fields), userId, params: { id } }),
    );
  }

  /** Asserts a 303 to `pathname` carrying a known, readable error key. */
  function expectError(response: Response, pathname: string, key: PlanErrorKey) {
    const target = redirectTarget(response);
    expect(target.status).toBe(303);
    expect(target.pathname).toBe(pathname);
    expect(target.searchParams.get("error")).toBe(key);
    const message = planErrorMessage(key);
    expect(typeof message).toBe("string");
    expect(message).not.toBe("");
  }

  async function dayMeals(date: string) {
    return (await getDayPlan(supabase, date)).meals;
  }

  it("add stores the servings as entered (decimal comma) and returns to the day", async () => {
    const date = "2045-01-10";

    const response = await add({ date, recipeId, servings: "1,5" });

    const target = redirectTarget(response);
    expect(target.status).toBe(303);
    expect(target.pathname).toBe(`/plan/${date}`);
    expect(target.searchParams.get("added")).toBe("1");
    const meals = await dayMeals(date);
    expect(meals).toHaveLength(1);
    expect(meals[0]?.recipeId).toBe(recipeId);
    expect(meals[0]?.servings).toBe(1.5);
  });

  it.each([
    ["0,3", "2045-02-01"],
    ["21", "2045-02-02"],
    ["", "2045-02-03"],
  ])(
    "add with servings %j goes back to the add page with invalid_servings and writes nothing",
    async (servings, date) => {
      const response = await add({ date, recipeId, servings });

      expectError(response, `/plan/${date}/add`, "invalid_servings");
      expect(await dayMeals(date)).toHaveLength(0);
    },
  );

  it("add with a recipe that does not exist answers recipe_not_found and writes nothing", async () => {
    const date = "2045-03-01";

    const response = await add({ date, recipeId: crypto.randomUUID(), servings: "1" });

    expectError(response, `/plan/${date}/add`, "recipe_not_found");
    expect(await dayMeals(date)).toHaveLength(0);
  });

  it("add with a malformed recipe id answers invalid and writes nothing", async () => {
    const date = "2045-04-01";

    const response = await add({ date, recipeId: "abc", servings: "1" });

    expectError(response, `/plan/${date}/add`, "invalid");
    expect(await dayMeals(date)).toHaveLength(0);
  });

  it("add with an invalid date answers invalid on /plan", async () => {
    const response = await add({ date: "2045-02-30", recipeId, servings: "1" });

    expectError(response, "/plan", "invalid");
    expect(await dayMeals("2045-03-02")).toHaveLength(0);
  });

  it("add with a body that is not a form answers invalid on /plan", async () => {
    const response = await addMeal(
      routeContext({
        request: jsonRequest("/api/plan/meals", "POST", { date: "2045-05-01", recipeId, servings: "1" }),
        userId,
      }),
    );

    expectError(response, "/plan", "invalid");
    expect(await dayMeals("2045-05-01")).toHaveLength(0);
  });

  it("remove deletes the entry; removing it again or a malformed id answers not_found", async () => {
    const date = "2045-06-01";
    const { id } = await addMealToPlan(supabase, { date, recipeId, servings: 1 });
    expect(await dayMeals(date)).toHaveLength(1);

    const first = redirectTarget(await remove(id, { date }));

    expect(first.status).toBe(303);
    expect(first.pathname).toBe(`/plan/${date}`);
    expect(first.searchParams.get("removed")).toBe("1");
    expect(await dayMeals(date)).toHaveLength(0);

    expectError(await remove(id, { date }), `/plan/${date}`, "not_found");
    expectError(await remove("abc", { date }), `/plan/${date}`, "not_found");
  });

  it("remove with an invalid date field falls back to /plan and does not echo the date", async () => {
    const date = "2045-07-01";
    const { id } = await addMealToPlan(supabase, { date, recipeId, servings: 1 });

    const response = await remove(id, { date: "https://evil.example/x" });

    const target = redirectTarget(response);
    expect(target.status).toBe(303);
    expect(target.pathname).toBe("/plan");
    expect(response.headers.get("Location")).not.toContain("evil");
    expect(target.searchParams.get("removed")).toBe("1");
    expect(await dayMeals(date)).toHaveLength(0);
  });

  it("remove with a body that is not a form answers remove_failed on /plan and keeps the entry", async () => {
    const date = "2045-08-01";
    const { id } = await addMealToPlan(supabase, { date, recipeId, servings: 1 });

    const response = await removeMeal(
      routeContext({
        request: jsonRequest(`/api/plan/meals/${id}/remove`, "POST", { date }),
        userId,
        params: { id },
      }),
    );

    expectError(response, "/plan", "remove_failed");
    expect(await dayMeals(date)).toHaveLength(1);
  });
});
