import type { Database } from "@/db/database.types";

// --- Ingredient catalog & conversion engine ---

export type MeasureUnit = Database["public"]["Enums"]["measure_unit"];

export interface NutritionValues {
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
}

export interface CatalogIngredient {
  id: string;
  name: string;
  nutritionPer100g: NutritionValues | null;
  /** Grams per unit, specific to this ingredient. */
  conversions: Partial<Record<MeasureUnit, number>>;
}

export interface IngredientCatalog {
  ingredients: Map<string, CatalogIngredient>;
  /** Grams per unit, applicable to any ingredient (never used for `piece`). */
  genericConversions: Partial<Record<MeasureUnit, number>>;
}

export interface QuantityLine {
  ingredientId: string;
  quantity: number;
  unit: MeasureUnit;
}

export type GramsSource = "mass" | "ingredient" | "generic";

export type GramsFailure = "invalid_quantity" | "unknown_ingredient" | "missing_conversion";

export type GramsResult = { ok: true; grams: number; source: GramsSource } | { ok: false; reason: GramsFailure };

export interface MissingLine {
  line: QuantityLine;
  ingredientName: string | null;
  reason: GramsFailure | "missing_nutrition";
}

export interface NutritionResult {
  totals: NutritionValues;
  complete: boolean;
  missing: MissingLine[];
}

// --- Recipes ---

/** One ingredient line of a saved recipe, in recipe order (`position` is 1-based). */
export interface RecipeIngredientLine {
  ingredientId: string;
  ingredientName: string;
  quantity: number;
  unit: MeasureUnit;
  position: number;
  /** The ingredient's values per 100 g from the catalog; `null` while they are not filled in. */
  nutritionPer100g: NutritionValues | null;
}

/** A recipe's macros: the whole recipe (`totals`) and one serving, plus the lines not counted. */
export interface RecipeNutritionSummary {
  totals: NutritionValues;
  perServing: NutritionValues;
  complete: boolean;
  missing: MissingLine[];
}

export interface RecipeListItem {
  id: string;
  name: string;
  servings: number;
  /** Object path in the `recipe-photos` bucket, not a URL. */
  photoPath: string | null;
  summary: RecipeNutritionSummary;
}

export interface RecipeDetail {
  id: string;
  name: string;
  servings: number;
  steps: string;
  /** Object path in the `recipe-photos` bucket, not a URL. */
  photoPath: string | null;
  ingredients: RecipeIngredientLine[];
  summary: RecipeNutritionSummary;
  updatedAt: string;
}

/** A recipe on the library list with its signed photo URL (`null` when it has no photo). */
export interface RecipeListEntry {
  recipe: RecipeListItem;
  photoUrl: string | null;
}

/** The library page's view: the recipes matching `query` (`""` means no search), or a failed load. */
export type RecipeLibrary =
  { kind: "ready"; query: string; entries: RecipeListEntry[] } | { kind: "error"; query: string };

/**
 * One validation problem in a `400 { error: "validation", issues }` response of the recipe API:
 * `path` is the dotted field path (`name`, `ingredients.0.quantity`, `photo`, `payload`), `message`
 * is in Polish.
 */
export interface RecipeValidationIssue {
  path: string;
  message: string;
}

// --- Chat assistant ---

export type AssistantDraftStatus = Database["public"]["Enums"]["assistant_draft_status"];

/** A proposed action awaiting (or past) the member's decision, as shown on a draft card. */
export interface AssistantDraftDTO {
  id: string;
  action: string;
  summary: string;
  status: AssistantDraftStatus;
  resultMessage: string | null;
  error: string | null;
  createdAt: string;
}

// --- Daily targets ---

/** A member's daily target, in effect from `effectiveFrom` (`YYYY-MM-DD`) until the next target. */
export interface DailyTarget {
  kcalTarget: number;
  mealsPerDay: number;
  effectiveFrom: string;
}

/** The dashboard's view of today's target: set, not set yet, or failed to load. */
export type DashboardTarget =
  { kind: "set"; kcalTarget: number; mealsPerDay: number } | { kind: "empty" } | { kind: "error" };

// --- Meal plan ---

/**
 * One meal in a member's plan as stored: the day (`YYYY-MM-DD`), servings and the recipe it points
 * at. `name` is the recipe's current name, or the name remembered when the recipe was deleted.
 * `recipe` is `null` for a deleted recipe; otherwise its servings and lines (in recipe order), from
 * which the meal's nutrition (or the shopping list) is computed live.
 */
export interface PlanEntry {
  id: string;
  date: string;
  servings: number;
  recipeId: string | null;
  name: string;
  recipe: { servings: number; lines: QuantityLine[] } | null;
}

export type PlanMealStatus = "ok" | "incomplete" | "recipe_deleted";

/** A planned meal with its nutrition for the meal's servings (`null` when the recipe was deleted). Not rounded. */
export interface PlanMeal {
  id: string;
  recipeId: string | null;
  name: string;
  servings: number;
  nutrition: NutritionValues | null;
  status: PlanMealStatus;
  missing: MissingLine[];
}

/** The day's kcal against the target: `totalKcal` rounded as displayed, `percent` capped at 100. */
export interface KcalProgress {
  targetKcal: number;
  totalKcal: number;
  remainingKcal: number;
  overKcal: number;
  percent: number;
}

/**
 * A day of the plan: meals in the order they were added, their summed nutrition (meals without
 * nutrition are left out), `complete` only when every meal counted fully, and the target in effect
 * on that day (`kcal` is `null` without a target).
 */
export interface DayPlan {
  date: string;
  meals: PlanMeal[];
  totals: NutritionValues;
  complete: boolean;
  target: DailyTarget | null;
  kcal: KcalProgress | null;
}

/** The dashboard's "Dziś" card: today's plan against the target, or a failed load. */
export type DashboardToday =
  | {
      kind: "loaded";
      totalKcal: number;
      targetKcal: number | null;
      mealsCount: number;
      mealsTarget: number | null;
      complete: boolean;
    }
  | { kind: "error" };

// --- Shopping list ---

/** A unit on the shopping list: `kg` and `l` are normalized to `g` and `ml` before summing. */
export type ShoppingUnit = Exclude<MeasureUnit, "kg" | "l">;

/** One unit's summed quantity of an item, with its grams, or why they could not be computed. */
export interface ShoppingAmount {
  unit: ShoppingUnit;
  quantity: number;
  grams: number | null;
  reason: GramsFailure | null;
}

/** A planned meal whose recipe was deleted, so its ingredients are missing from the list. */
export interface ShoppingGap {
  date: string;
  name: string;
}

/**
 * One ingredient on the list, once, with its quantities per unit (in a fixed unit order).
 * `ingredientId` is `null` for an ingredient that is not (or no longer) in the catalog.
 */
export interface ShoppingItemDraft {
  ingredientId: string | null;
  name: string;
  amounts: ShoppingAmount[];
}

/** A list computed from the plan, before it is saved: days ascending, items by name, gaps in plan order. */
export interface ShoppingListDraft {
  dates: string[];
  items: ShoppingItemDraft[];
  gaps: ShoppingGap[];
}

export type ShoppingItem = ShoppingItemDraft & { id: string; checked: boolean };

/** The member's saved, current shopping list (a snapshot), items in display order. */
export interface ShoppingList {
  id: string;
  dates: string[];
  gaps: ShoppingGap[];
  items: ShoppingItem[];
  createdAt: string;
}

/** A list row's ready texts: "2 szt. + 50 g", "ok. 170 g" (`null` when there is nothing to add). */
export interface ShoppingItemView {
  name: string;
  measure: string;
  weight: string | null;
  hasGap: boolean;
}

/** A day to choose on the new list form: "pon. 16.11", "Dziś" / "Jutro" / `null`, planned meals. */
export interface ShoppingDayOption {
  date: string;
  label: string;
  relative: string | null;
  meals: number;
}
