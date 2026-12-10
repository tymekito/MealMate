import { describe, expect, it } from "vitest";
import {
  PHOTO_MAX_BYTES,
  escapeLikePattern,
  formatMacros,
  missingReasonLabel,
  photoPathFor,
  recipeInputSchema,
  stepsToList,
  summarizeRecipe,
  toRpcLines,
  unitLabel,
  validatePhoto,
  type RecipeInput,
} from "@/lib/services/recipes";
import { seedCatalog, seedId } from "@/test/fixtures/seed-catalog";
import type { CatalogIngredient, IngredientCatalog, MeasureUnit, MissingLine, QuantityLine } from "@/types";

const OATS_ID = "3f2b6c1e-8d4a-4f5b-9c2e-1a2b3c4d5e6f";

const validInput = {
  name: "Owsianka",
  servings: 2,
  steps: "Zagotuj mleko.\nWsyp płatki.",
  ingredients: [
    { ingredientId: OATS_ID, quantity: 80, unit: "g" },
    { newName: "Mleko owsiane", quantity: 1, unit: "cup" },
  ],
};

/** Default zod messages are English; none of them may reach the member. */
const ENGLISH_DEFAULT = /^(Invalid|Too (small|big)|Expected|Required|Unrecognized)/;

describe("recipeInputSchema", () => {
  function errorFor(input: Record<string, unknown>, path: string): string | undefined {
    const result = recipeInputSchema.safeParse({ ...validInput, ...input });
    expect(result.success).toBe(false);
    const messages = result.error?.issues.map((issue) => issue.message) ?? [];
    for (const message of messages) {
      expect(message).not.toMatch(ENGLISH_DEFAULT);
    }
    return result.error?.issues.find((issue) => issue.path.join(".") === path)?.message;
  }

  function withLine(line: Record<string, unknown>): Record<string, unknown> {
    return { ingredients: [line] };
  }

  it("accepts a line with ingredientId and a line with newName", () => {
    expect(recipeInputSchema.parse(validInput)).toEqual(validInput);
  });

  it("trims the name, steps and new ingredient names, and defaults steps to empty", () => {
    const parsed = recipeInputSchema.parse({
      name: "  Owsianka  ",
      servings: 1,
      ingredients: [{ newName: "  Mleko owsiane ", quantity: 1, unit: "cup" }],
    });

    expect(parsed.name).toBe("Owsianka");
    expect(parsed.steps).toBe("");
    expect(parsed.ingredients[0]?.newName).toBe("Mleko owsiane");
  });

  it("rejects an empty or too long name", () => {
    expect(errorFor({ name: "   " }, "name")).toBe("Podaj nazwę przepisu.");
    expect(errorFor({ name: "a".repeat(121) }, "name")).toBe("Nazwa przepisu może mieć najwyżej 120 znaków.");
    expect(recipeInputSchema.parse({ ...validInput, name: "a".repeat(120) }).name).toHaveLength(120);
  });

  it("rejects 0 and 51 servings and turns a form string into a number", () => {
    expect(errorFor({ servings: 0 }, "servings")).toBe("Liczba porcji musi wynosić od 1 do 50.");
    expect(errorFor({ servings: 51 }, "servings")).toBe("Liczba porcji musi wynosić od 1 do 50.");
    expect(errorFor({ servings: "2.5" }, "servings")).toBe("Liczba porcji musi być liczbą całkowitą.");
    expect(errorFor({ servings: "" }, "servings")).toBe("Podaj liczbę porcji.");
    expect(errorFor({ servings: "dwie" }, "servings")).toBe("Liczba porcji musi być liczbą.");
    expect(recipeInputSchema.parse({ ...validInput, servings: "2" }).servings).toBe(2);
  });

  it("rejects zero ingredients and 51 lines", () => {
    expect(errorFor({ ingredients: [] }, "ingredients")).toBe("Dodaj co najmniej jeden składnik.");

    const lines = Array.from({ length: 51 }, () => ({ ingredientId: OATS_ID, quantity: 10, unit: "g" }));
    expect(errorFor({ ingredients: lines }, "ingredients")).toBe("Przepis może mieć najwyżej 50 składników.");
    expect(recipeInputSchema.parse({ ...validInput, ingredients: lines.slice(0, 50) }).ingredients).toHaveLength(50);
  });

  it("rejects a zero, negative or too large quantity", () => {
    const line = { ingredientId: OATS_ID, unit: "g" };

    expect(errorFor(withLine({ ...line, quantity: 0 }), "ingredients.0.quantity")).toBe(
      "Ilość musi być większa od zera.",
    );
    expect(errorFor(withLine({ ...line, quantity: -5 }), "ingredients.0.quantity")).toBe(
      "Ilość musi być większa od zera.",
    );
    expect(errorFor(withLine({ ...line, quantity: 100000.5 }), "ingredients.0.quantity")).toBe(
      "Ilość może wynosić najwyżej 100000.",
    );
    expect(errorFor(withLine({ ...line, quantity: "" }), "ingredients.0.quantity")).toBe("Podaj ilość.");
    expect(recipeInputSchema.parse({ ...validInput, ...withLine({ ...line, quantity: "100000" }) })).toMatchObject({
      ingredients: [{ quantity: 100000 }],
    });
  });

  it("pins the Polish quantity contract for strings the client sends after normalizeQuantity", () => {
    const parseQuantity = (quantity: string) =>
      recipeInputSchema.safeParse({
        ...validInput,
        ingredients: [{ ingredientId: OATS_ID, quantity, unit: "g" }],
      });

    expect(parseQuantity("1.5").data?.ingredients[0]?.quantity).toBe(1.5);
    // Polish decimal "1,000" (normalized to "1.000") is one, not a thousand (decided in the plan).
    expect(parseQuantity("1.000").data?.ingredients[0]?.quantity).toBe(1);

    const multiSeparator = parseQuantity("1.000.5");
    expect(multiSeparator.success).toBe(false);
    const issue = multiSeparator.error?.issues.find((i) => i.path.join(".") === "ingredients.0.quantity");
    expect(issue?.message).toBe("Ilość musi być liczbą.");

    // The server does not normalize commas: a raw "1,5" that bypasses the client is rejected.
    const rawComma = parseQuantity("1,5");
    expect(rawComma.success).toBe(false);
    expect(rawComma.error?.issues.find((i) => i.path.join(".") === "ingredients.0.quantity")?.message).toBe(
      "Ilość musi być liczbą.",
    );
  });

  it("requires exactly one of ingredientId and newName", () => {
    expect(
      errorFor(withLine({ ingredientId: OATS_ID, newName: "Płatki", quantity: 80, unit: "g" }), "ingredients.0"),
    ).toBe("Wybierz składnik z listy albo podaj nowy, nie oba naraz.");
    expect(errorFor(withLine({ quantity: 80, unit: "g" }), "ingredients.0")).toBe(
      "Wybierz składnik z listy albo podaj nazwę nowego składnika.",
    );
  });

  it("rejects a malformed ingredient id and an empty or too long new name", () => {
    expect(errorFor(withLine({ ingredientId: "nope", quantity: 80, unit: "g" }), "ingredients.0.ingredientId")).toBe(
      "Nieprawidłowy identyfikator składnika.",
    );
    expect(errorFor(withLine({ newName: "  ", quantity: 80, unit: "g" }), "ingredients.0.newName")).toBe(
      "Podaj nazwę składnika.",
    );
    expect(errorFor(withLine({ newName: "a".repeat(81), quantity: 80, unit: "g" }), "ingredients.0.newName")).toBe(
      "Nazwa składnika może mieć najwyżej 80 znaków.",
    );
  });

  it("rejects an unknown unit", () => {
    expect(errorFor(withLine({ ingredientId: OATS_ID, quantity: 1, unit: "pinch" }), "ingredients.0.unit")).toBe(
      "Wybierz jednostkę z listy.",
    );
  });

  it("rejects steps over 5000 characters", () => {
    expect(errorFor({ steps: "a".repeat(5001) }, "steps")).toBe("Kroki przygotowania mogą mieć najwyżej 5000 znaków.");
    expect(recipeInputSchema.parse({ ...validInput, steps: "a".repeat(5000) }).steps).toHaveLength(5000);
  });

  describe("nutrition on a line", () => {
    const nutrition = { kcal: "155", protein: "1.6", fat: "0", carbs: "34.5" };
    const MILK_ID = "4a3c7d2f-9e5b-4a6c-8d3f-2b3c4d5e6f70";

    function parseLines(ingredients: Record<string, unknown>[]) {
      return recipeInputSchema.safeParse({ ...validInput, ingredients });
    }

    function pathsOf(result: ReturnType<typeof parseLines>): string[] {
      return result.error?.issues.map((issue) => issue.path.join(".")) ?? [];
    }

    it("is optional, and form strings become numbers", () => {
      expect(recipeInputSchema.parse(validInput).ingredients[0]).not.toHaveProperty("nutrition");

      const parsed = parseLines([{ newName: "Groszek", quantity: "100", unit: "g", nutrition }]);

      expect(parsed.data?.ingredients[0]?.nutrition).toEqual({ kcal: 155, protein: 1.6, fat: 0, carbs: 34.5 });
    });

    it("puts the errors on the line's nutrition path, in Polish", () => {
      const line = { newName: "Groszek", quantity: "100", unit: "g" };

      const kcalFraction = parseLines([{ ...line, nutrition: { ...nutrition, kcal: "155.5" } }]);
      expect(pathsOf(kcalFraction)).toEqual(["ingredients.0.nutrition.kcal"]);
      expect(kcalFraction.error?.issues[0]?.message).toBe("Kalorie muszą być liczbą całkowitą.");

      const comma = parseLines([{ ...line, nutrition: { ...nutrition, protein: "1,6" } }]);
      expect(pathsOf(comma)).toEqual(["ingredients.0.nutrition.protein"]);

      // 50 + 50 + 1.1 = 101.1 > 101: an issue of the whole values object.
      const sum = parseLines([{ ...line, nutrition: { kcal: "400", protein: "50", fat: "50", carbs: "1.1" } }]);
      expect(pathsOf(sum)).toEqual(["ingredients.0.nutrition"]);

      const notAnObject = parseLines([{ ...line, nutrition: "dużo" }]);
      expect(pathsOf(notAnObject)).toEqual(["ingredients.0.nutrition"]);
      expect(notAnObject.error?.issues[0]?.message).toBe("Nieprawidłowe wartości odżywcze.");
    });

    it("accepts the same values on lines naming the same ingredient (same id, or same name in any case)", () => {
      const sameId = parseLines([
        { ingredientId: MILK_ID, quantity: "1", unit: "l", nutrition },
        { ingredientId: MILK_ID.toUpperCase(), quantity: "2", unit: "l", nutrition: { ...nutrition, kcal: "155.0" } },
        { ingredientId: MILK_ID, quantity: "3", unit: "l" },
      ]);
      expect(sameId.success).toBe(true);

      const sameName = parseLines([
        { newName: "Groszek", quantity: "1", unit: "g", nutrition },
        { newName: "GROSZEK", quantity: "2", unit: "g", nutrition },
      ]);
      expect(sameName.success).toBe(true);
    });

    it("rejects different values for the same ingredient on the later line", () => {
      const sameId = parseLines([
        { ingredientId: MILK_ID, quantity: "1", unit: "l", nutrition },
        { ingredientId: OATS_ID, quantity: "1", unit: "g", nutrition: { ...nutrition, kcal: "300" } },
        { ingredientId: MILK_ID, quantity: "2", unit: "l", nutrition: { ...nutrition, kcal: "156" } },
      ]);
      expect(sameId.success).toBe(false);
      expect(pathsOf(sameId)).toEqual(["ingredients.2.nutrition"]);
      expect(sameId.error?.issues[0]?.message).toBe(
        "Ten sam składnik ma w przepisie różne wartości odżywcze. Wpisz takie same albo podaj je tylko raz.",
      );

      const sameName = parseLines([
        { newName: " Groszek ", quantity: "1", unit: "g", nutrition },
        { newName: "groszek", quantity: "2", unit: "g", nutrition: { ...nutrition, carbs: "34.6" } },
      ]);
      expect(pathsOf(sameName)).toEqual(["ingredients.1.nutrition"]);
    });

    it("compares only lines of the same kind: an id line and a name line are never reported", () => {
      const mixed = parseLines([
        { ingredientId: MILK_ID, quantity: "1", unit: "l", nutrition },
        { newName: "Mleko", quantity: "1", unit: "l", nutrition: { ...nutrition, kcal: "300" } },
      ]);

      expect(mixed.success).toBe(true);
    });

    it("does not crash on a malformed line next to a line with values", () => {
      const result = parseLines([
        { newName: "Groszek", quantity: "1", unit: "g", nutrition },
        { newName: "Groszek", quantity: "1", unit: "g", nutrition: { kcal: "abc" } },
      ]);

      expect(result.success).toBe(false);
      expect(pathsOf(result)).toContain("ingredients.1.nutrition.kcal");
    });
  });

  it("reports every problem of an empty form in Polish", () => {
    const result = recipeInputSchema.safeParse({ name: "", servings: "", ingredients: [{ quantity: "", unit: "" }] });

    expect(result.success).toBe(false);
    for (const issue of result.error?.issues ?? []) {
      expect(issue.message).not.toMatch(ENGLISH_DEFAULT);
    }
  });
});

const ingredients: CatalogIngredient[] = [
  {
    id: "flour",
    name: "Mąka",
    nutritionPer100g: { kcal: 364, protein: 10, fat: 1, carbs: 76 },
    conversions: { tbsp: 10 },
  },
  {
    id: "egg",
    name: "Jajko",
    nutritionPer100g: { kcal: 143, protein: 12.6, fat: 9.5, carbs: 0.7 },
    conversions: { piece: 60 },
  },
  {
    id: "avocado",
    name: "Awokado",
    nutritionPer100g: { kcal: 160, protein: 2, fat: 14.7, carbs: 8.5 },
    conversions: {},
  },
  { id: "spice", name: "Przyprawa", nutritionPer100g: null, conversions: {} },
];

const catalog: IngredientCatalog = {
  ingredients: new Map(ingredients.map((ingredient) => [ingredient.id, ingredient])),
  genericConversions: { ml: 1, tbsp: 15, tsp: 5, cup: 250 },
};

const flour100g: QuantityLine = { ingredientId: "flour", quantity: 100, unit: "g" };
const twoEggs: QuantityLine = { ingredientId: "egg", quantity: 2, unit: "piece" };

describe("summarizeRecipe", () => {
  it("sums a complete recipe and divides it into one serving", () => {
    // flour 100 g: 364 / 10 / 1 / 76; eggs 120 g: 171.6 / 15.12 / 11.4 / 0.84
    const single = summarizeRecipe([flour100g, twoEggs], 1, catalog);

    expect(single.totals.kcal).toBeCloseTo(535.6);
    expect(single.perServing).toEqual(single.totals);
    expect(single.complete).toBe(true);
    expect(single.missing).toEqual([]);

    const four = summarizeRecipe([flour100g, twoEggs], 4, catalog);

    expect(four.totals.kcal).toBeCloseTo(535.6);
    expect(four.perServing.kcal).toBeCloseTo(133.9);
    expect(four.perServing.protein).toBeCloseTo(6.28);
    expect(four.perServing.fat).toBeCloseTo(3.1);
    expect(four.perServing.carbs).toBeCloseTo(19.21);
  });

  it("returns partial sums and the missing lines with their reasons", () => {
    const spiceLine: QuantityLine = { ingredientId: "spice", quantity: 1, unit: "tsp" };
    const avocadoLine: QuantityLine = { ingredientId: "avocado", quantity: 2, unit: "piece" };
    const summary = summarizeRecipe([flour100g, spiceLine, avocadoLine], 2, catalog);

    expect(summary.totals.kcal).toBeCloseTo(364);
    expect(summary.perServing.kcal).toBeCloseTo(182);
    expect(summary.perServing.carbs).toBeCloseTo(38);
    expect(summary.complete).toBe(false);
    expect(summary.missing).toEqual([
      { line: spiceLine, ingredientName: "Przyprawa", reason: "missing_nutrition" },
      { line: avocadoLine, ingredientName: "Awokado", reason: "missing_conversion" },
    ]);
  });

  it("counts the same ingredient on two lines twice", () => {
    const flourTbsp: QuantityLine = { ingredientId: "flour", quantity: 2, unit: "tbsp" };
    const summary = summarizeRecipe([flour100g, flourTbsp], 1, catalog);

    // 100 g + 2 x 10 g = 120 g of flour
    expect(summary.totals.kcal).toBeCloseTo(436.8);
    expect(summary.totals.carbs).toBeCloseTo(91.2);
    expect(summary.complete).toBe(true);
  });
});

describe("missingReasonLabel", () => {
  it("has a Polish label for every reason", () => {
    // A Record over the union fails to compile when a reason is added without a case here.
    const expected: Record<MissingLine["reason"], string> = {
      invalid_quantity: "nieprawidłowa ilość",
      unknown_ingredient: "składnika nie ma w katalogu",
      missing_conversion: "brak przelicznika dla tej jednostki",
      missing_nutrition: "brak wartości odżywczych",
    };

    for (const [reason, label] of Object.entries(expected) as [MissingLine["reason"], string][]) {
      expect(missingReasonLabel(reason)).toBe(label);
    }
  });
});

describe("unitLabel", () => {
  it("returns the Polish short label of every unit", () => {
    const expected: Record<MeasureUnit, string> = {
      g: "g",
      kg: "kg",
      ml: "ml",
      l: "l",
      piece: "szt.",
      tbsp: "łyżka",
      tsp: "łyżeczka",
      cup: "szklanka",
    };

    for (const [unit, label] of Object.entries(expected) as [MeasureUnit, string][]) {
      expect(unitLabel(unit)).toBe(label);
    }
  });
});

describe("validatePhoto", () => {
  it("accepts JPEG, PNG and WebP with their extensions", () => {
    expect(validatePhoto({ type: "image/jpeg", size: 1000 })).toEqual({ ok: true, ext: "jpg" });
    expect(validatePhoto({ type: "image/png", size: 1000 })).toEqual({ ok: true, ext: "png" });
    expect(validatePhoto({ type: "image/webp", size: 1000 })).toEqual({ ok: true, ext: "webp" });
  });

  it("rejects a PDF", () => {
    expect(validatePhoto({ type: "application/pdf", size: 1000 })).toEqual({
      ok: false,
      message: "Zdjęcie musi być w formacie JPEG, PNG albo WebP.",
    });
  });

  it("accepts exactly 5 MB and rejects one byte more", () => {
    expect(PHOTO_MAX_BYTES).toBe(5 * 1024 * 1024);
    expect(validatePhoto({ type: "image/jpeg", size: PHOTO_MAX_BYTES })).toEqual({ ok: true, ext: "jpg" });
    expect(validatePhoto({ type: "image/jpeg", size: PHOTO_MAX_BYTES + 1 })).toEqual({
      ok: false,
      message: "Zdjęcie może mieć najwyżej 5 MB.",
    });
  });
});

describe("escapeLikePattern", () => {
  it("escapes %, _ and backslash", () => {
    expect(escapeLikePattern("100%")).toBe("100\\%");
    expect(escapeLikePattern("a_b")).toBe("a\\_b");
    expect(escapeLikePattern("c\\d")).toBe("c\\\\d");
    expect(escapeLikePattern("%_\\")).toBe("\\%\\_\\\\");
  });

  it("leaves plain text unchanged", () => {
    expect(escapeLikePattern("makaron z serem")).toBe("makaron z serem");
  });
});

describe("formatMacros", () => {
  it("rounds kcal to a whole number and macros to one decimal", () => {
    expect(formatMacros({ kcal: 535.6, protein: 25.12, fat: 12.46, carbs: 0 })).toEqual({
      kcal: "536",
      protein: "25,1",
      fat: "12,5",
      carbs: "0,0",
    });
  });

  it("does not group thousands", () => {
    expect(formatMacros({ kcal: 12345.4, protein: 1000, fat: 0.04, carbs: 99.96 })).toEqual({
      kcal: "12345",
      protein: "1000,0",
      fat: "0,0",
      carbs: "100,0",
    });
  });
});

describe("stepsToList", () => {
  it("drops empty lines and trims spaces", () => {
    expect(stepsToList("  Zagotuj mleko.  \r\n\n   \nWsyp płatki.\n")).toEqual(["Zagotuj mleko.", "Wsyp płatki."]);
  });

  it("returns an empty list for empty steps", () => {
    expect(stepsToList("")).toEqual([]);
    expect(stepsToList(" \n \n")).toEqual([]);
  });
});

describe("photoPathFor", () => {
  it("builds <userId>/<recipeId>/<fileId>.<ext>", () => {
    expect(photoPathFor("user-1", "recipe-1", "file-1", "webp")).toBe("user-1/recipe-1/file-1.webp");
  });
});

describe("toRpcLines", () => {
  it("maps both kinds of lines to save_recipe's p_lines, in order", () => {
    const input: RecipeInput = recipeInputSchema.parse(validInput);

    expect(toRpcLines(input)).toEqual([
      { ingredient_id: OATS_ID, quantity: 80, unit: "g" },
      { new_name: "Mleko owsiane", quantity: 1, unit: "cup" },
    ]);
  });

  it("passes a line's nutrition as the four numbers per 100 g, and only on lines that have it", () => {
    const input: RecipeInput = recipeInputSchema.parse({
      ...validInput,
      ingredients: [
        { ingredientId: OATS_ID, quantity: 80, unit: "g" },
        {
          newName: "Groszek",
          quantity: "1.5",
          unit: "tbsp",
          nutrition: { kcal: "81", protein: "5.4", fat: "0.4", carbs: "14.5" },
        },
      ],
    });

    const lines = toRpcLines(input);

    expect(lines).toEqual([
      { ingredient_id: OATS_ID, quantity: 80, unit: "g" },
      {
        new_name: "Groszek",
        quantity: 1.5,
        unit: "tbsp",
        nutrition: { kcal: 81, protein: 5.4, fat: 0.4, carbs: 14.5 },
      },
    ]);
    expect(lines[0]).not.toHaveProperty("nutrition");
  });
});

// Expected values below are computed by hand from supabase/seed.sql (per 100 g: kcal / protein / fat / carbs).
describe("summarizeRecipe with the seed catalog", () => {
  it("sums recipe A (2 jajko + 100 g mąka pszenna, 2 servings) and divides it into one serving", () => {
    const lines: QuantityLine[] = [
      { ingredientId: seedId("jajko"), quantity: 2, unit: "piece" },
      { ingredientId: seedId("mąka pszenna"), quantity: 100, unit: "g" },
    ];
    const summary = summarizeRecipe(lines, 2, seedCatalog());

    // jajko 2 x 60 g = 120 g: 1.2 x (143 / 12.6 / 9.9 / 0.7) = 171.6 / 15.12 / 11.88 / 0.84
    // mąka pszenna 100 g:      1 x (364 / 10.3 / 1.0 / 76.3) = 364 / 10.3 / 1.0 / 76.3
    // totals: 535.6 / 25.42 / 12.88 / 77.14
    expect(summary.totals.kcal).toBeCloseTo(535.6);
    expect(summary.totals.protein).toBeCloseTo(25.42);
    expect(summary.totals.fat).toBeCloseTo(12.88);
    expect(summary.totals.carbs).toBeCloseTo(77.14);
    // per serving, totals / 2: 267.8 / 12.71 / 6.44 / 38.57
    expect(summary.perServing.kcal).toBeCloseTo(267.8);
    expect(summary.perServing.protein).toBeCloseTo(12.71);
    expect(summary.perServing.fat).toBeCloseTo(6.44);
    expect(summary.perServing.carbs).toBeCloseTo(38.57);
    expect(summary.complete).toBe(true);
    expect(summary.missing).toEqual([]);
  });
});
