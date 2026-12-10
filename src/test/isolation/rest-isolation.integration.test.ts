import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/db/database.types";
import { createAssistantRepository } from "@/lib/assistant/repository";
import { saveTargetFromToday } from "@/lib/services/daily-targets-repository";
import { addMealToPlan } from "@/lib/services/meal-plan-repository";
import { createShoppingList } from "@/lib/services/shopping-list-repository";
import { saveEggRecipe } from "@/test/integration/fixtures";
import {
  createAnonClient,
  createUserPair,
  seedIngredientIds,
  uniqueName,
  type TestUser,
} from "@/test/integration/supabase";

/*
 * Data isolation at the database REST / RPC layer (Risk #4): user B, signed in, cannot read, change
 * or delete user A's rows on any user-owned table, and an anonymous client cannot touch any of them.
 * The app never filters by `user_id`, so isolation rests entirely on RLS; only a two-user test
 * catches a dropped or loosened policy. No app route is involved: the clients talk to PostgREST
 * directly, the way a member with their own session token could.
 *
 * Every test follows the same shape: A creates data through its own client and the real
 * repositories -> a positive control proves the query works for A -> B attempts the operation ->
 * the assertion covers B's result AND A's data read back through A's client. There is no service-role
 * client, so "A's data is intact" is always A reading it again (a full-row snapshot, so any changed
 * column shows up). Nothing is mocked.
 *
 * Expected outcomes come from the policies and grants in supabase/migrations (own-row policies for
 * `authenticated`, FK ownership checks inside the insert/update policies, the `update (checked)`
 * column grant on shopping_list_items, `P0002` raised by save_recipe, no policy at all for `anon`).
 * The response shapes below were observed on a live run and are pinned:
 *   - a verb whose policy hides the row (select, update, delete on A's row) is not an error: the
 *     query succeeds and matches 0 rows, so those tests assert the empty result and A's state;
 *   - an insert or update whose new row would violate a WITH CHECK fails with `42501`;
 *   - an upsert onto A's id as B fails with `42501` (DO UPDATE needs the existing row to pass the
 *     update policy, or the column privilege);
 *   - `save_recipe` on A's id fails with `P0002`;
 *   - B updating its own `shopping_list_items.amounts` / `list_id` fails with `42501` (column grant);
 *     updating `checked` works;
 *   - `anon` has table privileges but no policy: select returns an empty result (no error), insert
 *     fails with `42501`, update/delete match 0 rows, except UPDATE on `shopping_list_items`, whose
 *     table privilege is revoked from `anon` in the migration, so it fails with `42501`. All three
 *     functions (`save_recipe`, `replace_shopping_list`, `ai_cost_this_month`) fail with `42501`;
 *   - the shared `ingredients` catalog: any member may update the four nutrition columns of any row
 *     (policy + `update (kcal_per_100g, ...)` column grant), a `name` update fails with `42501`, a delete
 *     matches 0 rows, anon's update matches 0 rows, and values outside the table's CHECK constraints
 *     fail with `23514`.
 *
 * What is pinned for tables without an update policy (meal_plan_entries, shopping_lists, ai_usage) or
 * without a delete policy (shopping_list_items, daily_targets, assistant_drafts, ai_usage): B's
 * update/delete matching 0 rows, which with no policy for anyone pins the append-only design
 * ("append-only pin"); A's own DELETE matching 0 rows where no delete policy exists; A's own UPDATE
 * attempt is pinned only where an `ownPatch` exists (the owner control), not for the tables without
 * an update policy. A later policy change there is then a deliberate edit here. The `ownPatch` of
 * `assistant_drafts` is a legal status change (`pending -> rejected`), not an edit of the draft's
 * content: a trigger refuses any change to the content and any other transition (see
 * src/lib/assistant/drafts.integration.test.ts), so "B cannot give its own row to A" there is refused
 * by that trigger (`42501`) before the WITH CHECK is evaluated.
 *
 * One case is destructive if its policy regresses: "unit_conversions: B cannot change or delete a
 * conversion" attacks a shared seed row, because members have no insert policy on that table and so
 * cannot create a row of their own to attack. A policy regression would rewrite or delete a conversion
 * that parallel test files rely on (a red cascade until `npx supabase db reset`). It is kept because
 * it is the only way to pin that policy. The ingredient case does not have this problem: it attacks a
 * catalog row the test inserted itself.
 *
 * Each `it` seeds its own rows under run-unique names and its own dates in 2046, so tests do not
 * depend on each other. A member has a single shopping list (`unique(user_id)`): a test that needs a
 * list builds a new one for its user, replacing the previous one; the tests of this file run in
 * order, so that never overlaps. One file = two sign-ups (A and B).
 */

// The shape of a PostgREST response, without the per-table row types: the table-driven helpers below
// run the same statements against many tables, so they are deliberately not typed by table name.
interface RestError {
  code: string;
  message: string;
}
interface RestResult {
  data: Record<string, unknown>[] | null;
  count: number | null;
  error: RestError | null;
}
interface RestQuery extends PromiseLike<RestResult> {
  eq(column: string, value: unknown): RestQuery;
  select(columns?: string, options?: { count?: "exact"; head?: boolean }): RestQuery;
}
interface RestTable {
  select(columns?: string, options?: { count?: "exact"; head?: boolean }): RestQuery;
  insert(values: Record<string, unknown>): RestQuery;
  update(values: Record<string, unknown>): RestQuery;
  upsert(values: Record<string, unknown>): RestQuery;
  delete(): RestQuery;
}

function rest(client: SupabaseClient<Database>, table: string): RestTable {
  return (client as unknown as { from(name: string): RestTable }).from(table);
}

/** Rows of `table` the client can see with `column = value`, or `{}` filters for every visible row. Throws on error. */
async function visibleRows(client: SupabaseClient<Database>, table: string, filters: Record<string, unknown> = {}) {
  let query = rest(client, table).select();
  for (const [column, value] of Object.entries(filters)) {
    query = query.eq(column, value);
  }
  const { data, error } = await query;
  if (error) {
    throw new Error(`Select from ${table} failed: ${error.message}`);
  }
  return data ?? [];
}

/** The full row as the client sees it, or `undefined` when it is invisible to that client. */
async function snapshot(
  client: SupabaseClient<Database>,
  table: string,
  id: string,
): Promise<Record<string, unknown> | undefined> {
  const rows: (Record<string, unknown> | undefined)[] = await visibleRows(client, table, { id });
  return rows[0];
}

/** How many rows of `table` the client can see (`user_id = ownerId` when given). Throws on error. */
async function countVisible(client: SupabaseClient<Database>, table: string, ownerId?: string): Promise<number> {
  let query = rest(client, table).select("id", { count: "exact", head: true });
  if (ownerId !== undefined) {
    query = query.eq("user_id", ownerId);
  }
  const { count, error } = await query;
  if (error) {
    throw new Error(`Count of ${table} failed: ${error.message}`);
  }
  return count ?? 0;
}

/** An update or delete the policies hide: the call succeeds and matches no row. */
function expectNothingMatched(result: RestResult): void {
  expect(result.error).toBeNull();
  expect(result.data).toEqual([]);
}

/** A statement the policies, grants or function ACLs refuse with `insufficient_privilege`. */
function expectRefused(result: { error: RestError | null }): void {
  expect(result.error?.code).toBe("42501");
}

// --- Seeding (always through the owner's own client) ---

let EGG: string;
let dayCounter = 0;

/** A date in 2046 never used before in this file (`YYYY-MM-DD`). */
function nextDate(): string {
  dayCounter += 1;
  return new Date(Date.UTC(2046, 0, dayCounter)).toISOString().slice(0, 10);
}

function seedRecipe(user: TestUser): Promise<string> {
  return saveEggRecipe(user, EGG, "Isolation");
}

async function seedRecipeLine(user: TestUser): Promise<string> {
  const recipeId = await seedRecipe(user);
  const { data, error } = await user.supabase
    .from("recipe_ingredients")
    .select("id")
    .eq("recipe_id", recipeId)
    .single();
  if (error) {
    throw new Error(`Seeding a recipe line failed: ${error.message}`);
  }
  return data.id;
}

async function seedPlanEntry(user: TestUser): Promise<{ id: string; recipeId: string; date: string }> {
  const recipeId = await seedRecipe(user);
  const date = nextDate();
  const { id } = await addMealToPlan(user.supabase, { date, recipeId, servings: 1 });
  return { id, recipeId, date };
}

/** Builds (and thereby replaces) the user's single shopping list from one planned meal; one item (jajko). */
async function seedList(user: TestUser): Promise<{ id: string; itemId: string }> {
  const { date } = await seedPlanEntry(user);
  const { id } = await createShoppingList(user.supabase, [date]);
  const { data, error } = await user.supabase.from("shopping_list_items").select("id").eq("list_id", id).single();
  if (error) {
    throw new Error(`Seeding a shopping list item failed: ${error.message}`);
  }
  return { id, itemId: data.id };
}

async function seedTarget(user: TestUser): Promise<string> {
  const date = nextDate();
  await saveTargetFromToday(user.supabase, { kcalTarget: 2000, mealsPerDay: 3 }, date);
  const { data, error } = await user.supabase.from("daily_targets").select("id").eq("effective_from", date).single();
  if (error) {
    throw new Error(`Seeding a daily target failed: ${error.message}`);
  }
  return data.id;
}

async function seedDraft(user: TestUser): Promise<string> {
  const draft = await createAssistantRepository(user.supabase).createDraft({
    action: "isolation_test",
    payload: { marker: uniqueName("payload") },
    summary: uniqueName("draft"),
  });
  return draft.id;
}

async function seedUsage(user: TestUser): Promise<string> {
  // Cost 0: a real cost would inflate the global monthly sum other tests may read.
  const { data, error } = await user.supabase
    .from("ai_usage")
    .insert({ model: "isolation-test", cost_usd: 0 })
    .select("id")
    .single();
  if (error) {
    throw new Error(`Seeding AI usage failed: ${error.message}`);
  }
  return data.id;
}

// --- Table cases ---

interface TableCase {
  table: string;
  /** Whether the table has its own `user_id` column (the others are owned through a parent row). */
  hasUserId: boolean;
  /** Creates a row owned by `user`; returns its id. */
  seed: (user: TestUser) => Promise<string>;
  /** A valid insert body for `user` (parents are the user's own); `user_id` is `ownerId` where the table has one. */
  insertBody: (user: TestUser, ownerId: string) => Promise<Record<string, unknown>>;
  /** What B tries to write over A's row, including the owner or status where there is one. Valid for the CHECK constraints. */
  foreignPatch: (bUserId: string) => Record<string, unknown>;
  /** Makes room for one more row of the user's own where the table allows a single row per user. */
  freeOwnSlot?: (user: TestUser) => Promise<void>;
  /** What the owner may change in place; `null` when the table has no update policy. */
  ownPatch: Record<string, unknown> | null;
  /** Whether the owner may delete a row (a delete policy exists). */
  ownDelete: boolean;
  /** `anon` has its table UPDATE privilege revoked (migration), so its update is refused instead of matching 0 rows. */
  anonUpdateRefused?: boolean;
}

const AMOUNTS = [{ unit: "piece", quantity: 1, grams: 60, reason: null }];

const OWNED_TABLES: TableCase[] = [
  {
    table: "recipes",
    hasUserId: true,
    seed: seedRecipe,
    insertBody: (_user, ownerId) =>
      Promise.resolve({ name: uniqueName("Forged"), servings: 1, steps: "", user_id: ownerId }),
    foreignPatch: (bUserId) => ({ name: "hijacked", user_id: bUserId }),
    ownPatch: { name: "renamed by owner" },
    ownDelete: true,
  },
  {
    table: "recipe_ingredients",
    hasUserId: false,
    seed: seedRecipeLine,
    insertBody: async (user) => ({
      recipe_id: await seedRecipe(user),
      ingredient_id: EGG,
      quantity: 1,
      unit: "g",
      position: 2,
    }),
    foreignPatch: () => ({ quantity: 999 }),
    ownPatch: { quantity: 3 },
    ownDelete: true,
  },
  {
    table: "meal_plan_entries",
    hasUserId: true,
    seed: async (user) => (await seedPlanEntry(user)).id,
    insertBody: async (user, ownerId) => ({
      user_id: ownerId,
      plan_date: nextDate(),
      recipe_id: await seedRecipe(user),
      servings: 1,
    }),
    foreignPatch: (bUserId) => ({ servings: 20, user_id: bUserId }),
    ownPatch: null,
    ownDelete: true,
  },
  {
    table: "shopping_lists",
    hasUserId: true,
    seed: async (user) => (await seedList(user)).id,
    insertBody: (_user, ownerId) => Promise.resolve({ user_id: ownerId, plan_dates: [nextDate()] }),
    // `unique(user_id)`: the owner control needs the user's current list out of the way.
    freeOwnSlot: async (user) => {
      const { error } = await rest(user.supabase, "shopping_lists").delete().eq("user_id", user.userId);
      if (error) {
        throw new Error(`Freeing the shopping list slot failed: ${error.message}`);
      }
    },
    foreignPatch: (bUserId) => ({ plan_dates: ["2046-12-31"], user_id: bUserId }),
    ownPatch: null,
    ownDelete: true,
  },
  {
    table: "shopping_list_items",
    hasUserId: false,
    seed: async (user) => (await seedList(user)).itemId,
    insertBody: async (user) => ({
      list_id: (await seedList(user)).id,
      ingredient_name: "forged item",
      amounts: AMOUNTS,
      position: 2,
    }),
    foreignPatch: () => ({ checked: true }),
    ownPatch: { checked: true },
    ownDelete: false,
    anonUpdateRefused: true,
  },
  {
    table: "daily_targets",
    hasUserId: true,
    seed: seedTarget,
    insertBody: (_user, ownerId) =>
      Promise.resolve({ user_id: ownerId, effective_from: nextDate(), kcal_target: 2000, meals_per_day: 3 }),
    foreignPatch: (bUserId) => ({ kcal_target: 6000, user_id: bUserId }),
    ownPatch: { kcal_target: 2500 },
    ownDelete: false,
  },
  {
    table: "assistant_drafts",
    hasUserId: true,
    seed: seedDraft,
    insertBody: (_user, ownerId) =>
      Promise.resolve({ user_id: ownerId, action: "isolation_test", payload: { forged: true }, summary: "forged" }),
    foreignPatch: (bUserId) => ({ status: "applied", summary: "hijacked", user_id: bUserId }),
    // A legal edge (the guard trigger refuses edits of content and any other transition).
    ownPatch: { status: "rejected", decided_at: "2046-01-01T00:00:00+00:00" },
    ownDelete: false,
  },
  {
    table: "ai_usage",
    hasUserId: true,
    seed: seedUsage,
    insertBody: (_user, ownerId) => Promise.resolve({ user_id: ownerId, model: "isolation-test", cost_usd: 0 }),
    foreignPatch: (bUserId) => ({ cost_usd: 0, user_id: bUserId }),
    ownPatch: null,
    ownDelete: false,
  },
];

describe("database isolation between two users (REST and RPC)", () => {
  let a: TestUser;
  let b: TestUser;
  let anon: SupabaseClient<Database>;

  beforeAll(async () => {
    ({ a, b } = await createUserPair());
    anon = createAnonClient();
    EGG = (await seedIngredientIds(a.supabase, ["jajko"])).jajko;
  });

  describe.each(OWNED_TABLES)("$table", (c) => {
    it("select: A reads its own row; B finds it neither by id nor by user_id and lists only its own rows", async () => {
      const aId = await c.seed(a);
      const bId = await c.seed(b);

      // Control: the query works for A.
      expect(await visibleRows(a.supabase, c.table, { id: aId })).toHaveLength(1);

      expect(await visibleRows(b.supabase, c.table, { id: aId })).toEqual([]);
      if (c.hasUserId) {
        expect(await visibleRows(b.supabase, c.table, { user_id: a.userId })).toEqual([]);
      }
      // B is not blind: it sees its own row and none of A's in an unfiltered read.
      const bIds = (await visibleRows(b.supabase, c.table)).map((row) => row.id);
      expect(bIds).toContain(bId);
      expect(bIds).not.toContain(aId);
    });

    it("update: B changes nothing of A's row, even owner and status fields", async () => {
      const aId = await c.seed(a);
      const before = await snapshot(a.supabase, c.table, aId);
      expect(before).toBeDefined();

      const result = await rest(b.supabase, c.table).update(c.foreignPatch(b.userId)).eq("id", aId).select();

      expectNothingMatched(result);
      expect(await snapshot(a.supabase, c.table, aId)).toEqual(before);
      // Control: where an update policy exists, A itself can change the row, so the 0 rows above are about ownership.
      if (c.ownPatch !== null) {
        const own = await rest(a.supabase, c.table).update(c.ownPatch).eq("id", aId).select();
        expect(own.error).toBeNull();
        expect(own.data).toHaveLength(1);
        expect(await snapshot(a.supabase, c.table, aId)).toMatchObject(c.ownPatch);
      }
      // Without an `ownPatch` the table has no update policy: B's 0 rows above is an append-only pin.
    });

    it("delete: B removes nothing of A's row", async () => {
      const aId = await c.seed(a);
      const before = await snapshot(a.supabase, c.table, aId);
      expect(before).toBeDefined();

      const result = await rest(b.supabase, c.table).delete().eq("id", aId).select();

      expectNothingMatched(result);
      expect(await snapshot(a.supabase, c.table, aId)).toEqual(before);

      // Control: the owner can delete where a delete policy exists, and cannot where the table is append-only.
      const own = await rest(a.supabase, c.table).delete().eq("id", aId).select();
      if (c.ownDelete) {
        expect(own.error).toBeNull();
        expect(own.data).toHaveLength(1);
        expect(await snapshot(a.supabase, c.table, aId)).toBeUndefined();
      } else {
        // Append-only pin: no delete policy for anyone.
        expectNothingMatched(own);
        expect(await snapshot(a.supabase, c.table, aId)).toEqual(before);
      }
    });

    if (c.hasUserId) {
      it("insert: B cannot create a row owned by A", async () => {
        await c.seed(a);
        // Control: the identical insert with B's own user_id succeeds, so the refusal below is about the owner.
        await c.freeOwnSlot?.(b);
        const own = await rest(b.supabase, c.table).insert(await c.insertBody(b, b.userId));
        expect(own.error).toBeNull();

        const countBefore = await countVisible(a.supabase, c.table, a.userId);
        const body = await c.insertBody(b, a.userId);

        const result = await rest(b.supabase, c.table).insert(body);

        expectRefused(result);
        expect(await countVisible(a.supabase, c.table, a.userId)).toBe(countBefore);
      });
    }

    if (c.hasUserId && c.ownPatch !== null) {
      it("update: B cannot give its own row to A", async () => {
        const bId = await c.seed(b);
        const countBefore = await countVisible(a.supabase, c.table, a.userId);

        const result = await rest(b.supabase, c.table).update({ user_id: a.userId }).eq("id", bId).select();

        expectRefused(result);
        // The row is still B's (B sees it) and A gained nothing.
        expect(await snapshot(b.supabase, c.table, bId)).toMatchObject({ user_id: b.userId });
        expect(await countVisible(a.supabase, c.table, a.userId)).toBe(countBefore);
      });
    }

    it("upsert: B with A's id changes nothing of A's row", async () => {
      const aId = await c.seed(a);
      const before = await snapshot(a.supabase, c.table, aId);
      expect(before).toBeDefined();
      const body = { ...(await c.insertBody(b, b.userId)), id: aId };

      const result = await rest(b.supabase, c.table).upsert(body);

      expectRefused(result);
      expect(await snapshot(a.supabase, c.table, aId)).toEqual(before);
    });
  });

  describe("rows owned through a parent (foreign keys are not subject to RLS)", () => {
    it("recipe_ingredients: B cannot add a line to A's recipe", async () => {
      const aRecipeId = await seedRecipe(a);
      const linesBefore = await visibleRows(a.supabase, "recipe_ingredients", { recipe_id: aRecipeId });
      expect(linesBefore).toHaveLength(1);

      const result = await rest(b.supabase, "recipe_ingredients").insert({
        recipe_id: aRecipeId,
        ingredient_id: EGG,
        quantity: 1,
        unit: "g",
        position: 2,
      });

      expectRefused(result);
      expect(await visibleRows(a.supabase, "recipe_ingredients", { recipe_id: aRecipeId })).toEqual(linesBefore);
    });

    it("recipe_ingredients: B cannot move its own line into A's recipe", async () => {
      const aRecipeId = await seedRecipe(a);
      const bLineId = await seedRecipeLine(b);
      const linesBefore = await visibleRows(a.supabase, "recipe_ingredients", { recipe_id: aRecipeId });

      const result = await rest(b.supabase, "recipe_ingredients")
        .update({ recipe_id: aRecipeId, position: 2 })
        .eq("id", bLineId)
        .select();

      expectRefused(result);
      expect(await visibleRows(a.supabase, "recipe_ingredients", { recipe_id: aRecipeId })).toEqual(linesBefore);
      // The line is still in B's own recipe.
      const bLine = await snapshot(b.supabase, "recipe_ingredients", bLineId);
      expect(bLine).toBeDefined();
      expect(bLine?.recipe_id).not.toBe(aRecipeId);
    });

    it("meal_plan_entries: B cannot plan A's recipe on its own day", async () => {
      const aRecipeId = await seedRecipe(a);
      const date = nextDate();
      // Control: B can plan its own recipe on that day, so the refusal below is about the recipe's owner.
      const bRecipeId = await seedRecipe(b);
      const own = await rest(b.supabase, "meal_plan_entries").insert({
        plan_date: date,
        recipe_id: bRecipeId,
        servings: 1,
      });
      expect(own.error).toBeNull();

      const result = await rest(b.supabase, "meal_plan_entries").insert({
        plan_date: date,
        recipe_id: aRecipeId,
        servings: 1,
      });

      expectRefused(result);
      const planned = await visibleRows(b.supabase, "meal_plan_entries", { plan_date: date });
      expect(planned.map((row) => row.recipe_id)).toEqual([bRecipeId]);
      // A's recipe has no plan entry from anyone.
      expect(await visibleRows(a.supabase, "meal_plan_entries", { recipe_id: aRecipeId })).toEqual([]);
    });

    it("shopping_list_items: B cannot add an item to A's list or move its own item there", async () => {
      const aList = await seedList(a);
      const bList = await seedList(b);
      const aItemsBefore = await visibleRows(a.supabase, "shopping_list_items", { list_id: aList.id });
      expect(aItemsBefore).toHaveLength(1);

      const insert = await rest(b.supabase, "shopping_list_items").insert({
        list_id: aList.id,
        ingredient_name: "forged item",
        amounts: AMOUNTS,
        position: 2,
      });
      const move = await rest(b.supabase, "shopping_list_items")
        .update({ list_id: aList.id })
        .eq("id", bList.itemId)
        .select();

      expectRefused(insert);
      // list_id is not in the `update (checked)` column grant, so the move is refused before any row check.
      expectRefused(move);
      expect(await visibleRows(a.supabase, "shopping_list_items", { list_id: aList.id })).toEqual(aItemsBefore);
      expect((await snapshot(b.supabase, "shopping_list_items", bList.itemId))?.list_id).toBe(bList.id);
    });

    it("shopping_list_items: B can tick its own item but cannot change its amounts; A's item is unaffected", async () => {
      const aList = await seedList(a);
      const bList = await seedList(b);
      const aItemBefore = await snapshot(a.supabase, "shopping_list_items", aList.itemId);
      const bItemBefore = await snapshot(b.supabase, "shopping_list_items", bList.itemId);
      expect(bItemBefore?.checked).toBe(false);

      const amounts = await rest(b.supabase, "shopping_list_items")
        .update({ amounts: [{ unit: "g", quantity: 9999, grams: 9999, reason: null }] })
        .eq("id", bList.itemId)
        .select();
      const tick = await rest(b.supabase, "shopping_list_items")
        .update({ checked: true })
        .eq("id", bList.itemId)
        .select();

      expectRefused(amounts);
      expect(amounts.error?.message).toBeTruthy();
      expect(tick.error).toBeNull();
      expect(tick.data).toHaveLength(1);
      expect(await snapshot(b.supabase, "shopping_list_items", bList.itemId)).toEqual({
        ...bItemBefore,
        checked: true,
      });
      expect(await snapshot(a.supabase, "shopping_list_items", aList.itemId)).toEqual(aItemBefore);
    });
  });

  describe("functions (security invoker)", () => {
    it("save_recipe: B updating A's recipe id gets P0002 and A's recipe and lines are unchanged", async () => {
      const aRecipeId = await seedRecipe(a);
      const recipeBefore = await snapshot(a.supabase, "recipes", aRecipeId);
      const linesBefore = await visibleRows(a.supabase, "recipe_ingredients", { recipe_id: aRecipeId });
      expect(linesBefore).toHaveLength(1);
      const args = {
        p_recipe_id: aRecipeId,
        p_name: "hijacked by B",
        p_servings: 9,
        p_steps: "overwritten",
        p_lines: [{ ingredient_id: EGG, quantity: 99, unit: "g" }],
      };

      // Control: the same call works for the owner (and is reverted below by comparing to the new state).
      const own = await a.supabase.rpc("save_recipe", { ...args, p_name: "renamed by A" });
      expect(own.error).toBeNull();
      expect(own.data).toBe(aRecipeId);
      const recipeAfterOwn = await snapshot(a.supabase, "recipes", aRecipeId);
      const linesAfterOwn = await visibleRows(a.supabase, "recipe_ingredients", { recipe_id: aRecipeId });
      expect(recipeAfterOwn?.name).toBe("renamed by A");
      expect(recipeBefore?.name).not.toBe("renamed by A");

      const result = await b.supabase.rpc("save_recipe", args);

      expect(result.error?.code).toBe("P0002");
      expect(result.data).toBeNull();
      expect(await snapshot(a.supabase, "recipes", aRecipeId)).toEqual(recipeAfterOwn);
      expect(await visibleRows(a.supabase, "recipe_ingredients", { recipe_id: aRecipeId })).toEqual(linesAfterOwn);
    });

    it("replace_shopping_list: B replacing its list leaves A's list and items untouched", async () => {
      const aList = await seedList(a);
      const bList = await seedList(b);
      const aListBefore = await snapshot(a.supabase, "shopping_lists", aList.id);
      const aItemsBefore = await visibleRows(a.supabase, "shopping_list_items", { list_id: aList.id });
      expect(aItemsBefore).toHaveLength(1);

      const result = await b.supabase.rpc("replace_shopping_list", {
        p_dates: ["2046-12-30"],
        p_gaps: [],
        p_items: [{ ingredient_id: EGG, ingredient_name: "jajko", amounts: AMOUNTS }],
      });

      // Control: it replaced B's own list (new id, the old one is gone), and only that.
      expect(result.error).toBeNull();
      expect(result.data).not.toBe(bList.id);
      expect(await snapshot(b.supabase, "shopping_lists", bList.id)).toBeUndefined();
      // B's visible lists are B's own (never A's), whether or not an earlier test left B a list.
      const bLists = await visibleRows(b.supabase, "shopping_lists");
      expect(bLists.map((row) => row.id)).toContain(result.data);
      expect(bLists.map((row) => row.id)).not.toContain(aList.id);
      expect(bLists.every((row) => row.user_id === b.userId)).toBe(true);
      expect((await visibleRows(b.supabase, "shopping_list_items")).map((row) => row.id)).not.toContain(aList.itemId);
      expect(await snapshot(a.supabase, "shopping_lists", aList.id)).toEqual(aListBefore);
      expect(await visibleRows(a.supabase, "shopping_list_items", { list_id: aList.id })).toEqual(aItemsBefore);
    });
  });

  describe("shared ingredient catalog (the intended exception)", () => {
    it("B can read ingredients and unit conversions", async () => {
      const ingredient = await visibleRows(b.supabase, "ingredients", { id: EGG });
      expect(ingredient).toHaveLength(1);
      expect(ingredient[0]?.name).toBe("jajko");
      // The generic conversions come from the catalog migration.
      expect((await visibleRows(b.supabase, "unit_conversions")).length).toBeGreaterThan(0);
    });

    /** A name-only catalog row created by `a` (the one allowed insert), so every case below only touches a row this test owns. */
    async function seedCatalogRow(): Promise<{ id: string; name: string }> {
      const name = uniqueName("Isolation catalog");
      const created = await a.supabase.from("ingredients").insert({ name }).select("id").single();
      if (created.error) {
        throw new Error(`Seeding a catalog ingredient failed: ${created.error.message}`);
      }
      return { id: created.data.id, name };
    }

    const NUTRITION_COLUMNS = {
      kcal_per_100g: 120,
      protein_per_100g: 4.5,
      fat_per_100g: 1.2,
      carbs_per_100g: 20.3,
    };

    it("ingredients: B can change the four nutrition values of A's row, and A sees the change", async () => {
      const { id, name } = await seedCatalogRow();
      const before = await snapshot(a.supabase, "ingredients", id);
      expect(before).toMatchObject({ name, kcal_per_100g: null });
      // The catalog is shared: B reads the same row.
      expect(await snapshot(b.supabase, "ingredients", id)).toEqual(before);

      const result = await rest(b.supabase, "ingredients").update(NUTRITION_COLUMNS).eq("id", id).select();

      expect(result.error).toBeNull();
      expect(result.data).toHaveLength(1);
      // Read back by the other member, not from the response of the call under test.
      expect(await snapshot(a.supabase, "ingredients", id)).toEqual({ ...before, ...NUTRITION_COLUMNS });
      // A member can correct a filled row again.
      const again = await rest(a.supabase, "ingredients")
        .update({ ...NUTRITION_COLUMNS, kcal_per_100g: 130 })
        .eq("id", id)
        .select();
      expect(again.error).toBeNull();
      expect(await snapshot(b.supabase, "ingredients", id)).toMatchObject({ kcal_per_100g: 130 });
    });

    it("ingredients: B cannot rename a catalog row (column privilege)", async () => {
      const { id } = await seedCatalogRow();
      const before = await snapshot(a.supabase, "ingredients", id);

      // Alone and next to an allowed column: the whole statement is refused, nothing is half applied.
      const rename = await rest(b.supabase, "ingredients").update({ name: "hijacked" }).eq("id", id).select();
      const mixed = await rest(b.supabase, "ingredients")
        .update({ ...NUTRITION_COLUMNS, name: "hijacked" })
        .eq("id", id)
        .select();

      expectRefused(rename);
      expectRefused(mixed);
      expect(await snapshot(a.supabase, "ingredients", id)).toEqual(before);
    });

    it("ingredients: B cannot delete a catalog row", async () => {
      const { id } = await seedCatalogRow();
      const before = await snapshot(a.supabase, "ingredients", id);

      const remove = await rest(b.supabase, "ingredients").delete().eq("id", id).select();

      expectNothingMatched(remove);
      expect(await snapshot(a.supabase, "ingredients", id)).toEqual(before);
    });

    it("ingredients: anon cannot change the nutrition values of a catalog row", async () => {
      const { id } = await seedCatalogRow();
      const before = await snapshot(a.supabase, "ingredients", id);

      const update = await rest(anon, "ingredients").update(NUTRITION_COLUMNS).eq("id", id).select();

      expectNothingMatched(update);
      expect(await snapshot(a.supabase, "ingredients", id)).toEqual(before);
    });

    it.each([
      ["kcal with a fraction", { kcal_per_100g: 120.5, protein_per_100g: 4, fat_per_100g: 1, carbs_per_100g: 20 }],
      ["kcal above 900", { kcal_per_100g: 901, protein_per_100g: 4, fat_per_100g: 1, carbs_per_100g: 20 }],
      ["negative kcal", { kcal_per_100g: -1, protein_per_100g: 4, fat_per_100g: 1, carbs_per_100g: 20 }],
      ["protein above 100", { kcal_per_100g: 400, protein_per_100g: 101, fat_per_100g: 0, carbs_per_100g: 0 }],
      ["fat above 100", { kcal_per_100g: 400, protein_per_100g: 0, fat_per_100g: 100.5, carbs_per_100g: 0 }],
      ["carbs above 100", { kcal_per_100g: 400, protein_per_100g: 0, fat_per_100g: 0, carbs_per_100g: 101.5 }],
      ["macros summing to 102", { kcal_per_100g: 400, protein_per_100g: 34, fat_per_100g: 34, carbs_per_100g: 34 }],
      ["only some of the four values", { kcal_per_100g: 120, protein_per_100g: 4 }],
    ])("ingredients: the database refuses %s", async (_label, values) => {
      const { id } = await seedCatalogRow();
      const before = await snapshot(a.supabase, "ingredients", id);

      const result = await rest(b.supabase, "ingredients").update(values).eq("id", id).select();

      // check_violation from ingredients_nutrition_ranges / ingredients_nutrition_all_or_none.
      expect(result.error?.code).toBe("23514");
      expect(await snapshot(a.supabase, "ingredients", id)).toEqual(before);
    });

    it("ingredients: the limits themselves are accepted (kcal 900, one macro 100, macros summing to 101)", async () => {
      const { id } = await seedCatalogRow();

      const edge = await rest(b.supabase, "ingredients")
        .update({ kcal_per_100g: 900, protein_per_100g: 100, fat_per_100g: 1, carbs_per_100g: 0 })
        .eq("id", id)
        .select();

      expect(edge.error).toBeNull();
      expect(await snapshot(a.supabase, "ingredients", id)).toMatchObject({
        kcal_per_100g: 900,
        protein_per_100g: 100,
        fat_per_100g: 1,
        carbs_per_100g: 0,
      });
    });

    it("unit_conversions: B cannot change or delete a conversion", async () => {
      // Destructive if the policy regresses: members cannot insert conversions, so this attacks a
      // shared seed row (see the file header). Kept because it is the only way to pin that policy.
      const before = await visibleRows(b.supabase, "unit_conversions");
      expect(before.length).toBeGreaterThan(0);
      const first = before.at(0);
      const id = first?.id;
      if (typeof id !== "string") {
        throw new Error("Expected a unit conversion with a string id");
      }

      const update = await rest(b.supabase, "unit_conversions").update({ grams_per_unit: 9999 }).eq("id", id).select();
      const remove = await rest(b.supabase, "unit_conversions").delete().eq("id", id).select();

      expectNothingMatched(update);
      expectNothingMatched(remove);
      expect(await snapshot(a.supabase, "unit_conversions", id)).toEqual(first);
    });
  });

  describe("anonymous client (no policy names the anon role)", () => {
    describe.each(OWNED_TABLES)("$table", (c) => {
      it("select: anon sees nothing", async () => {
        const aId = await c.seed(a);

        // Control: the row exists for A.
        expect(await snapshot(a.supabase, c.table, aId)).toBeDefined();

        const result = await rest(anon, c.table).select().eq("id", aId);

        expect(result.error).toBeNull();
        expect(result.data).toEqual([]);
        expect(await countVisible(anon, c.table)).toBe(0);
      });

      it("insert: anon cannot create a row", async () => {
        await c.seed(a);
        // Built first: for the child tables it seeds A's parent row (and, for lines, a line).
        const body = await c.insertBody(a, a.userId);
        const countBefore = await countVisible(a.supabase, c.table);

        const result = await rest(anon, c.table).insert(body);

        expectRefused(result);
        expect(await countVisible(a.supabase, c.table)).toBe(countBefore);
      });

      it("update and delete: anon changes nothing of A's row", async () => {
        const aId = await c.seed(a);
        const before = await snapshot(a.supabase, c.table, aId);
        expect(before).toBeDefined();

        const update = await rest(anon, c.table).update(c.foreignPatch(a.userId)).eq("id", aId).select();
        const remove = await rest(anon, c.table).delete().eq("id", aId).select();

        if (c.anonUpdateRefused === true) {
          expectRefused(update);
        } else {
          expectNothingMatched(update);
        }
        expectNothingMatched(remove);
        expect(await snapshot(a.supabase, c.table, aId)).toEqual(before);
      });
    });

    it("catalog: anon reads no ingredients or conversions", async () => {
      const ingredients = await rest(anon, "ingredients").select();
      const conversions = await rest(anon, "unit_conversions").select();

      expect(ingredients.error).toBeNull();
      expect(ingredients.data).toEqual([]);
      expect(conversions.error).toBeNull();
      expect(conversions.data).toEqual([]);
    });

    it("functions: anon cannot call save_recipe, replace_shopping_list or ai_cost_this_month", async () => {
      const aRecipeId = await seedRecipe(a);
      const recipeBefore = await snapshot(a.supabase, "recipes", aRecipeId);
      const aList = await seedList(a);
      const listBefore = await snapshot(a.supabase, "shopping_lists", aList.id);

      const save = await anon.rpc("save_recipe", {
        p_recipe_id: aRecipeId,
        p_name: "hijacked by anon",
        p_servings: 9,
        p_steps: "",
        p_lines: [{ ingredient_id: EGG, quantity: 1, unit: "g" }],
      });
      const replace = await anon.rpc("replace_shopping_list", {
        p_dates: ["2046-12-29"],
        p_gaps: [],
        p_items: [{ ingredient_id: EGG, ingredient_name: "jajko", amounts: AMOUNTS }],
      });
      const cost = await anon.rpc("ai_cost_this_month");

      expectRefused(save);
      expectRefused(replace);
      expectRefused(cost);
      expect(await snapshot(a.supabase, "recipes", aRecipeId)).toEqual(recipeBefore);
      expect(await snapshot(a.supabase, "shopping_lists", aList.id)).toEqual(listBefore);
    });
  });
});
