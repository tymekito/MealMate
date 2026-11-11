import { describe, expect, it } from "vitest";
import { buildCatalog, type IngredientRow, type UnitConversionRow } from "@/lib/services/ingredient-catalog";

const flour: IngredientRow = {
  id: "flour",
  name: "Mąka",
  kcal_per_100g: 364,
  protein_per_100g: 10,
  fat_per_100g: 1,
  carbs_per_100g: 76,
};

const spice: IngredientRow = {
  id: "spice",
  name: "Przyprawa",
  kcal_per_100g: null,
  protein_per_100g: null,
  fat_per_100g: null,
  carbs_per_100g: null,
};

const genericRows: UnitConversionRow[] = [
  { ingredient_id: null, unit: "ml", grams_per_unit: 1 },
  { ingredient_id: null, unit: "tbsp", grams_per_unit: 15 },
  { ingredient_id: null, unit: "tsp", grams_per_unit: 5 },
  { ingredient_id: null, unit: "cup", grams_per_unit: 250 },
];

describe("buildCatalog", () => {
  it("puts rows with ingredient_id = null into genericConversions", () => {
    const catalog = buildCatalog(
      [flour],
      [...genericRows, { ingredient_id: "flour", unit: "tbsp", grams_per_unit: 10 }],
    );

    expect(catalog.genericConversions).toEqual({ ml: 1, tbsp: 15, tsp: 5, cup: 250 });
    expect(catalog.ingredients.get("flour")?.conversions).toEqual({ tbsp: 10 });
  });

  it("maps nutrition values per 100 g and sets nutritionPer100g = null when they are empty", () => {
    const catalog = buildCatalog([flour, spice], []);

    expect(catalog.ingredients.get("flour")).toEqual({
      id: "flour",
      name: "Mąka",
      nutritionPer100g: { kcal: 364, protein: 10, fat: 1, carbs: 76 },
      conversions: {},
    });
    expect(catalog.ingredients.get("spice")).toEqual({
      id: "spice",
      name: "Przyprawa",
      nutritionPer100g: null,
      conversions: {},
    });
  });

  it("groups several conversions of one ingredient and keeps ingredients separate", () => {
    const conversions: UnitConversionRow[] = [
      { ingredient_id: "flour", unit: "tbsp", grams_per_unit: 10 },
      { ingredient_id: "spice", unit: "tsp", grams_per_unit: 2 },
      { ingredient_id: "flour", unit: "cup", grams_per_unit: 130 },
      { ingredient_id: "flour", unit: "tsp", grams_per_unit: 3 },
    ];
    const catalog = buildCatalog([flour, spice], conversions);

    expect(catalog.ingredients.get("flour")?.conversions).toEqual({ tbsp: 10, cup: 130, tsp: 3 });
    expect(catalog.ingredients.get("spice")?.conversions).toEqual({ tsp: 2 });
    expect(catalog.genericConversions).toEqual({});
  });

  it("ignores conversions of ingredients that are not in the catalog", () => {
    const catalog = buildCatalog([flour], [{ ingredient_id: "egg", unit: "piece", grams_per_unit: 60 }]);

    expect([...catalog.ingredients.keys()]).toEqual(["flour"]);
    expect(catalog.ingredients.get("flour")?.conversions).toEqual({});
    expect(catalog.genericConversions).toEqual({});
  });

  it("returns a catalog with generic conversions only when there are no ingredients", () => {
    const catalog = buildCatalog([], genericRows);

    expect(catalog.ingredients.size).toBe(0);
    expect(catalog.genericConversions).toEqual({ ml: 1, tbsp: 15, tsp: 5, cup: 250 });
  });
});
