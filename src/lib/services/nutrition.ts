import { toGrams } from "@/lib/services/unit-conversion";
import type { IngredientCatalog, MissingLine, NutritionResult, NutritionValues, QuantityLine } from "@/types";

/**
 * Sums kcal / protein / fat / carbs over a list of lines (a recipe, a day).
 * Lines that cannot be counted are never dropped silently: they are reported in `missing`
 * and excluded from `totals`. Values are not rounded.
 */
export function computeNutrition(lines: QuantityLine[], catalog: IngredientCatalog): NutritionResult {
  const totals: NutritionValues = { kcal: 0, protein: 0, fat: 0, carbs: 0 };
  const missing: MissingLine[] = [];

  for (const line of lines) {
    const ingredient = catalog.ingredients.get(line.ingredientId);
    const ingredientName = ingredient?.name ?? null;

    const grams = toGrams(line, catalog);
    if (!grams.ok) {
      missing.push({ line, ingredientName, reason: grams.reason });
      continue;
    }

    const per100g = ingredient?.nutritionPer100g ?? null;
    if (per100g === null) {
      missing.push({ line, ingredientName, reason: "missing_nutrition" });
      continue;
    }

    const factor = grams.grams / 100;
    totals.kcal += factor * per100g.kcal;
    totals.protein += factor * per100g.protein;
    totals.fat += factor * per100g.fat;
    totals.carbs += factor * per100g.carbs;
  }

  return { totals, complete: missing.length === 0, missing };
}
