import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/database.types";
import { saveTargetFromToday, getTargetForDate } from "@/lib/services/daily-targets-repository";
import { addMealToPlan, getDayPlan } from "@/lib/services/meal-plan-repository";
import { getRecipe, listRecipes } from "@/lib/services/recipes-repository";
import {
  countPlanMealsByDate,
  createShoppingList,
  getCurrentShoppingList,
} from "@/lib/services/shopping-list-repository";
import { PATCH as tickItem } from "@/pages/api/shopping-list/items/[id]";
import { POST as removeMeal } from "@/pages/api/plan/meals/[id]/remove";
import { POST as addMeal } from "@/pages/api/plan/meals";
import { DELETE, PUT } from "@/pages/api/recipes/[id]";
import {
  formRequest,
  jsonRequest,
  multipartRequest,
  redirectTarget,
  routeContext,
} from "@/test/integration/route-context";
import { saveEggRecipe } from "@/test/integration/fixtures";
import { createUserPair, seedIngredientIds, uniqueName, type TestUser } from "@/test/integration/supabase";

const holder = vi.hoisted(() => ({ client: null as SupabaseClient<Database> | null }));
vi.mock("@/lib/supabase", () => ({ createClient: () => holder.client }));

/*
 * Data isolation at the API layer (Risk #4): the real route handlers called as user B with user A's
 * ids. Every id-taking mutation route (`PUT`/`DELETE /api/recipes/<id>`, `POST /api/plan/meals`,
 * `POST /api/plan/meals/<id>/remove`, `PATCH /api/shopping-list/items/<id>`) plus the read logic
 * behind the recipe pages (`getRecipe`) and B's own list/plan/target reads. The app never filters by
 * `user_id`, so the handlers rely entirely on RLS through the session client; this file proves the
 * response contract and that A's data is untouched.
 *
 * Every test: A creates data through its own client and the real repositories -> a positive control
 * (the same call succeeds as the owner) -> B attempts the call through the handler -> the assertion
 * covers B's response AND A's data read back through A's client (a full `getRecipe` snapshot, so any
 * changed column shows up). The route test files mock only `@/lib/supabase`: `holder.client` and
 * `userId` are switched to A or B for the duration of each call (`asUser(user, call)`) and reset after.
 * Nothing else is mocked; no database or repository is replaced.
 * `src/test/isolation/rest-isolation.integration.test.ts` covers the same tables at the PostgREST
 * layer; there are no direct table tests here.
 *
 * "No existence oracle": for each route the response to a foreign id is compared with the response to
 * a random UUID (same status and body, or same `Location` path and `error` key), so a member cannot
 * tell another member's row from a missing one.
 *
 * Expected outcomes come from the handlers' documented contract (recipe and shopping item routes
 * answer `404 {error:"not_found"}` for a row that is not the caller's, the two plan form routes answer
 * `303` with an `error` key: `recipe_not_found` on add, `not_found` on remove) and from the policies
 * (RLS hides the row, so a delete/update matches 0 rows instead of failing). The response shapes
 * below were observed on a live run and are pinned: a foreign id behaves exactly like a random UUID
 * on every route (`404 {error:"not_found"}` for both recipe verbs and the item `PATCH`,
 * `303 ...?error=recipe_not_found|not_found` for the plan form routes); B's `PUT` is answered by
 * the handler's ownership pre-check (`getRecipePhotoPath` returns `null`), so the `save_recipe`
 * `P0002` backstop is not what this file exercises (rest-isolation covers it at the RPC layer); with
 * no `locals.user` every route answers `401 {error:"unauthorized"}` even when the client holds a
 * valid session. Where the handlers validate the body before ownership (`PUT` recipe, `PATCH`
 * item), every foreign-id request here carries a valid body, so the ownership check is what
 * answers; invalid-body-first behaviour is not asserted as isolation.
 *
 * Each `it` creates its own recipes and uses its own date in 2045 or 2046, so tests do not depend on
 * each other or on run order. A member has a single shopping list (`unique(user_id)`): a test that
 * needs a list builds a new one for its user, replacing the previous one. One file = two sign-ups.
 */

interface ErrorBody {
  error: string;
}

describe("API route isolation", () => {
  let a: TestUser;
  let b: TestUser;
  let EGG: string;

  beforeAll(async () => {
    ({ a, b } = await createUserPair());
    holder.client = a.supabase;
    ({ jajko: EGG } = await seedIngredientIds(a.supabase, ["jajko"]));
  });

  /** Runs `call` as `user` (client and identity), then restores the default holder client. */
  async function asUser<T>(user: TestUser, call: (userId: string) => T | Promise<T>): Promise<T> {
    holder.client = user.supabase;
    try {
      return await call(user.userId);
    } finally {
      holder.client = a.supabase;
    }
  }

  function payloadOf(name: string, servings = "2"): string {
    return JSON.stringify({
      name,
      servings,
      steps: "",
      ingredients: [{ ingredientId: EGG, quantity: "2", unit: "piece" }],
    });
  }

  function newRecipe(user: TestUser, prefix: string): Promise<string> {
    return saveEggRecipe(user, EGG, prefix);
  }

  function putRecipe(user: TestUser, id: string, payload: string): Promise<Response> {
    return asUser(user, (userId) =>
      PUT(
        routeContext({ request: multipartRequest(`/api/recipes/${id}`, "PUT", { payload }), userId, params: { id } }),
      ),
    );
  }

  function deleteRecipe(user: TestUser, id: string): Promise<Response> {
    return asUser(user, (userId) =>
      DELETE(
        routeContext({
          request: new Request(`http://localhost/api/recipes/${id}`, { method: "DELETE" }),
          userId,
          params: { id },
        }),
      ),
    );
  }

  function addToPlan(user: TestUser, fields: Record<string, string>): Promise<Response> {
    return asUser(user, (userId) => addMeal(routeContext({ request: formRequest("/api/plan/meals", fields), userId })));
  }

  function removeFromPlan(user: TestUser, id: string, date: string): Promise<Response> {
    return asUser(user, (userId) =>
      removeMeal(
        routeContext({ request: formRequest(`/api/plan/meals/${id}/remove`, { date }), userId, params: { id } }),
      ),
    );
  }

  function patchItem(user: TestUser, id: string, checked: boolean): Promise<Response> {
    return asUser(user, (userId) =>
      tickItem(
        routeContext({
          request: jsonRequest(`/api/shopping-list/items/${id}`, "PATCH", { checked }),
          userId,
          params: { id },
        }),
      ),
    );
  }

  /** Plans `recipeId` on `date` for `user` and builds the user's (single) shopping list from that day. */
  async function buildList(user: TestUser, recipeId: string, date: string) {
    await addMealToPlan(user.supabase, { date, recipeId, servings: 1 });
    await createShoppingList(user.supabase, [date]);
    const list = await getCurrentShoppingList(user.supabase);
    if (list === null || list.items.length === 0) {
      throw new Error("Expected the shopping list to have items");
    }
    return list;
  }

  /** The ids of the entries on `date` in `user`'s plan. */
  async function entryIdsOn(user: TestUser, date: string): Promise<string[]> {
    return (await getDayPlan(user.supabase, date)).meals.map((meal) => meal.id);
  }

  /** Status, `Location` path and `error` key of a 303: what must be identical for foreign and missing ids. */
  function redirectShape(response: Response) {
    const target = redirectTarget(response);
    return { status: target.status, pathname: target.pathname, error: target.searchParams.get("error") };
  }

  it("PUT /api/recipes/<id>: B gets 404 not_found for A's recipe and A's recipe is unchanged", async () => {
    const id = await newRecipe(a, "PUT target");
    const renamed = uniqueName("Renamed by A");
    const control = await putRecipe(a, id, payloadOf(renamed, "3"));
    expect(control.status).toBe(200);
    expect(await control.json()).toEqual({ id });
    const before = await getRecipe(a.supabase, id);
    expect(before?.name).toBe(renamed);
    expect(before?.servings).toBe(3);

    const attempt = await putRecipe(b, id, payloadOf(uniqueName("Hijacked by B"), "9"));

    expect(attempt.status).toBe(404);
    expect(await attempt.json()).toEqual({ error: "not_found" });
    expect(await getRecipe(a.supabase, id)).toEqual(before);

    const missing = await putRecipe(b, crypto.randomUUID(), payloadOf(uniqueName("Hijacked by B")));
    expect(missing.status).toBe(attempt.status);
    expect(await missing.json()).toEqual({ error: "not_found" });
  });

  it("DELETE /api/recipes/<id>: B gets 404 (not 204) for A's recipe and A's recipe still exists", async () => {
    const throwaway = await newRecipe(a, "DELETE control");
    const id = await newRecipe(a, "DELETE target");
    const control = await deleteRecipe(a, throwaway);
    expect(control.status).toBe(204);
    expect(await getRecipe(a.supabase, throwaway)).toBeNull();
    const before = await getRecipe(a.supabase, id);
    expect(before).not.toBeNull();

    const attempt = await deleteRecipe(b, id);

    expect(attempt.status).toBe(404);
    expect(await attempt.json()).toEqual({ error: "not_found" });
    expect(await getRecipe(a.supabase, id)).toEqual(before);

    const missing = await deleteRecipe(b, crypto.randomUUID());
    expect(missing.status).toBe(attempt.status);
    expect(await missing.json()).toEqual({ error: "not_found" });
  });

  it("POST /api/plan/meals: B planning A's recipe gets 303 recipe_not_found and no entry is created", async () => {
    const recipeId = await newRecipe(a, "Plan add target");
    const ownDate = "2045-10-01";
    const foreignDate = "2045-10-02";
    const control = redirectTarget(await addToPlan(a, { date: ownDate, recipeId, servings: "1" }));
    expect(control.status).toBe(303);
    expect(control.pathname).toBe(`/plan/${ownDate}`);
    expect(control.searchParams.get("added")).toBe("1");
    expect(await entryIdsOn(a, ownDate)).toHaveLength(1);

    const attempt = await addToPlan(b, { date: foreignDate, recipeId, servings: "1" });

    expect(redirectShape(attempt)).toEqual({
      status: 303,
      pathname: `/plan/${foreignDate}/add`,
      error: "recipe_not_found",
    });
    expect(await entryIdsOn(b, foreignDate)).toHaveLength(0);
    // Nothing landed in A's plan either, and A's recipe is untouched.
    expect(await entryIdsOn(a, foreignDate)).toHaveLength(0);
    expect(await getRecipe(a.supabase, recipeId)).not.toBeNull();

    const missing = await addToPlan(b, { date: foreignDate, recipeId: crypto.randomUUID(), servings: "1" });
    expect(redirectShape(missing)).toEqual(redirectShape(attempt));
  });

  it("POST /api/plan/meals/<id>/remove: B gets 303 not_found for A's entry and the entry stays in A's plan", async () => {
    const recipeId = await newRecipe(a, "Plan remove target");
    const date = "2045-10-03";
    const controlEntry = await addMealToPlan(a.supabase, { date, recipeId, servings: 1 });
    const control = redirectTarget(await removeFromPlan(a, controlEntry.id, date));
    expect(control.status).toBe(303);
    expect(control.pathname).toBe(`/plan/${date}`);
    expect(control.searchParams.get("removed")).toBe("1");
    expect(await entryIdsOn(a, date)).toHaveLength(0);
    const entry = await addMealToPlan(a.supabase, { date, recipeId, servings: 2.5 });
    const before = await getDayPlan(a.supabase, date);
    expect(before.meals.map((meal) => meal.id)).toEqual([entry.id]);

    const attempt = await removeFromPlan(b, entry.id, date);

    expect(redirectShape(attempt)).toEqual({ status: 303, pathname: `/plan/${date}`, error: "not_found" });
    expect(await getDayPlan(a.supabase, date)).toEqual(before);

    const missing = await removeFromPlan(b, crypto.randomUUID(), date);
    expect(redirectShape(missing)).toEqual(redirectShape(attempt));
  });

  it("PATCH /api/shopping-list/items/<id>: B gets 404 not_found for A's item and A's checked flag is unchanged", async () => {
    const recipeId = await newRecipe(a, "Shopping target");
    const list = await buildList(a, recipeId, "2045-10-04");
    // `buildList` guarantees at least one item.
    const item = list.items[0];
    expect(item.checked).toBe(false);

    // Positive control: A ticks its own item (and unticks it, so the next steps start from a known state).
    const ticked = await patchItem(a, item.id, true);
    expect(ticked.status).toBe(200);
    expect(await ticked.json()).toEqual({ id: item.id, checked: true });
    expect((await getCurrentShoppingList(a.supabase))?.items.find((row) => row.id === item.id)?.checked).toBe(true);

    // B tries to flip it back to false while it is true...
    const untick = await patchItem(b, item.id, false);
    expect(untick.status).toBe(404);
    expect(await untick.json()).toEqual({ error: "not_found" });
    expect((await getCurrentShoppingList(a.supabase))?.items.find((row) => row.id === item.id)?.checked).toBe(true);

    // ...and, after A unticks it, to set it to true.
    const unticked = await patchItem(a, item.id, false);
    expect(unticked.status).toBe(200);
    const tick = await patchItem(b, item.id, true);
    expect(tick.status).toBe(404);
    expect(await tick.json()).toEqual({ error: "not_found" });
    expect(await getCurrentShoppingList(a.supabase)).toEqual(list);

    const missing = await patchItem(b, crypto.randomUUID(), true);
    expect(missing.status).toBe(tick.status);
    expect(await missing.json()).toEqual({ error: "not_found" });
  });

  it("getRecipe (the logic behind the recipe pages): B gets null for A's recipe, A gets it", async () => {
    const id = await newRecipe(a, "Page read target");

    expect((await getRecipe(a.supabase, id))?.id).toBe(id);
    expect(await getRecipe(b.supabase, id)).toBeNull();
    expect(await getRecipe(b.supabase, crypto.randomUUID())).toBeNull();
    expect(await getRecipe(b.supabase, "not-a-uuid")).toBeNull();
    expect((await listRecipes(b.supabase)).map((recipe) => recipe.id)).not.toContain(id);
    expect((await listRecipes(a.supabase)).map((recipe) => recipe.id)).toContain(id);
  });

  it("B's own reads of list, plan and target contain none of A's rows", async () => {
    const date = "2045-10-05";
    const range = ["2045-10-01", "2045-10-31"] as const;
    const aRecipe = await newRecipe(a, "Reads A");
    const bRecipe = await newRecipe(b, "Reads B");

    // B's own state first, before A has anything on that date (an earlier test may already have
    // given B a shopping list, so nothing here assumes B starts empty).
    const bListBefore = await getCurrentShoppingList(b.supabase);
    const bMealsBefore = (await getDayPlan(b.supabase, date)).meals;
    const bTargetBefore = await getTargetForDate(b.supabase, date);
    const bCountBefore = (await countPlanMealsByDate(b.supabase, ...range)).get(date);

    const aList = await buildList(a, aRecipe, date);
    const aEntries = await entryIdsOn(a, date);
    expect(aEntries).toHaveLength(1);
    await saveTargetFromToday(a.supabase, { kcalTarget: 1800, mealsPerDay: 3 }, date);

    // A's rows exist for the same date: B's reads are exactly what they were and hold none of A's ids.
    const aItemIds = new Set(aList.items.map((item) => item.id));
    const bListDuring = await getCurrentShoppingList(b.supabase);
    expect(bListDuring).toEqual(bListBefore);
    expect(bListDuring?.id).not.toBe(aList.id);
    expect(bListDuring?.items.some((item) => aItemIds.has(item.id))).not.toBe(true);
    const bMealsDuring = (await getDayPlan(b.supabase, date)).meals;
    expect(bMealsDuring).toEqual(bMealsBefore);
    expect(bMealsDuring.map((meal) => meal.id)).not.toContain(aEntries[0]);
    expect(await getTargetForDate(b.supabase, date)).toEqual(bTargetBefore);
    expect((await countPlanMealsByDate(b.supabase, ...range)).get(date)).toBe(bCountBefore);

    // With its own rows, B sees exactly those and nothing of A's.
    const bList = await buildList(b, bRecipe, date);
    await saveTargetFromToday(b.supabase, { kcalTarget: 2600, mealsPerDay: 5 }, date);

    expect(bList.id).not.toBe(aList.id);
    expect(bList.items.some((item) => aItemIds.has(item.id))).toBe(false);
    const bMeals = (await getDayPlan(b.supabase, date)).meals;
    const bBeforeIds = new Set(bMealsBefore.map((meal) => meal.id));
    const bNewMeals = bMeals.filter((meal) => !bBeforeIds.has(meal.id));
    expect(bNewMeals).toHaveLength(1);
    expect(bNewMeals[0]?.recipeId).toBe(bRecipe);
    expect(bMeals.map((meal) => meal.id)).not.toContain(aEntries[0]);
    expect((await getTargetForDate(b.supabase, date))?.kcalTarget).toBe(2600);
    expect((await countPlanMealsByDate(b.supabase, ...range)).get(date)).toBe((bCountBefore ?? 0) + 1);
    // A still sees only its own.
    expect((await getCurrentShoppingList(a.supabase))?.id).toBe(aList.id);
    expect((await getTargetForDate(a.supabase, date))?.kcalTarget).toBe(1800);
    expect(await entryIdsOn(a, date)).toEqual(aEntries);
  });

  it("every id-taking mutation route answers 401 without a user and changes nothing", async () => {
    const recipeId = await newRecipe(a, "Unauthenticated target");
    const date = "2046-01-01";
    const list = await buildList(a, recipeId, date);
    const item = list.items[0];
    const entryId = (await entryIdsOn(a, date)).at(0);
    if (entryId === undefined) {
      throw new Error(`Expected A's plan on ${date} to have an entry`);
    }
    const recipeBefore = await getRecipe(a.supabase, recipeId);
    const planBefore = await getDayPlan(a.supabase, date);

    // The client is A's (a valid session) but `locals.user` is missing, so the handler's own
    // identity check is the only thing that can stop the call.
    // Thunks, so the calls start one after the other (each awaited in the loop below), not all at once.
    const calls: [string, () => Response | Promise<Response>][] = [
      [
        "PUT recipe",
        () =>
          PUT(
            routeContext({
              request: multipartRequest(`/api/recipes/${recipeId}`, "PUT", { payload: payloadOf("Anonymous edit") }),
              params: { id: recipeId },
            }),
          ),
      ],
      [
        "DELETE recipe",
        () =>
          DELETE(
            routeContext({
              request: new Request(`http://localhost/api/recipes/${recipeId}`, { method: "DELETE" }),
              params: { id: recipeId },
            }),
          ),
      ],
      [
        "POST plan add",
        () =>
          addMeal(
            routeContext({
              request: formRequest("/api/plan/meals", { date: "2046-01-02", recipeId, servings: "1" }),
            }),
          ),
      ],
      [
        "POST plan remove",
        () =>
          removeMeal(
            routeContext({
              request: formRequest(`/api/plan/meals/${entryId}/remove`, { date }),
              params: { id: entryId },
            }),
          ),
      ],
      [
        "PATCH shopping item",
        () =>
          tickItem(
            routeContext({
              request: jsonRequest(`/api/shopping-list/items/${item.id}`, "PATCH", { checked: true }),
              params: { id: item.id },
            }),
          ),
      ],
    ];
    for (const [label, call] of calls) {
      const response = await call();
      expect(response.status, label).toBe(401);
      expect((await response.json()) as ErrorBody, label).toEqual({ error: "unauthorized" });
    }

    expect(await getRecipe(a.supabase, recipeId)).toEqual(recipeBefore);
    expect(await getDayPlan(a.supabase, date)).toEqual(planBefore);
    expect(await entryIdsOn(a, "2046-01-02")).toHaveLength(0);
    expect(await getCurrentShoppingList(a.supabase)).toEqual(list);
  });
});
