import type { GramsResult, IngredientCatalog, MeasureUnit, QuantityLine } from "@/types";

const GRAMS_PER_KG = 1000;
const ML_PER_L = 1000;

/**
 * Converts one quantity line to grams. Pure and non-throwing: every problem is reported as `{ ok: false, reason }`.
 *
 * Resolution order:
 * 1. invalid quantity (non-finite or <= 0) -> `invalid_quantity`
 * 2. ingredient not in catalog -> `unknown_ingredient`
 * 3. `g` / `kg` -> direct mass (`mass`)
 * 4. `l` -> 1000 x `ml`, then resolved like `ml`
 * 5. ingredient-specific conversion -> `ingredient`
 * 6. generic conversion (never for `piece`) -> `generic`
 * 7. otherwise -> `missing_conversion`
 */
export function toGrams(line: QuantityLine, catalog: IngredientCatalog): GramsResult {
  const { quantity, unit } = line;

  if (!Number.isFinite(quantity) || quantity <= 0) {
    return { ok: false, reason: "invalid_quantity" };
  }

  const ingredient = catalog.ingredients.get(line.ingredientId);
  if (!ingredient) {
    return { ok: false, reason: "unknown_ingredient" };
  }

  if (unit === "g") {
    return { ok: true, grams: quantity, source: "mass" };
  }
  if (unit === "kg") {
    return { ok: true, grams: quantity * GRAMS_PER_KG, source: "mass" };
  }

  const lookupUnit: MeasureUnit = unit === "l" ? "ml" : unit;
  const amount = unit === "l" ? quantity * ML_PER_L : quantity;

  const ingredientFactor = ingredient.conversions[lookupUnit];
  if (ingredientFactor !== undefined) {
    return { ok: true, grams: amount * ingredientFactor, source: "ingredient" };
  }

  const genericFactor = lookupUnit === "piece" ? undefined : catalog.genericConversions[lookupUnit];
  if (genericFactor !== undefined) {
    return { ok: true, grams: amount * genericFactor, source: "generic" };
  }

  return { ok: false, reason: "missing_conversion" };
}
