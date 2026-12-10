import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/database.types";
import { PATCH } from "@/pages/api/ingredients/[id]/nutrition";
import { jsonRequest, routeContext } from "@/test/integration/route-context";
import { createUserPair, uniqueName, type TestUser } from "@/test/integration/supabase";

const holder = vi.hoisted(() => ({ client: null as SupabaseClient<Database> | null }));
vi.mock("@/lib/supabase", () => ({ createClient: () => holder.client }));

/*
 * `PATCH /api/ingredients/<id>/nutrition` through the real handler and the local database, with two
 * members: A adds a catalog ingredient (name only, the one insert the policy allows), B sets and
 * corrects its values (any member may, the catalog is shared). Every case reads the row back through
 * a client (never from the response of the call under test) to show what the database holds.
 *
 * Values are hand-picked and the expected rows are the values sent (the route stores them as given;
 * rounding is the form's job). Messages and issue paths follow the route's contract: `400
 * {error:"invalid", issues:[{path,message}]}` with the field name as the path, `nutrition` for the
 * three macros together. One file = two sign-ups.
 */

const VALID = { kcal: 81, protein: 5.4, fat: 0.4, carbs: 14.5 };

interface InvalidBody {
  error: string;
  issues: { path: string; message: string }[];
}

describe("PATCH /api/ingredients/<id>/nutrition", () => {
  let a: TestUser;
  let b: TestUser;

  beforeAll(async () => {
    ({ a, b } = await createUserPair());
  });

  /** A name-only catalog row created by A; each case works on its own row. */
  async function seedIngredient(): Promise<{ id: string; name: string }> {
    const name = uniqueName("Składnik nutrition");
    const created = await a.supabase.from("ingredients").insert({ name }).select("id").single();
    if (created.error) {
      throw new Error(`Seeding a catalog ingredient failed: ${created.error.message}`);
    }
    return { id: created.data.id, name };
  }

  /** The row as the database holds it, read through `viewer`. */
  async function readRow(viewer: TestUser, id: string) {
    const { data, error } = await viewer.supabase.from("ingredients").select("*").eq("id", id).single();
    if (error) {
      throw new Error(error.message);
    }
    return data;
  }

  function patch(user: TestUser | null, id: string, body: unknown): Promise<Response> {
    holder.client = user?.supabase ?? a.supabase;
    return Promise.resolve(
      PATCH(
        routeContext({
          request: jsonRequest(`/api/ingredients/${id}/nutrition`, "PATCH", body),
          userId: user?.userId,
          params: { id },
        }),
      ),
    );
  }

  it("lets member B set the values of an ingredient added by A, and both read them back", async () => {
    const { id, name } = await seedIngredient();
    const before = await readRow(a, id);
    expect(before).toMatchObject({ name, kcal_per_100g: null });

    const response = await patch(b, id, VALID);

    expect(response.status).toBe(200);
    const expected = {
      ...before,
      kcal_per_100g: 81,
      protein_per_100g: 5.4,
      fat_per_100g: 0.4,
      carbs_per_100g: 14.5,
    };
    expect(await readRow(a, id)).toEqual(expected);
    expect(await readRow(b, id)).toEqual(expected);
  });

  it("lets a member correct values that are already filled in (the last write wins)", async () => {
    const { id } = await seedIngredient();
    expect((await patch(b, id, VALID)).status).toBe(200);

    const response = await patch(a, id, { kcal: 90, protein: "6", fat: 0.5, carbs: 15 });

    expect(response.status).toBe(200);
    expect(await readRow(b, id)).toMatchObject({
      kcal_per_100g: 90,
      protein_per_100g: 6,
      fat_per_100g: 0.5,
      carbs_per_100g: 15,
    });
  });

  it("stores protein, fat and carbs rounded to one decimal, and accepts a sum that is over 101 only before rounding", async () => {
    // Review finding F1: zod used to check the sum on a 6-decimal rounding while the database sums the exact numerics.
    // 50.0000004 + 50.0000004 + 0.9999999 = 101.0000007 exactly (over the limit as sent); rounded it is 50 + 50 + 1 = 101.
    const { id } = await seedIngredient();

    const response = await patch(b, id, { kcal: 400, protein: 50.0000004, fat: 50.0000004, carbs: 0.9999999 });

    expect(response.status).toBe(200);
    // The database holds the one-decimal values (read back, not taken from the response).
    expect(await readRow(a, id)).toMatchObject({
      kcal_per_100g: 400,
      protein_per_100g: 50,
      fat_per_100g: 50,
      carbs_per_100g: 1,
    });

    // 1.55 -> 1.6 (half up) is what ends up stored.
    const second = await patch(a, id, { kcal: 100, protein: 1.55, fat: 1.54, carbs: 20.04 });
    expect(second.status).toBe(200);
    expect(await readRow(b, id)).toMatchObject({
      kcal_per_100g: 100,
      protein_per_100g: 1.6,
      fat_per_100g: 1.5,
      carbs_per_100g: 20,
    });
  });

  it("answers 400 for a macro sum that is over the limit once rounded, and leaves the row untouched", async () => {
    const { id } = await seedIngredient();
    const before = await readRow(a, id);

    // 33.6666665 x 3 rounds to 33.7 x 3 = 101.1 (the exact sum, 100.9999995, would have slipped through).
    const response = await patch(b, id, { kcal: 300, protein: 33.6666665, fat: 33.6666665, carbs: 33.6666665 });

    expect(response.status).toBe(400);
    expect(await readRow(a, id)).toEqual(before);
  });

  it("does not rename the ingredient: other keys in the body are ignored", async () => {
    const { id, name } = await seedIngredient();

    const response = await patch(b, id, { ...VALID, name: "Przejęta nazwa", created_by: b.userId });

    expect(response.status).toBe(200);
    const row = await readRow(a, id);
    expect(row.name).toBe(name);
    expect(row.created_by).toBe(a.userId);
    expect(row.kcal_per_100g).toBe(81);
  });

  it.each([
    ["kcal with a fraction", { ...VALID, kcal: 80.5 }, "kcal"],
    ["kcal above 900", { ...VALID, kcal: 901 }, "kcal"],
    ["a negative macro", { ...VALID, protein: -1 }, "protein"],
    ["a macro above 100", { ...VALID, fat: 100.5 }, "fat"],
    ["a text instead of a number", { ...VALID, carbs: "dużo" }, "carbs"],
    ["a decimal comma (the client sends a dot)", { ...VALID, protein: "5,4" }, "protein"],
    ["a missing value", { kcal: 81, protein: 5.4, fat: 0.4 }, "carbs"],
    ["macros summing to 101.1", { kcal: 400, protein: 50, fat: 50, carbs: 1.1 }, "nutrition"],
  ])("answers 400 for %s and leaves the row untouched", async (_label, body, path) => {
    const { id } = await seedIngredient();
    const before = await readRow(a, id);

    const response = await patch(b, id, body);

    expect(response.status).toBe(400);
    const json = (await response.json()) as InvalidBody;
    expect(json.error).toBe("invalid");
    expect(json.issues.map((issue) => issue.path)).toEqual([path]);
    expect(json.issues[0]?.message).not.toBe("");
    expect(await readRow(a, id)).toEqual(before);
  });

  it("answers 400 for a body that is not JSON, and leaves the row untouched", async () => {
    const { id } = await seedIngredient();
    const before = await readRow(a, id);
    holder.client = b.supabase;

    const response = await PATCH(
      routeContext({
        request: new Request(`http://localhost/api/ingredients/${id}/nutrition`, { method: "PATCH", body: "nie json" }),
        userId: b.userId,
        params: { id },
      }),
    );

    expect(response.status).toBe(400);
    expect(((await response.json()) as InvalidBody).error).toBe("invalid");
    expect(await readRow(a, id)).toEqual(before);
  });

  it("answers 404 for an ingredient that does not exist and for a malformed id", async () => {
    const missing = await patch(b, crypto.randomUUID(), VALID);
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: "not_found" });

    const malformed = await patch(b, "not-a-uuid", VALID);
    expect(malformed.status).toBe(404);
    expect(await malformed.json()).toEqual({ error: "not_found" });
  });

  it("answers 503 when the database is not configured (no client)", async () => {
    const { id } = await seedIngredient();
    holder.client = null;

    const response = await PATCH(
      routeContext({
        request: jsonRequest(`/api/ingredients/${id}/nutrition`, "PATCH", VALID),
        userId: b.userId,
        params: { id },
      }),
    );

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "not_configured" });
    expect((await readRow(a, id)).kcal_per_100g).toBeNull();
  });

  it("answers 401 without a session and changes nothing, even with a valid client", async () => {
    const { id } = await seedIngredient();
    const before = await readRow(a, id);

    const response = await patch(null, id, VALID);

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "unauthorized" });
    expect(await readRow(a, id)).toEqual(before);
  });
});
