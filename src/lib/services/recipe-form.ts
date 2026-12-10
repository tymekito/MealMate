import { NUTRITION_FIELDS, type NutritionField } from "@/lib/services/ingredient-nutrition";
import { nutritionFillState, type NutritionDraft } from "@/lib/services/nutrition-draft";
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
  /** The four nutrition values per 100 g as typed; only sent for a row that needs them (see `createNutritionEligibility`). */
  nutrition?: NutritionDraft;
}

export interface RecipeFormValues {
  name: string;
  servings: string;
  steps: string;
  rows: RecipeFormRow[];
}

export type RecipeFormField = "name" | "servings" | "steps" | "photo" | "ingredients";
/** The row error of one nutrition value (`ingredients.<i>.nutrition.<field>`). */
export type NutritionRowField = "nutritionKcal" | "nutritionProtein" | "nutritionFat" | "nutritionCarbs";
/** `nutrition` is an error about the values together (no single field), the rest sit on their field. */
export type RecipeRowField = "row" | "ingredient" | "quantity" | "unit" | "nutrition" | NutritionRowField;

const NUTRITION_ROW_FIELDS: Record<NutritionField, NutritionRowField> = {
  kcal: "nutritionKcal",
  protein: "nutritionProtein",
  fat: "nutritionFat",
  carbs: "nutritionCarbs",
};

/** The row error key of one nutrition value. */
export function nutritionRowField(field: NutritionField): NutritionRowField {
  return NUTRITION_ROW_FIELDS[field];
}

/** Every row error key that belongs to the nutrition values: the row-level one and one per value. */
export const NUTRITION_ROW_ERROR_FIELDS: readonly RecipeRowField[] = [
  "nutrition",
  ...Object.values(NUTRITION_ROW_FIELDS),
];

export const NUTRITION_PARTIAL_MESSAGE = "Uzupełnij wszystkie cztery wartości albo żadnej.";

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

/**
 * Whether a row asks for nutrition values: a new ingredient (not in the catalog yet), or a catalog one
 * that has no values per 100 g. A catalog ingredient that already has them never gets (or sends) any.
 */
export function createNutritionEligibility(options: IngredientOption[]): (ref: IngredientRef) => boolean {
  const withoutValues = new Set(options.filter((option) => !option.hasNutrition).map((option) => option.id));
  return (ref) => ("newName" in ref ? ref.newName !== "" : withoutValues.has(ref.ingredientId));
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
 * The nutrition of a row for the payload: the four values (decimal commas turned into dots) when the row
 * needs them and all four are filled; `undefined` when it does not need them or none is filled. `partial`
 * when it needs them and only some are filled. Typed text of a row that no longer needs them is kept in
 * the form but never sent.
 */
function nutritionForRow(
  row: RecipeFormRow,
  ref: IngredientRef,
  needsNutrition: (ref: IngredientRef) => boolean,
): NutritionPayload | "partial" | undefined {
  const draft = row.nutrition;
  if (draft === undefined || !needsNutrition(ref)) {
    return undefined;
  }
  const state = nutritionFillState(draft);
  if (state === "empty") {
    return undefined;
  }
  if (state === "partial") {
    return "partial";
  }
  return {
    kcal: normalizeQuantity(draft.kcal),
    protein: normalizeQuantity(draft.protein),
    fat: normalizeQuantity(draft.fat),
    carbs: normalizeQuantity(draft.carbs),
  };
}

/**
 * The payload for the recipe API, without blank rows. `rowKeys[i]` is the key of the row sent as
 * `ingredients[i]`, so issues reported by index land on the right row. `nutritionIssues` are the client-side
 * mistakes the schema cannot see (a row with only some of the four values); they use the same issue paths.
 */
export function buildRecipePayload(
  values: RecipeFormValues,
  match: (text: string) => IngredientRef,
  needsNutrition: (ref: IngredientRef) => boolean,
): { payload: RecipePayload; rowKeys: string[]; nutritionIssues: RecipeValidationIssue[] } {
  const sent = values.rows.filter((row) => !isBlankRow(row));
  const nutritionIssues: RecipeValidationIssue[] = [];
  const ingredients = sent.map((row, index) => {
    const ref = match(row.ingredientText);
    const nutrition = nutritionForRow(row, ref, needsNutrition);
    if (nutrition === "partial") {
      nutritionIssues.push({ path: `ingredients.${String(index)}.nutrition`, message: NUTRITION_PARTIAL_MESSAGE });
    }
    return {
      ...ref,
      quantity: normalizeQuantity(row.quantity),
      unit: row.unit,
      ...(typeof nutrition === "object" && { nutrition }),
    };
  });
  return {
    payload: { name: values.name, servings: values.servings, steps: values.steps, ingredients },
    rowKeys: sent.map((row) => row.key),
    nutritionIssues,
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
const ROW_PATH = /^ingredients\.(\d+)(?:\.(\w+)(?:\.(\w+))?)?$/;

/** The row field for the segments after `ingredients.<i>`; `undefined` for a path that is not a row field. */
function rowField(segment: string | undefined, sub: string | undefined): RecipeRowField | undefined {
  if (sub !== undefined) {
    // Only a value of the nutrition has a third segment (`ingredients.<i>.nutrition.kcal`).
    const field = NUTRITION_FIELDS.find((candidate) => candidate === sub);
    return segment === "nutrition" && field !== undefined ? nutritionRowField(field) : undefined;
  }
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
 * their fields, `ingredients.<i>[.<field>]` on the row sent at index `i` (`ingredients.<i>.nutrition` is
 * the row's error about the values together, `ingredients.<i>.nutrition.<value>` the error of one value).
 * Anything else (`payload`, an unknown path or row) is returned in `general`.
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
    const rowMatch = ROW_PATH.exec(path);
    const key = rowMatch ? rowKeys[Number(rowMatch[1])] : undefined;
    const field = rowMatch ? rowField(rowMatch[2], rowMatch[3]) : undefined;
    if (key !== undefined && field !== undefined) {
      const rowErrors = (rows[key] ??= {});
      rowErrors[field] ??= message;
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
