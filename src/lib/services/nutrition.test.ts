import { describe, expect, it } from "vitest";
import { computeNutrition } from "@/lib/services/nutrition";
import { seedCatalog, seedId } from "@/test/fixtures/seed-catalog";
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

// Expected values below are computed by hand from supabase/seed.sql (per 100 g: kcal / protein / fat / carbs)
// and the generic conversions in the ingredient catalog migration (ml 1 g, tbsp 15 g, tsp 5 g, cup 250 g).
describe("computeNutrition with the seed catalog", () => {
  const seedLine = (name: string, quantity: number, unit: QuantityLine["unit"]): QuantityLine => ({
    ingredientId: seedId(name),
    quantity,
    unit,
  });

  it("converts kg to grams (mąka pszenna 0.5 kg)", () => {
    const result = computeNutrition([seedLine("mąka pszenna", 0.5, "kg")], seedCatalog());

    // 0.5 kg = 500 g; 5 x 364 kcal = 1820 kcal
    expect(result.totals.kcal).toBeCloseTo(1820);
    expect(result.complete).toBe(true);
  });

  it("converts l through the generic ml factor (mleko 2% 0.25 l)", () => {
    const result = computeNutrition([seedLine("mleko 2%", 0.25, "l")], seedCatalog());

    // 0.25 l = 250 ml; generic ml 1 g -> 250 g; 2.5 x 50 kcal = 125 kcal
    expect(result.totals.kcal).toBeCloseTo(125);
    expect(result.complete).toBe(true);
  });

  it("uses the generic cup (mleko 2% 1 cup)", () => {
    const result = computeNutrition([seedLine("mleko 2%", 1, "cup")], seedCatalog());

    // generic cup 250 g; 2.5 x (50 / 3.3 / 2.0 / 4.8) = 125 / 8.25 / 5 / 12
    expect(result.totals.kcal).toBeCloseTo(125);
    expect(result.totals.protein).toBeCloseTo(8.25);
    expect(result.totals.fat).toBeCloseTo(5);
    expect(result.totals.carbs).toBeCloseTo(12);
    expect(result.complete).toBe(true);
  });

  it("prefers the ingredient's own tbsp over the generic one (olej rzepakowy 1 tbsp)", () => {
    const result = computeNutrition([seedLine("olej rzepakowy", 1, "tbsp")], seedCatalog());

    // own tbsp 14 g (not generic 15 g); 0.14 x 884 kcal = 123.76 kcal; 0.14 x 100 g fat = 14 g
    expect(result.totals.kcal).toBeCloseTo(123.76);
    expect(result.totals.fat).toBeCloseTo(14);
    expect(result.complete).toBe(true);
  });

  it("prefers the ingredient's own ml factor over the generic one (olej rzepakowy 100 ml)", () => {
    const result = computeNutrition([seedLine("olej rzepakowy", 100, "ml")], seedCatalog());

    // own ml 0.92 g (not generic 1 g): 100 x 0.92 = 92 g; 0.92 x 884 kcal = 813.28 kcal; 0.92 x 100 g fat = 92 g
    expect(result.totals.kcal).toBeCloseTo(813.28);
    expect(result.totals.fat).toBeCloseTo(92);
    expect(result.complete).toBe(true);
  });

  it("prefers the ingredient's own tsp over the generic one (cukier 2 tsp)", () => {
    const result = computeNutrition([seedLine("cukier", 2, "tsp")], seedCatalog());

    // own tsp 4 g (not generic 5 g): 2 x 4 = 8 g; 0.08 x 400 kcal = 32 kcal; 0.08 x 100 g carbs = 8 g
    expect(result.totals.kcal).toBeCloseTo(32);
    expect(result.totals.carbs).toBeCloseTo(8);
    expect(result.complete).toBe(true);
  });

  it("reports missing_conversion, not missing_nutrition, when both apply (przyprawa domowa 1 piece)", () => {
    const spice = seedLine("przyprawa domowa", 1, "piece");
    const result = computeNutrition([spice], seedCatalog());

    // No own "piece" and generic never covers "piece"; the missing grams win over the missing nutrition.
    expect(result.missing).toEqual([{ line: spice, ingredientName: "przyprawa domowa", reason: "missing_conversion" }]);
    expect(result.complete).toBe(false);
  });

  it("reports missing_nutrition when grams are known (przyprawa domowa 1 tsp)", () => {
    const spice = seedLine("przyprawa domowa", 1, "tsp");
    const result = computeNutrition([spice], seedCatalog());

    // generic tsp 5 g converts, but the seed has no nutrition values for it
    expect(result.missing).toEqual([{ line: spice, ingredientName: "przyprawa domowa", reason: "missing_nutrition" }]);
    expect(result.totals).toEqual({ kcal: 0, protein: 0, fat: 0, carbs: 0 });
    expect(result.complete).toBe(false);
  });

  it("keeps a partial total partial (awokado 1 piece + jajko 1 piece)", () => {
    const avocado = seedLine("awokado", 1, "piece");
    const egg = seedLine("jajko", 1, "piece");
    const result = computeNutrition([avocado, egg], seedCatalog());

    expect(result.complete).toBe(false);
    expect(result.missing).toEqual([{ line: avocado, ingredientName: "awokado", reason: "missing_conversion" }]);
    // Only the egg counts: 1 x 60 g; 0.6 x (143 / 12.6 / 9.9 / 0.7) = 85.8 / 7.56 / 5.94 / 0.42
    expect(result.totals.kcal).toBeCloseTo(85.8);
    expect(result.totals.protein).toBeCloseTo(7.56);
    expect(result.totals.fat).toBeCloseTo(5.94);
    expect(result.totals.carbs).toBeCloseTo(0.42);
  });

  it("reports every line of one ingredient that cannot be counted, at its own position", () => {
    const lines = [seedLine("awokado", 1, "piece"), seedLine("jajko", 1, "piece"), seedLine("awokado", 2, "piece")];
    const result = computeNutrition(lines, seedCatalog());

    // Lines 0 and 2 are awokado in pieces (no conversion); line 1 (jajko) counts.
    expect(result.missing).toHaveLength(2);
    expect(result.missing.map((missing) => lines.indexOf(missing.line))).toEqual([0, 2]);
    expect(result.missing.map((missing) => missing.reason)).toEqual(["missing_conversion", "missing_conversion"]);
    expect(result.missing.map((missing) => missing.ingredientName)).toEqual(["awokado", "awokado"]);
  });
});
