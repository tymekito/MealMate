import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AssistantActionContext } from "@/lib/assistant/actions";
import { addRecipeAction, addRecipeInputSchema, type AddRecipeInput } from "@/lib/assistant/add-recipe";
import type { IngredientOption } from "@/lib/services/recipe-form";
import type { RecipeInput } from "@/lib/services/recipes";
import { SEED_INGREDIENTS } from "@/test/fixtures/seed-catalog";
import type { NutritionValues } from "@/types";

/*
 * `add_recipe` with estimated values, wired to a stubbed catalog and repository (no database): what the
 * draft card shows for new and empty catalog ingredients, that an ingredient which already has values never
 * gets an estimate (on the card and on approval, from a fresh read of the catalog), and the saved message.
 * The real database is covered by `add-recipe.integration.test.ts`.
 */

const repository = vi.hoisted(() => ({
  listIngredientOptions: vi.fn<() => Promise<IngredientOption[]>>(),
  recipeNameExists: vi.fn<() => Promise<boolean>>(),
  saveRecipe: vi.fn<(supabase: unknown, id: null, recipe: RecipeInput) => Promise<string>>(),
  getRecipe: vi.fn<() => Promise<unknown>>(),
}));

vi.mock("@/lib/services/recipes-repository", () => repository);
vi.mock("@/lib/services/ingredient-catalog", async () => {
  const { seedCatalog: catalog } = await import("@/test/fixtures/seed-catalog");
  return { loadIngredientCatalog: vi.fn(() => Promise.resolve(catalog())) };
});

const ctx = { supabase: {}, userId: "user-1" } as unknown as AssistantActionContext;

const ESTIMATE: NutritionValues = { kcal: 160, protein: 2, fat: 14.7, carbs: 8.5 };
const ANNOTATION = "(przybliżone makro z wyszukiwania w sieci: 160 kcal, B 2 g, T 14.7 g, W 8.5 g na 100 g)";

/** The seed's own catalog as the listing returns it: `przyprawa domowa` is the one without values. */
const SEED_OPTIONS: IngredientOption[] = SEED_INGREDIENTS.map((row) => ({
  id: row.id,
  name: row.name,
  hasNutrition: row.kcal_per_100g !== null,
}));

function recipeWith(...ingredients: AddRecipeInput["ingredients"]): AddRecipeInput {
  return addRecipeInputSchema.parse({ name: "Sałatka", servings: 2, ingredients });
}

beforeEach(() => {
  vi.resetAllMocks();
  repository.listIngredientOptions.mockResolvedValue(SEED_OPTIONS);
  repository.recipeNameExists.mockResolvedValue(false);
  repository.saveRecipe.mockResolvedValue("00000000-0000-4000-8000-0000000000aa");
  repository.getRecipe.mockResolvedValue(null);
});

describe("add_recipe draft card with estimated values", () => {
  it("annotates a new ingredient, counts its estimate and keeps it out of the left-out list", async () => {
    const card = await addRecipeAction.summarize(
      recipeWith(
        { name: "mąka pszenna", quantity: 100, unit: "g" },
        { name: "kardamon", quantity: 50, unit: "g", nutrition: ESTIMATE },
      ),
      ctx,
    );

    expect(card).toContain(`- 50 g kardamon (nowy składnik) ${ANNOTATION}`);
    // 100 g mąki (364 kcal) + 50 g of the estimate (80 kcal), 222 kcal per serving of 2.
    expect(card).toContain("Makro łącznie: 444 kcal");
    expect(card).not.toContain("Nie wliczono do makro");
  });

  it("does not invent a conversion: a new ingredient counted in pieces stays out of the macros with the usual reason", async () => {
    const card = await addRecipeAction.summarize(
      recipeWith(
        { name: "mąka pszenna", quantity: 100, unit: "g" },
        { name: "kardamon", quantity: 1, unit: "piece", nutrition: ESTIMATE },
      ),
      ctx,
    );

    expect(card).toContain(`- 1 szt. kardamon (nowy składnik) ${ANNOTATION}`);
    expect(card).toContain("Nie wliczono do makro: kardamon (brak przelicznika dla tej jednostki).");
    expect(card).toContain("Makro łącznie: 364 kcal");
  });

  it("counts the estimate of a catalog ingredient that has no values, under the catalog's name", async () => {
    const card = await addRecipeAction.summarize(
      recipeWith({ name: "Przyprawa Domowa", quantity: 10, unit: "g", nutrition: ESTIMATE }),
      ctx,
    );

    expect(card).toContain(`- 10 g przyprawa domowa ${ANNOTATION}`);
    expect(card).not.toContain("(nowy składnik)");
    expect(card).not.toContain("Nie wliczono");
    expect(card).toContain("Makro łącznie: 16 kcal");
  });

  it("shows no estimate for a catalog ingredient that already has values, and counts the catalog's values", async () => {
    const card = await addRecipeAction.summarize(
      recipeWith({ name: "mąka pszenna", quantity: 100, unit: "g", nutrition: { ...ESTIMATE, kcal: 100 } }),
      ctx,
    );

    expect(card).toContain("- 100 g mąka pszenna\n");
    expect(card).not.toContain("przybliżone");
    expect(card).toContain("Makro łącznie: 364 kcal");
  });

  it("counts the estimate on every line of the same new ingredient, whichever line carries it", async () => {
    const card = await addRecipeAction.summarize(
      recipeWith(
        { name: "kardamon", quantity: 10, unit: "g" },
        { name: "Kardamon", quantity: 10, unit: "g", nutrition: ESTIMATE },
      ),
      ctx,
    );

    expect(card.match(/przybliżone makro z wyszukiwania w sieci/g)).toHaveLength(2);
    expect(card).toContain("Makro łącznie: 32 kcal");
  });

  it("reads the catalog once, for the card and the guard", async () => {
    await addRecipeAction.summarize(recipeWith({ name: "kardamon", quantity: 1, unit: "g", nutrition: ESTIMATE }), ctx);

    expect(repository.listIngredientOptions).toHaveBeenCalledOnce();
  });

  it("does not change the payload it was given, so approval parses the same draft again", async () => {
    const input = recipeWith({ name: "mąka pszenna", quantity: 100, unit: "g", nutrition: ESTIMATE });
    const before = structuredClone(input);

    await addRecipeAction.summarize(input, ctx);

    expect(input).toEqual(before);
  });
});

describe("approving add_recipe with estimated values", () => {
  function savedRecipe(): RecipeInput {
    const [call] = repository.saveRecipe.mock.calls;
    return call[2];
  }

  it("saves the values of a new ingredient and names it as approximate", async () => {
    const result = await addRecipeAction.execute(
      ctx,
      recipeWith({ name: "kardamon", quantity: 1, unit: "g", nutrition: ESTIMATE }),
    );

    expect(savedRecipe().ingredients[0]).toMatchObject({ newName: "kardamon", nutrition: ESTIMATE });
    expect(result.message).toBe(
      "Dodano przepis „Sałatka”. Makro składników: kardamon to wartości przybliżone z wyszukiwania w sieci — sprawdź je na stronie przepisu.",
    );
  });

  it("drops the values of an ingredient that got its own since the draft was made, and does not name it", async () => {
    repository.listIngredientOptions.mockResolvedValue(
      SEED_OPTIONS.map((option) => (option.name === "przyprawa domowa" ? { ...option, hasNutrition: true } : option)),
    );

    const result = await addRecipeAction.execute(
      ctx,
      recipeWith(
        { name: "przyprawa domowa", quantity: 1, unit: "g", nutrition: ESTIMATE },
        { name: "kardamon", quantity: 1, unit: "g", nutrition: ESTIMATE },
      ),
    );

    const [spice, cardamom] = savedRecipe().ingredients;
    expect(spice).not.toHaveProperty("nutrition");
    expect(cardamom).toMatchObject({ nutrition: ESTIMATE });
    expect(result.message).toContain("Makro składników: kardamon to wartości przybliżone");
    expect(result.message).not.toContain("przyprawa domowa");
  });

  it("names a catalog ingredient without values in the catalog's wording", async () => {
    const result = await addRecipeAction.execute(
      ctx,
      recipeWith({ name: "PRZYPRAWA DOMOWA", quantity: 1, unit: "g", nutrition: ESTIMATE }),
    );

    expect(result.message).toContain("Makro składników: przyprawa domowa to wartości przybliżone");
  });

  it("saves a recipe without values as before, without reading the catalog", async () => {
    const result = await addRecipeAction.execute(ctx, recipeWith({ name: "jajko", quantity: 2, unit: "piece" }));

    expect(repository.listIngredientOptions).not.toHaveBeenCalled();
    expect(savedRecipe().ingredients[0]).not.toHaveProperty("nutrition");
    expect(result.message).toBe("Dodano przepis „Sałatka”.");
  });

  it("saves nothing and says so when the catalog cannot be read to check the values", async () => {
    repository.listIngredientOptions.mockRejectedValue(new Error("db down"));

    await expect(
      addRecipeAction.execute(ctx, recipeWith({ name: "kardamon", quantity: 1, unit: "g", nutrition: ESTIMATE })),
    ).rejects.toThrow("Nie udało się zapisać przepisu. Spróbuj ponownie.");

    expect(repository.saveRecipe).not.toHaveBeenCalled();
  });
});
