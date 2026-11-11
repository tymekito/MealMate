import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Tables } from "@/db/database.types";
import type { CatalogIngredient, IngredientCatalog, NutritionValues } from "@/types";

/** Columns of `ingredients` the catalog needs. */
export type IngredientRow = Pick<
  Tables<"ingredients">,
  "id" | "name" | "kcal_per_100g" | "protein_per_100g" | "fat_per_100g" | "carbs_per_100g"
>;

/** Columns of `unit_conversions` the catalog needs. */
export type UnitConversionRow = Pick<Tables<"unit_conversions">, "ingredient_id" | "unit" | "grams_per_unit">;

const INGREDIENT_COLUMNS = "id, name, kcal_per_100g, protein_per_100g, fat_per_100g, carbs_per_100g";
const CONVERSION_COLUMNS = "ingredient_id, unit, grams_per_unit";

function toNutrition(row: IngredientRow): NutritionValues | null {
  const { kcal_per_100g: kcal, protein_per_100g: protein, fat_per_100g: fat, carbs_per_100g: carbs } = row;
  // The schema guarantees "all or none"; any gap is treated as no nutrition data.
  if (kcal === null || protein === null || fat === null || carbs === null) {
    return null;
  }
  return { kcal, protein, fat, carbs };
}

/**
 * Turns `ingredients` and `unit_conversions` rows into the engine's `IngredientCatalog`. Pure.
 * Rows with `ingredient_id = null` become generic conversions; the rest go to their ingredient.
 * Conversions pointing at an ingredient that is not among `ingredientRows` are ignored.
 */
export function buildCatalog(ingredientRows: IngredientRow[], conversionRows: UnitConversionRow[]): IngredientCatalog {
  const ingredients = new Map<string, CatalogIngredient>();
  for (const row of ingredientRows) {
    ingredients.set(row.id, { id: row.id, name: row.name, nutritionPer100g: toNutrition(row), conversions: {} });
  }

  const genericConversions: IngredientCatalog["genericConversions"] = {};
  for (const row of conversionRows) {
    if (row.ingredient_id === null) {
      genericConversions[row.unit] = row.grams_per_unit;
      continue;
    }
    const ingredient = ingredients.get(row.ingredient_id);
    if (ingredient) {
      ingredient.conversions[row.unit] = row.grams_per_unit;
    }
  }

  return { ingredients, genericConversions };
}

/**
 * Loads the given ingredients, their conversions and all generic conversions.
 * An empty `ingredientIds` list yields a catalog with generic conversions only.
 * Throws on any Supabase error; presenting it is up to the caller.
 */
export async function loadIngredientCatalog(
  supabase: SupabaseClient<Database>,
  ingredientIds: string[],
): Promise<IngredientCatalog> {
  const ids = [...new Set(ingredientIds)];

  const genericQuery = supabase.from("unit_conversions").select(CONVERSION_COLUMNS).is("ingredient_id", null);

  if (ids.length === 0) {
    const generic = await genericQuery;
    if (generic.error) {
      throw new Error(`Failed to load generic unit conversions: ${generic.error.message}`);
    }
    return buildCatalog([], generic.data);
  }

  const [ingredients, specific, generic] = await Promise.all([
    supabase.from("ingredients").select(INGREDIENT_COLUMNS).in("id", ids),
    supabase.from("unit_conversions").select(CONVERSION_COLUMNS).in("ingredient_id", ids),
    genericQuery,
  ]);

  if (ingredients.error) {
    throw new Error(`Failed to load ingredients: ${ingredients.error.message}`);
  }
  if (specific.error) {
    throw new Error(`Failed to load ingredient unit conversions: ${specific.error.message}`);
  }
  if (generic.error) {
    throw new Error(`Failed to load generic unit conversions: ${generic.error.message}`);
  }

  return buildCatalog(ingredients.data, [...generic.data, ...specific.data]);
}
