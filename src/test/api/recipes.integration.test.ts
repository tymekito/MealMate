import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/database.types";
import { getRecipe } from "@/lib/services/recipes-repository";
import { DELETE, PUT } from "@/pages/api/recipes/[id]";
import { POST } from "@/pages/api/recipes";
import { jsonRequest, multipartRequest, routeContext } from "@/test/integration/route-context";
import { createSignedInClient, seedIngredientIds, uniqueName } from "@/test/integration/supabase";

const holder = vi.hoisted(() => ({ client: null as SupabaseClient<Database> | null }));
vi.mock("@/lib/supabase", () => ({ createClient: () => holder.client }));

/*
 * The recipe form routes (`POST /api/recipes`, `PUT` and `DELETE /api/recipes/<id>`) through the real
 * handlers and the local database, including the real `save_recipe` function.
 *
 * Requests carry a `payload` JSON string in the shape the recipe island sends: `servings` and
 * `quantity` as strings, units from the enum. Expected values are hand-derived from the inputs and
 * the schema / PRD rules (trimmed text, dot decimals, lines in submit order), never from a run.
 */

interface PayloadLine {
  ingredientId?: string;
  newName?: string;
  quantity?: string;
  unit?: string;
}

describe("recipe routes", () => {
  let supabase: SupabaseClient<Database>;
  let userId: string;
  let EGG: string;
  let FLOUR: string;
  let AVOCADO: string;

  beforeAll(async () => {
    ({ supabase, userId } = await createSignedInClient());
    holder.client = supabase;
    const ids = await seedIngredientIds(supabase, ["jajko", "mąka pszenna", "awokado"]);
    EGG = ids.jajko;
    FLOUR = ids["mąka pszenna"] ?? "";
    AVOCADO = ids.awokado;
  });

  function payloadOf(fields: { name: string; servings?: string; steps?: string; ingredients: PayloadLine[] }): string {
    return JSON.stringify({ servings: "2", steps: "", ...fields });
  }

  function create(payload: string) {
    return POST(routeContext({ request: multipartRequest("/api/recipes", "POST", { payload }), userId }));
  }

  function update(id: string, payload: string) {
    return PUT(
      routeContext({ request: multipartRequest(`/api/recipes/${id}`, "PUT", { payload }), userId, params: { id } }),
    );
  }

  function remove(id: string) {
    return DELETE(
      routeContext({
        request: new Request(`http://localhost/api/recipes/${id}`, { method: "DELETE" }),
        userId,
        params: { id },
      }),
    );
  }

  async function createdId(response: Response): Promise<string> {
    expect(response.status).toBe(201);
    const body = (await response.json()) as { id: string };
    return body.id;
  }

  async function recipesNamed(name: string) {
    const { data, error } = await supabase.from("recipes").select("id").eq("name", name);
    if (error) {
      throw new Error(error.message);
    }
    return data;
  }

  async function ingredientsNamed(name: string) {
    const { data, error } = await supabase.from("ingredients").select("id, name").eq("name", name);
    if (error) {
      throw new Error(error.message);
    }
    return data;
  }

  it("create stores what was entered: trimmed text, numbers, submit order, catalog reuse", async () => {
    const name = uniqueName("Naleśniki");
    const newIngredient = uniqueName("Syrop klonowy");

    const response = await create(
      payloadOf({
        name: `  ${name}  `,
        servings: "2",
        steps: "  Wymieszaj.  ",
        ingredients: [
          { ingredientId: EGG, quantity: "2", unit: "piece" },
          { newName: `  ${newIngredient}  `, quantity: "1.5", unit: "tbsp" },
          { newName: "JAJKO", quantity: "50", unit: "g" },
        ],
      }),
    );

    const id = await createdId(response);
    const recipe = await getRecipe(supabase, id);
    expect(recipe).not.toBeNull();
    expect(recipe?.name).toBe(name);
    expect(recipe?.steps).toBe("Wymieszaj.");
    expect(recipe?.servings).toBe(2);
    expect(recipe?.ingredients.map((line) => [line.quantity, line.unit])).toEqual([
      [2, "piece"],
      [1.5, "tbsp"],
      [50, "g"],
    ]);
    expect(recipe?.ingredients[0]?.ingredientId).toBe(EGG);
    expect(recipe?.ingredients[1]?.ingredientName).toBe(newIngredient);
    const created = await ingredientsNamed(newIngredient);
    expect(created).toHaveLength(1);
    expect(recipe?.ingredients[1]?.ingredientId).toBe(created[0]?.id);
    expect(recipe?.ingredients[2]?.ingredientId).toBe(EGG);
  });

  it("create with an invalid quantity answers 400 on that line and writes nothing", async () => {
    const name = uniqueName("Odrzucony");

    const response = await create(
      payloadOf({
        name,
        ingredients: [
          { ingredientId: EGG, quantity: "2", unit: "piece" },
          { ingredientId: FLOUR, quantity: "0", unit: "g" },
        ],
      }),
    );

    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: string; issues: { path: string; message: string }[] };
    expect(body.error).toBe("validation");
    expect(body.issues.map((issue) => issue.path)).toContain("ingredients.1.quantity");
    expect(await recipesNamed(name)).toHaveLength(0);
  });

  it("create answers 400 on payload for a body that is not multipart and for a payload that is not JSON", async () => {
    const notMultipart = await POST(
      routeContext({ request: jsonRequest("/api/recipes", "POST", { name: "x" }), userId }),
    );
    expect(notMultipart.status).toBe(400);
    expect(((await notMultipart.json()) as { issues: { path: string }[] }).issues.map((i) => i.path)).toEqual([
      "payload",
    ]);

    const notJson = await create("to nie jest JSON");
    expect(notJson.status).toBe(400);
    expect(((await notJson.json()) as { issues: { path: string }[] }).issues.map((i) => i.path)).toEqual(["payload"]);
  });

  it("create with an unknown ingredient answers 400 on that line and rolls everything back", async () => {
    const name = uniqueName("Wycofany");
    const newIngredient = uniqueName("Składnik wycofany");

    const response = await create(
      payloadOf({
        name,
        ingredients: [
          { newName: newIngredient, quantity: "1", unit: "g" },
          { ingredientId: EGG, quantity: "1", unit: "piece" },
          { ingredientId: crypto.randomUUID(), quantity: "1", unit: "g" },
        ],
      }),
    );

    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: string; issues: { path: string }[] };
    expect(body.error).toBe("validation");
    expect(body.issues.map((issue) => issue.path)).toEqual(["ingredients.2.ingredientId"]);
    expect(await recipesNamed(name)).toHaveLength(0);
    expect(await ingredientsNamed(newIngredient)).toHaveLength(0);
  });

  it("edit replaces the name, servings and lines, in the new order", async () => {
    const id = await createdId(
      await create(
        payloadOf({
          name: uniqueName("Przed edycją"),
          ingredients: [
            { ingredientId: EGG, quantity: "2", unit: "piece" },
            { ingredientId: FLOUR, quantity: "100", unit: "g" },
          ],
        }),
      ),
    );
    const newName = uniqueName("Po edycji");

    const response = await update(
      id,
      payloadOf({
        name: `  ${newName} `,
        servings: "4",
        ingredients: [
          { ingredientId: AVOCADO, quantity: "0.5", unit: "piece" },
          { ingredientId: FLOUR, quantity: "250", unit: "g" },
          { ingredientId: EGG, quantity: "3", unit: "piece" },
        ],
      }),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ id });
    const recipe = await getRecipe(supabase, id);
    expect(recipe?.name).toBe(newName);
    expect(recipe?.servings).toBe(4);
    expect(recipe?.ingredients.map((line) => [line.ingredientId, line.quantity, line.unit])).toEqual([
      [AVOCADO, 0.5, "piece"],
      [FLOUR, 250, "g"],
      [EGG, 3, "piece"],
    ]);
  });

  it("edit with an unknown ingredient answers 400 on that line and keeps the recipe as it was", async () => {
    const originalName = uniqueName("Oryginał");
    const id = await createdId(
      await create(
        payloadOf({
          name: originalName,
          servings: "2",
          ingredients: [
            { ingredientId: EGG, quantity: "2", unit: "piece" },
            { ingredientId: FLOUR, quantity: "100", unit: "g" },
          ],
        }),
      ),
    );
    const attemptedName = uniqueName("Nieudana zmiana");

    const response = await update(
      id,
      payloadOf({
        name: attemptedName,
        servings: "6",
        ingredients: [
          { ingredientId: AVOCADO, quantity: "1", unit: "piece" },
          { ingredientId: crypto.randomUUID(), quantity: "1", unit: "g" },
        ],
      }),
    );

    expect(response.status).toBe(400);
    const body = (await response.json()) as { issues: { path: string }[] };
    expect(body.issues.map((issue) => issue.path)).toEqual(["ingredients.1.ingredientId"]);
    const recipe = await getRecipe(supabase, id);
    expect(recipe?.name).toBe(originalName);
    expect(recipe?.servings).toBe(2);
    expect(recipe?.ingredients.map((line) => [line.ingredientId, line.quantity, line.unit])).toEqual([
      [EGG, 2, "piece"],
      [FLOUR, 100, "g"],
    ]);
    expect(await recipesNamed(attemptedName)).toHaveLength(0);
  });

  it("edit answers 404 for a recipe that does not exist and for a malformed id", async () => {
    const payload = payloadOf({
      name: uniqueName("Nic"),
      ingredients: [{ ingredientId: EGG, quantity: "1", unit: "g" }],
    });

    const missing = await update(crypto.randomUUID(), payload);
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: "not_found" });

    const malformed = await update("not-a-uuid", payload);
    expect(malformed.status).toBe(404);
  });

  it("delete removes the recipe with 204, and deleting again answers 404", async () => {
    const id = await createdId(
      await create(
        payloadOf({
          name: uniqueName("Do usunięcia"),
          ingredients: [{ ingredientId: EGG, quantity: "1", unit: "piece" }],
        }),
      ),
    );

    const first = await remove(id);

    expect(first.status).toBe(204);
    expect(await getRecipe(supabase, id)).toBeNull();
    const second = await remove(id);
    expect(second.status).toBe(404);
  });
});
