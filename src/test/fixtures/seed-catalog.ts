import { buildCatalog, type IngredientRow, type UnitConversionRow } from "@/lib/services/ingredient-catalog";
import type { IngredientCatalog } from "@/types";

/*
 * The ingredient catalog of the local seed, for unit tests whose expected values are computed by hand.
 *
 * Every value here MUST match `supabase/seed.sql` (ingredients per 100 g and their own conversions)
 * and the generic conversions in `supabase/migrations/20261111120000_ingredient_catalog.sql`.
 * Change them together: a test oracle is only as good as the numbers it was computed from.
 * The ids are stable fakes; the database generates its own.
 */

export const SEED_INGREDIENTS: IngredientRow[] = [
  {
    id: "00000000-0000-4000-8000-000000000001",
    name: "jajko",
    kcal_per_100g: 143,
    protein_per_100g: 12.6,
    fat_per_100g: 9.9,
    carbs_per_100g: 0.7,
  },
  {
    id: "00000000-0000-4000-8000-000000000002",
    name: "mąka pszenna",
    kcal_per_100g: 364,
    protein_per_100g: 10.3,
    fat_per_100g: 1.0,
    carbs_per_100g: 76.3,
  },
  {
    id: "00000000-0000-4000-8000-000000000003",
    name: "mleko 2%",
    kcal_per_100g: 50,
    protein_per_100g: 3.3,
    fat_per_100g: 2.0,
    carbs_per_100g: 4.8,
  },
  {
    id: "00000000-0000-4000-8000-000000000004",
    name: "olej rzepakowy",
    kcal_per_100g: 884,
    protein_per_100g: 0,
    fat_per_100g: 100,
    carbs_per_100g: 0,
  },
  {
    id: "00000000-0000-4000-8000-000000000005",
    name: "cukier",
    kcal_per_100g: 400,
    protein_per_100g: 0,
    fat_per_100g: 0,
    carbs_per_100g: 100,
  },
  {
    id: "00000000-0000-4000-8000-000000000006",
    name: "awokado",
    kcal_per_100g: 160,
    protein_per_100g: 2.0,
    fat_per_100g: 14.7,
    carbs_per_100g: 8.5,
  },
  {
    id: "00000000-0000-4000-8000-000000000007",
    name: "przyprawa domowa",
    kcal_per_100g: null,
    protein_per_100g: null,
    fat_per_100g: null,
    carbs_per_100g: null,
  },
];

/** The id of a seed ingredient by its exact seed name; throws on a name that is not in the seed. */
export function seedId(name: string): string {
  const row = SEED_INGREDIENTS.find((ingredient) => ingredient.name === name);
  if (!row) {
    throw new Error(`No seed ingredient named "${name}"`);
  }
  return row.id;
}

export const SEED_CONVERSIONS: UnitConversionRow[] = [
  // Own conversions, from supabase/seed.sql.
  { ingredient_id: seedId("jajko"), unit: "piece", grams_per_unit: 60 },
  { ingredient_id: seedId("mąka pszenna"), unit: "tbsp", grams_per_unit: 10 },
  { ingredient_id: seedId("olej rzepakowy"), unit: "tbsp", grams_per_unit: 14 },
  { ingredient_id: seedId("olej rzepakowy"), unit: "ml", grams_per_unit: 0.92 },
  { ingredient_id: seedId("cukier"), unit: "tsp", grams_per_unit: 4 },
  // Generic conversions (ingredient_id = null), from the ingredient catalog migration.
  { ingredient_id: null, unit: "ml", grams_per_unit: 1 },
  { ingredient_id: null, unit: "tbsp", grams_per_unit: 15 },
  { ingredient_id: null, unit: "tsp", grams_per_unit: 5 },
  { ingredient_id: null, unit: "cup", grams_per_unit: 250 },
];

/** A fresh catalog of the seed (a new object per call, so a test may not leak changes into another). */
export function seedCatalog(): IngredientCatalog {
  return buildCatalog(SEED_INGREDIENTS, SEED_CONVERSIONS);
}
