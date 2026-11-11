import { describe, expect, it } from "vitest";
import { toGrams } from "@/lib/services/unit-conversion";
import type { CatalogIngredient, IngredientCatalog } from "@/types";

const ingredients: CatalogIngredient[] = [
  { id: "flour", name: "Mąka", nutritionPer100g: null, conversions: { tbsp: 10 } },
  { id: "sugar", name: "Cukier", nutritionPer100g: null, conversions: {} },
  { id: "egg", name: "Jajko", nutritionPer100g: null, conversions: { piece: 60 } },
  { id: "avocado", name: "Awokado", nutritionPer100g: null, conversions: {} },
  { id: "milk", name: "Mleko", nutritionPer100g: null, conversions: {} },
  { id: "oil", name: "Olej", nutritionPer100g: null, conversions: { ml: 0.92 } },
];

const catalog: IngredientCatalog = {
  ingredients: new Map(ingredients.map((ingredient) => [ingredient.id, ingredient])),
  genericConversions: { ml: 1, tbsp: 15, tsp: 5, cup: 250 },
};

describe("toGrams", () => {
  it("passes grams through as mass", () => {
    expect(toGrams({ ingredientId: "flour", quantity: 250, unit: "g" }, catalog)).toEqual({
      ok: true,
      grams: 250,
      source: "mass",
    });
  });

  it("converts kilograms to grams as mass", () => {
    expect(toGrams({ ingredientId: "flour", quantity: 1.5, unit: "kg" }, catalog)).toEqual({
      ok: true,
      grams: 1500,
      source: "mass",
    });
  });

  it("uses the ingredient-specific factor before the generic one (2 tbsp flour -> 20 g)", () => {
    expect(toGrams({ ingredientId: "flour", quantity: 2, unit: "tbsp" }, catalog)).toEqual({
      ok: true,
      grams: 20,
      source: "ingredient",
    });
  });

  it("falls back to the generic factor without an ingredient-specific one (2 tbsp -> 30 g)", () => {
    expect(toGrams({ ingredientId: "sugar", quantity: 2, unit: "tbsp" }, catalog)).toEqual({
      ok: true,
      grams: 30,
      source: "generic",
    });
  });

  it("converts pieces with the ingredient-specific weight (2 eggs -> 120 g)", () => {
    expect(toGrams({ ingredientId: "egg", quantity: 2, unit: "piece" }, catalog)).toEqual({
      ok: true,
      grams: 120,
      source: "ingredient",
    });
  });

  it("never uses a generic conversion for pieces", () => {
    const catalogWithGenericPiece: IngredientCatalog = {
      ...catalog,
      genericConversions: { ...catalog.genericConversions, piece: 100 },
    };
    expect(toGrams({ ingredientId: "avocado", quantity: 2, unit: "piece" }, catalog)).toEqual({
      ok: false,
      reason: "missing_conversion",
    });
    expect(toGrams({ ingredientId: "avocado", quantity: 2, unit: "piece" }, catalogWithGenericPiece)).toEqual({
      ok: false,
      reason: "missing_conversion",
    });
  });

  it("treats litres as 1000 x ml with the generic ml factor (0.5 l milk -> 500 g)", () => {
    expect(toGrams({ ingredientId: "milk", quantity: 0.5, unit: "l" }, catalog)).toEqual({
      ok: true,
      grams: 500,
      source: "generic",
    });
  });

  it("treats litres as 1000 x ml with the ingredient ml factor (1 l oil -> 920 g)", () => {
    const result = toGrams({ ingredientId: "oil", quantity: 1, unit: "l" }, catalog);
    expect(result).toMatchObject({ ok: true, source: "ingredient" });
    expect(result.ok && result.grams).toBeCloseTo(920);
  });

  it("reports missing_conversion when neither an ingredient nor a generic factor exists", () => {
    const catalogWithoutGeneric: IngredientCatalog = { ...catalog, genericConversions: {} };
    expect(toGrams({ ingredientId: "sugar", quantity: 1, unit: "cup" }, catalogWithoutGeneric)).toEqual({
      ok: false,
      reason: "missing_conversion",
    });
  });

  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])(
    "rejects quantity %s as invalid_quantity",
    (quantity) => {
      expect(toGrams({ ingredientId: "flour", quantity, unit: "g" }, catalog)).toEqual({
        ok: false,
        reason: "invalid_quantity",
      });
    },
  );

  it("checks the quantity before the ingredient", () => {
    expect(toGrams({ ingredientId: "nope", quantity: 0, unit: "g" }, catalog)).toEqual({
      ok: false,
      reason: "invalid_quantity",
    });
  });

  it("reports unknown_ingredient for an id outside the catalog", () => {
    expect(toGrams({ ingredientId: "nope", quantity: 100, unit: "g" }, catalog)).toEqual({
      ok: false,
      reason: "unknown_ingredient",
    });
  });
});
