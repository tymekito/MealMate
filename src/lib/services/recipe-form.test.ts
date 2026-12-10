import { describe, expect, it } from "vitest";
import {
  buildRecipePayload,
  createIngredientMatcher,
  isBlankRow,
  issuesToFieldErrors,
  normalizeQuantity,
  recipeHref,
  recipeWarningMessage,
  rowsFromRecipe,
  saveErrorMessage,
  validateRecipeForm,
  type RecipeFormRow,
  type RecipePayload,
} from "@/lib/services/recipe-form";

const OATS_ID = "3f2b6c1e-8d4a-4f5b-9c2e-1a2b3c4d5e6f";
const MILK_ID = "4a3c7d2f-9e5b-4a6c-8d3f-2b3c4d5e6f70";
const match = createIngredientMatcher([
  { id: OATS_ID, name: "Płatki owsiane", hasNutrition: true },
  { id: MILK_ID, name: "Mleko", hasNutrition: false },
]);

function row(key: string, ingredientText: string, quantity: string, unit: RecipeFormRow["unit"] = "g"): RecipeFormRow {
  return { key, ingredientText, quantity, unit };
}

describe("createIngredientMatcher", () => {
  it("matches a catalog name trimmed and case-insensitively, Polish letters included", () => {
    expect(match("  PŁATKI owsiane ")).toEqual({ ingredientId: OATS_ID });
  });

  it("gives a trimmed new name when nothing matches, and an empty one for empty text", () => {
    expect(match(" Awokado ")).toEqual({ newName: "Awokado" });
    expect(match("   ")).toEqual({ newName: "" });
  });
});

describe("normalizeQuantity / isBlankRow", () => {
  it("turns a decimal comma into a dot and trims", () => {
    expect(normalizeQuantity(" 1,5 ")).toBe("1.5");
    expect(normalizeQuantity("2")).toBe("2");
  });

  it("turns every comma into a dot, so a thousands separator becomes a second dot", () => {
    expect(normalizeQuantity("1,5")).toBe("1.5");
    expect(normalizeQuantity("1,000")).toBe("1.000");
    expect(normalizeQuantity("1.000,5")).toBe("1.000.5");
  });

  it("treats a row without ingredient and quantity as blank", () => {
    expect(isBlankRow({ ingredientText: " ", quantity: "" })).toBe(true);
    expect(isBlankRow({ ingredientText: "", quantity: "1" })).toBe(false);
  });
});

describe("buildRecipePayload", () => {
  it("drops blank rows and keeps the keys of the rows it sends, in order", () => {
    const { payload, rowKeys } = buildRecipePayload(
      {
        name: "Owsianka",
        servings: "2",
        steps: "Zagotuj.",
        rows: [row("a", "płatki owsiane", "80"), row("b", "", ""), row("c", "Awokado", "0,5", "piece")],
      },
      match,
    );

    expect(rowKeys).toEqual(["a", "c"]);
    expect(payload.ingredients).toEqual([
      { ingredientId: OATS_ID, quantity: "80", unit: "g" },
      { newName: "Awokado", quantity: "0.5", unit: "piece" },
    ]);
    expect(validateRecipeForm(payload, null)).toEqual([]);
  });
});

describe("validateRecipeForm + issuesToFieldErrors", () => {
  it("puts Polish messages on fields and on the right rows", () => {
    const { payload, rowKeys } = buildRecipePayload(
      {
        name: " ",
        servings: "",
        steps: "",
        rows: [row("a", "", "", "g"), row("b", "", "2"), row("c", "Mleko", "abc", "ml")],
      },
      match,
    );
    const issues = validateRecipeForm(payload, { type: "image/gif", size: 10 });
    const { fieldErrors, general } = issuesToFieldErrors(issues, rowKeys);

    expect(general).toEqual([]);
    expect(fieldErrors.fields).toEqual({
      name: "Podaj nazwę przepisu.",
      servings: "Podaj liczbę porcji.",
      photo: "Zdjęcie musi być w formacie JPEG, PNG albo WebP.",
    });
    expect(fieldErrors.rows.a).toBeUndefined();
    expect(fieldErrors.rows.b).toEqual({ ingredient: "Podaj nazwę składnika." });
    expect(fieldErrors.rows.c).toEqual({ quantity: "Ilość musi być liczbą." });
  });

  it("reports a recipe without ingredients on the ingredients list", () => {
    const { payload, rowKeys } = buildRecipePayload(
      { name: "Woda", servings: "1", steps: "", rows: [row("a", "", "")] },
      match,
    );
    const { fieldErrors } = issuesToFieldErrors(validateRecipeForm(payload, null), rowKeys);

    expect(fieldErrors.fields).toEqual({ ingredients: "Dodaj co najmniej jeden składnik." });
  });

  it("maps server paths: row-level, ingredientId, unit; payload and unknown rows are general", () => {
    const { fieldErrors, general } = issuesToFieldErrors(
      [
        { path: "ingredients.0", message: "Wybierz składnik z listy albo podaj nowy, nie oba naraz." },
        { path: "ingredients.1.ingredientId", message: "Nieprawidłowy identyfikator składnika." },
        { path: "ingredients.1.unit", message: "Wybierz jednostkę z listy." },
        { path: "ingredients.7.quantity", message: "Ilość musi być liczbą." },
        { path: "payload", message: "Nieprawidłowe dane przepisu." },
        { path: "name", message: "pierwszy" },
        { path: "name", message: "drugi" },
      ],
      ["a", "b"],
    );

    expect(fieldErrors.rows).toEqual({
      a: { row: "Wybierz składnik z listy albo podaj nowy, nie oba naraz." },
      b: { ingredient: "Nieprawidłowy identyfikator składnika.", unit: "Wybierz jednostkę z listy." },
    });
    expect(fieldErrors.fields).toEqual({ name: "pierwszy" });
    expect(general).toEqual(["Ilość musi być liczbą.", "Nieprawidłowe dane przepisu."]);
  });
});

describe("nutrition on a payload line", () => {
  const nutrition = { kcal: "155", protein: "1.6", fat: "0", carbs: "34.5" };

  function issuesFor(ingredients: RecipePayload["ingredients"]) {
    return validateRecipeForm({ name: "Zupa", servings: "2", steps: "", ingredients }, null);
  }

  it("is checked with the same schema and reported on the line's nutrition path", () => {
    expect(issuesFor([{ newName: "Groszek", quantity: "100", unit: "g", nutrition }])).toEqual([]);

    const issues = issuesFor([
      { newName: "Groszek", quantity: "100", unit: "g", nutrition: { ...nutrition, kcal: "155.5", carbs: "x" } },
      {
        newName: "Marchew",
        quantity: "50",
        unit: "g",
        nutrition: { kcal: "400", protein: "50", fat: "50", carbs: "1.1" },
      },
    ]);

    expect(issues).toEqual([
      { path: "ingredients.0.nutrition.kcal", message: "Kalorie muszą być liczbą całkowitą." },
      { path: "ingredients.0.nutrition.carbs", message: "Węglowodany muszą być liczbą." },
      {
        path: "ingredients.1.nutrition",
        message: "Białko, tłuszcz i węglowodany razem nie mogą przekraczać 101 g na 100 g.",
      },
    ]);
  });

  it("maps nutrition paths onto the row's nutrition error (the first message wins), not onto general errors", () => {
    const { fieldErrors, general } = issuesToFieldErrors(
      [
        { path: "ingredients.0.nutrition.kcal", message: "Kalorie muszą być liczbą całkowitą." },
        { path: "ingredients.0.nutrition.carbs", message: "Węglowodany muszą być liczbą." },
        { path: "ingredients.1.nutrition", message: "Ten sam składnik ma w przepisie różne wartości odżywcze." },
        { path: "ingredients.1.nutrition.unknown", message: "nieznane pole" },
        { path: "ingredients.1.unit.kcal", message: "nie jest wartością" },
      ],
      ["a", "b"],
    );

    expect(fieldErrors.rows).toEqual({
      a: { nutrition: "Kalorie muszą być liczbą całkowitą." },
      b: { nutrition: "Ten sam składnik ma w przepisie różne wartości odżywcze." },
    });
    expect(general).toEqual(["nieznane pole", "nie jest wartością"]);
  });
});

describe("rowsFromRecipe", () => {
  it("keeps the line order with dot decimals", () => {
    expect(
      rowsFromRecipe([
        { ingredientName: "Mleko", quantity: 0.25, unit: "l" },
        { ingredientName: "Płatki owsiane", quantity: 80, unit: "g" },
      ]),
    ).toEqual([
      { key: "row-0", ingredientText: "Mleko", quantity: "0.25", unit: "l" },
      { key: "row-1", ingredientText: "Płatki owsiane", quantity: "80", unit: "g" },
    ]);
  });
});

describe("after saving", () => {
  it("links to the recipe with the warning as a query parameter", () => {
    expect(recipeHref(OATS_ID)).toBe(`/recipes/${OATS_ID}`);
    expect(recipeHref(OATS_ID, "photo_upload_failed")).toBe(`/recipes/${OATS_ID}?warning=photo_upload_failed`);
  });

  it("shows only known warnings", () => {
    expect(recipeWarningMessage("photo_upload_failed")).toBe("Przepis zapisano, ale nie udało się dodać zdjęcia");
    expect(recipeWarningMessage("<script>")).toBeNull();
    expect(recipeWarningMessage("toString")).toBeNull();
    expect(recipeWarningMessage(null)).toBeNull();
  });

  it("explains failed saves in Polish", () => {
    expect(saveErrorMessage(401)).toBe("Sesja wygasła. Zaloguj się ponownie.");
    expect(saveErrorMessage(500)).toBe("Nie udało się zapisać przepisu. Spróbuj ponownie.");
  });
});
