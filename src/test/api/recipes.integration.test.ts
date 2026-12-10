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
  nutrition?: Record<string, string>;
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

  describe("with nutrition values on a line (per 100 g, as the form sends them: strings with a dot)", () => {
    /** The four values of a catalog row, read back through the member's client. */
    async function nutritionOf(id: string) {
      const { data, error } = await supabase
        .from("ingredients")
        .select("kcal_per_100g, protein_per_100g, fat_per_100g, carbs_per_100g")
        .eq("id", id)
        .single();
      if (error) {
        throw new Error(error.message);
      }
      return data;
    }

    /** A name-only catalog row, like the one a recipe without values leaves behind. */
    async function emptyCatalogIngredient(): Promise<string> {
      const { data, error } = await supabase
        .from("ingredients")
        .insert({ name: uniqueName("Pusty składnik") })
        .select("id")
        .single();
      if (error) {
        throw new Error(error.message);
      }
      return data.id;
    }

    const PEAS = { kcal: "81", protein: "5.4", fat: "0.4", carbs: "14.5" };
    const PEAS_ROW = { kcal_per_100g: 81, protein_per_100g: 5.4, fat_per_100g: 0.4, carbs_per_100g: 14.5 };

    it("create saves the recipe and the values: for a new ingredient and for a catalog one that had none", async () => {
      const name = uniqueName("Zupa z wartościami");
      const newIngredient = uniqueName("Groszek");
      const emptyId = await emptyCatalogIngredient();

      const response = await create(
        payloadOf({
          name,
          ingredients: [
            { newName: newIngredient, quantity: "100", unit: "g", nutrition: PEAS },
            {
              ingredientId: emptyId,
              quantity: "50",
              unit: "g",
              nutrition: { kcal: "250", protein: "10", fat: "20.5", carbs: "30" },
            },
            // The same new ingredient again, in another letter case, with the same values: accepted.
            { newName: newIngredient.toUpperCase(), quantity: "20", unit: "g", nutrition: PEAS },
          ],
        }),
      );

      const id = await createdId(response);
      const recipe = await getRecipe(supabase, id);
      expect(recipe?.ingredients.map((line) => [line.quantity, line.unit])).toEqual([
        [100, "g"],
        [50, "g"],
        [20, "g"],
      ]);
      const created = await ingredientsNamed(newIngredient);
      expect(created).toHaveLength(1);
      expect(await nutritionOf(created[0]?.id ?? "")).toEqual(PEAS_ROW);
      expect(await nutritionOf(emptyId)).toEqual({
        kcal_per_100g: 250,
        protein_per_100g: 10,
        fat_per_100g: 20.5,
        carbs_per_100g: 30,
      });
      // The line with the upper-case name resolved to the same catalog row.
      expect(recipe?.ingredients[2]?.ingredientId).toBe(created[0]?.id);
    });

    it("create with values that break a limit answers 400 on that line and writes nothing", async () => {
      const name = uniqueName("Odrzucone wartości");
      const newIngredient = uniqueName("Składnik odrzucony");

      const response = await create(
        payloadOf({
          name,
          ingredients: [{ newName: newIngredient, quantity: "100", unit: "g", nutrition: { ...PEAS, kcal: "901" } }],
        }),
      );

      expect(response.status).toBe(400);
      const body = (await response.json()) as { error: string; issues: { path: string }[] };
      expect(body.error).toBe("validation");
      expect(body.issues.map((issue) => issue.path)).toEqual(["ingredients.0.nutrition.kcal"]);
      expect(await recipesNamed(name)).toHaveLength(0);
      expect(await ingredientsNamed(newIngredient)).toHaveLength(0);
    });

    it("create with different values for the same ingredient answers 400 on the later line and writes nothing", async () => {
      const name = uniqueName("Sprzeczne wartości");
      const newIngredient = uniqueName("Składnik sprzeczny");

      const response = await create(
        payloadOf({
          name,
          ingredients: [
            { newName: newIngredient, quantity: "100", unit: "g", nutrition: PEAS },
            { newName: newIngredient.toLowerCase(), quantity: "20", unit: "g", nutrition: { ...PEAS, kcal: "82" } },
          ],
        }),
      );

      expect(response.status).toBe(400);
      const body = (await response.json()) as { issues: { path: string }[] };
      expect(body.issues.map((issue) => issue.path)).toEqual(["ingredients.1.nutrition"]);
      expect(await recipesNamed(name)).toHaveLength(0);
      expect(await ingredientsNamed(newIngredient)).toHaveLength(0);
    });

    it("edit saves new values for an ingredient of the recipe and overwrites old ones", async () => {
      const emptyId = await emptyCatalogIngredient();
      const id = await createdId(
        await create(
          payloadOf({
            name: uniqueName("Do uzupełnienia"),
            ingredients: [{ ingredientId: emptyId, quantity: "100", unit: "g", nutrition: PEAS }],
          }),
        ),
      );
      expect(await nutritionOf(emptyId)).toEqual(PEAS_ROW);

      const response = await update(
        id,
        payloadOf({
          name: uniqueName("Po uzupełnieniu"),
          ingredients: [{ ingredientId: emptyId, quantity: "120", unit: "g", nutrition: { ...PEAS, kcal: "90" } }],
        }),
      );

      expect(response.status).toBe(200);
      expect(await nutritionOf(emptyId)).toEqual({ ...PEAS_ROW, kcal_per_100g: 90 });
    });

    it("edit with wrong values answers 400 and changes neither the recipe nor the ingredient", async () => {
      const emptyId = await emptyCatalogIngredient();
      const originalName = uniqueName("Przed błędnymi wartościami");
      const id = await createdId(
        await create(
          payloadOf({
            name: originalName,
            servings: "2",
            ingredients: [{ ingredientId: emptyId, quantity: "100", unit: "g", nutrition: PEAS }],
          }),
        ),
      );
      const attemptedName = uniqueName("Po błędnych wartościach");

      const response = await update(
        id,
        payloadOf({
          name: attemptedName,
          servings: "6",
          ingredients: [
            { ingredientId: EGG, quantity: "1", unit: "piece" },
            // 50 + 50 + 1.1 = 101.1 > 101.
            {
              ingredientId: emptyId,
              quantity: "1",
              unit: "g",
              nutrition: { kcal: "400", protein: "50", fat: "50", carbs: "1.1" },
            },
          ],
        }),
      );

      expect(response.status).toBe(400);
      const body = (await response.json()) as { issues: { path: string }[] };
      expect(body.issues.map((issue) => issue.path)).toEqual(["ingredients.1.nutrition"]);
      const recipe = await getRecipe(supabase, id);
      expect(recipe?.name).toBe(originalName);
      expect(recipe?.servings).toBe(2);
      expect(recipe?.ingredients.map((line) => [line.ingredientId, line.quantity])).toEqual([[emptyId, 100]]);
      expect(await nutritionOf(emptyId)).toEqual(PEAS_ROW);
      expect(await recipesNamed(attemptedName)).toHaveLength(0);
    });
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
