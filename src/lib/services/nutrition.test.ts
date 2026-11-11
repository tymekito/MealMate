import { describe, expect, it } from "vitest";
import { computeNutrition } from "@/lib/services/nutrition";
import type { CatalogIngredient, IngredientCatalog, QuantityLine } from "@/types";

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

describe("computeNutrition", () => {
  it("sums complete lines (100 g flour + 2 eggs)", () => {
    const result = computeNutrition([flour100g, twoEggs], catalog);

    // flour 100 g: 364 / 10 / 1 / 76; eggs 120 g: 171.6 / 15.12 / 11.4 / 0.84
    expect(result.totals.kcal).toBeCloseTo(535.6);
    expect(result.totals.protein).toBeCloseTo(25.12);
    expect(result.totals.fat).toBeCloseTo(12.4);
    expect(result.totals.carbs).toBeCloseTo(76.84);
    expect(result.complete).toBe(true);
    expect(result.missing).toEqual([]);
  });

  it("excludes an ingredient without nutrition data and reports it as missing_nutrition", () => {
    const spiceLine: QuantityLine = { ingredientId: "spice", quantity: 1, unit: "tsp" };
    const result = computeNutrition([flour100g, spiceLine], catalog);

    expect(result.totals.kcal).toBeCloseTo(364);
    expect(result.totals.protein).toBeCloseTo(10);
    expect(result.totals.fat).toBeCloseTo(1);
    expect(result.totals.carbs).toBeCloseTo(76);
    expect(result.complete).toBe(false);
    expect(result.missing).toEqual([{ line: spiceLine, ingredientName: "Przyprawa", reason: "missing_nutrition" }]);
  });

  it("reports a line without a conversion as missing_conversion and still sums the others", () => {
    const avocadoLine: QuantityLine = { ingredientId: "avocado", quantity: 2, unit: "piece" };
    const result = computeNutrition([flour100g, avocadoLine, twoEggs], catalog);

    expect(result.totals.kcal).toBeCloseTo(535.6);
    expect(result.totals.protein).toBeCloseTo(25.12);
    expect(result.totals.fat).toBeCloseTo(12.4);
    expect(result.totals.carbs).toBeCloseTo(76.84);
    expect(result.complete).toBe(false);
    expect(result.missing).toEqual([{ line: avocadoLine, ingredientName: "Awokado", reason: "missing_conversion" }]);
  });

  it("reports unknown ingredients and invalid quantities with the reason from toGrams", () => {
    const unknownLine: QuantityLine = { ingredientId: "nope", quantity: 100, unit: "g" };
    const invalidLine: QuantityLine = { ingredientId: "flour", quantity: 0, unit: "g" };
    const result = computeNutrition([unknownLine, invalidLine], catalog);

    expect(result.totals).toEqual({ kcal: 0, protein: 0, fat: 0, carbs: 0 });
    expect(result.complete).toBe(false);
    expect(result.missing).toEqual([
      { line: unknownLine, ingredientName: null, reason: "unknown_ingredient" },
      { line: invalidLine, ingredientName: "Mąka", reason: "invalid_quantity" },
    ]);
  });

  it("returns zeros and complete for an empty list", () => {
    expect(computeNutrition([], catalog)).toEqual({
      totals: { kcal: 0, protein: 0, fat: 0, carbs: 0 },
      complete: true,
      missing: [],
    });
  });
});
