import { recipeInputSchema, validatePhoto } from "@/lib/services/recipes";
import type { MeasureUnit, RecipeIngredientLine, RecipeValidationIssue } from "@/types";

/*
 * Pure helpers of the recipe form (`useRecipeForm`): turning what the member typed into the API
 * payload, matching ingredient names against the catalog, and mapping validation issues (from the
 * client-side check or a `400` response) back onto the form's fields and rows.
 */

/** A catalog ingredient offered as a suggestion; `hasNutrition` is false while its values per 100 g are missing. */
export interface IngredientOption {
  id: string;
  name: string;
  hasNutrition: boolean;
}

/** One ingredient row as typed: the raw texts are kept, so nothing the member entered is lost. */
export interface RecipeFormRow {
  key: string;
  ingredientText: string;
  quantity: string;
  unit: MeasureUnit;
}

export interface RecipeFormValues {
  name: string;
  servings: string;
  steps: string;
  rows: RecipeFormRow[];
}

export type RecipeFormField = "name" | "servings" | "steps" | "photo" | "ingredients";
export type RecipeRowField = "row" | "ingredient" | "quantity" | "unit" | "nutrition";

/** Error messages per form field and per row (by row `key`); the first message for a target wins. */
export interface RecipeFieldErrors {
  fields: Partial<Record<RecipeFormField, string>>;
  rows: Partial<Record<string, Partial<Record<RecipeRowField, string>>>>;
}

export const EMPTY_FIELD_ERRORS: RecipeFieldErrors = { fields: {}, rows: {} };

export type IngredientRef = { ingredientId: string } | { newName: string };

/** The four nutrition values of a line per 100 g as typed (dot decimals). */
export interface NutritionPayload {
  kcal: string;
  protein: string;
  fat: string;
  carbs: string;
}

/** The recipe as sent in the `payload` field: numbers stay as typed (dot decimals), the schema converts them. */
export interface RecipePayload {
  name: string;
  servings: string;
  steps: string;
  ingredients: (IngredientRef & { quantity: string; unit: MeasureUnit; nutrition?: NutritionPayload })[];
}

function normalizeName(name: string): string {
  return name.trim().toLocaleLowerCase("pl");
}

/**
 * A matcher of typed ingredient names: the trimmed text compared case-insensitively with the catalog
 * gives `ingredientId`; no match gives `newName` (the trimmed text, possibly empty).
 */
export function createIngredientMatcher(options: IngredientOption[]): (text: string) => IngredientRef {
  const byName = new Map<string, string>();
  for (const option of options) {
    const key = normalizeName(option.name);
    if (!byName.has(key)) {
      byName.set(key, option.id);
    }
  }
  return (text) => {
    const trimmed = text.trim();
    const id = trimmed === "" ? undefined : byName.get(normalizeName(trimmed));
    return id === undefined ? { newName: trimmed } : { ingredientId: id };
  };
}

/** A typed quantity with a decimal comma turned into a dot ("1,5" → "1.5"). */
export function normalizeQuantity(text: string): string {
  return text.trim().replace(/,/g, ".");
}

/** A row with neither an ingredient nor a quantity typed; it is left out of the recipe. */
export function isBlankRow(row: Pick<RecipeFormRow, "ingredientText" | "quantity">): boolean {
  return row.ingredientText.trim() === "" && row.quantity.trim() === "";
}

/**
 * The payload for the recipe API, without blank rows. `rowKeys[i]` is the key of the row sent as
 * `ingredients[i]`, so issues reported by index land on the right row.
 */
export function buildRecipePayload(
  values: RecipeFormValues,
  match: (text: string) => IngredientRef,
): { payload: RecipePayload; rowKeys: string[] } {
  const sent = values.rows.filter((row) => !isBlankRow(row));
  return {
    payload: {
      name: values.name,
      servings: values.servings,
      steps: values.steps,
      ingredients: sent.map((row) => ({
        ...match(row.ingredientText),
        quantity: normalizeQuantity(row.quantity),
        unit: row.unit,
      })),
    },
    rowKeys: sent.map((row) => row.key),
  };
}

/** The client-side check: the same schema and photo rules as the API, with the same issue paths. */
export function validateRecipeForm(
  payload: RecipePayload,
  photo: { type: string; size: number } | null,
): RecipeValidationIssue[] {
  const issues: RecipeValidationIssue[] = [];
  const parsed = recipeInputSchema.safeParse(payload);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const path = issue.path.map(String).join(".");
      issues.push({ path: path === "" ? "payload" : path, message: issue.message });
    }
  }
  if (photo !== null) {
    const check = validatePhoto(photo);
    if (!check.ok) {
      issues.push({ path: "photo", message: check.message });
    }
  }
  return issues;
}

const FORM_FIELDS = new Set<string>(["name", "servings", "steps", "photo", "ingredients"]);
const ROW_PATH = /^ingredients\.(\d+)(?:\.(\w+))?$/;
// A value of the line's nutrition (`ingredients.<i>.nutrition.kcal`) is reported on the nutrition field.
const NUTRITION_VALUE_PATH = /^(ingredients\.\d+\.nutrition)\.(?:kcal|protein|fat|carbs)$/;

function rowField(segment: string | undefined): RecipeRowField {
  switch (segment) {
    case undefined:
      return "row";
    case "quantity":
      return "quantity";
    case "unit":
      return "unit";
    case "nutrition":
      return "nutrition";
    case "ingredientId":
    case "newName":
      return "ingredient";
    default:
      return "row";
  }
}

/**
 * Places validation issues on the form: `name` / `servings` / `steps` / `photo` / `ingredients` on
 * their fields, `ingredients.<i>[.<field>]` on the row sent at index `i` (`ingredients.<i>.nutrition.<value>`
 * counts as the row's `nutrition` field). Anything else (`payload`, an unknown path or row) is returned
 * in `general`.
 */
export function issuesToFieldErrors(
  issues: RecipeValidationIssue[],
  rowKeys: string[],
): { fieldErrors: RecipeFieldErrors; general: string[] } {
  const fields: RecipeFieldErrors["fields"] = {};
  const rows: RecipeFieldErrors["rows"] = {};
  const general: string[] = [];

  for (const { path, message } of issues) {
    if (FORM_FIELDS.has(path)) {
      const field = path as RecipeFormField;
      fields[field] ??= message;
      continue;
    }
    const rowMatch = ROW_PATH.exec(path.replace(NUTRITION_VALUE_PATH, "$1"));
    const key = rowMatch ? rowKeys[Number(rowMatch[1])] : undefined;
    if (rowMatch && key !== undefined) {
      const rowErrors = (rows[key] ??= {});
      rowErrors[rowField(rowMatch[2])] ??= message;
      continue;
    }
    if (!general.includes(message)) {
      general.push(message);
    }
  }

  return { fieldErrors: { fields, rows }, general };
}

/** Form rows for a saved recipe's lines, in recipe order; quantities with a dot decimal. */
export function rowsFromRecipe(
  lines: Pick<RecipeIngredientLine, "ingredientName" | "quantity" | "unit">[],
): RecipeFormRow[] {
  return lines.map((line, index) => ({
    key: `row-${String(index)}`,
    ingredientText: line.ingredientName,
    quantity: String(line.quantity),
    unit: line.unit,
  }));
}

/** The message for a failed save that is not a validation error. */
export function saveErrorMessage(status: number): string {
  switch (status) {
    case 401:
      return "Sesja wygasła. Zaloguj się ponownie.";
    case 404:
      return "Ten przepis już nie istnieje.";
    case 503:
      return "Zapisywanie przepisów jest chwilowo niedostępne. Spróbuj ponownie później.";
    default:
      return "Nie udało się zapisać przepisu. Spróbuj ponownie.";
  }
}

export const NETWORK_ERROR_MESSAGE = "Nie udało się zapisać przepisu. Sprawdź połączenie i spróbuj ponownie.";
export const FIX_FIELDS_MESSAGE = "Popraw zaznaczone pola.";

const RECIPE_WARNINGS: Readonly<Partial<Record<string, string>>> = {
  photo_upload_failed: "Przepis zapisano, ale nie udało się dodać zdjęcia",
};

/** The recipe page after a save, carrying the API's `warning` (if any) as `?warning=`. */
export function recipeHref(id: string, warning?: string | null): string {
  const base = `/recipes/${encodeURIComponent(id)}`;
  return warning ? `${base}?warning=${encodeURIComponent(warning)}` : base;
}

/** The banner text for a `?warning=` value; only known keys have one, anything else is ignored. */
export function recipeWarningMessage(warning: string | null): string | null {
  if (warning === null || !Object.hasOwn(RECIPE_WARNINGS, warning)) {
    return null;
  }
  return RECIPE_WARNINGS[warning] ?? null;
}
