import { NUTRITION_FIELDS, ingredientNutritionSchema, type NutritionField } from "@/lib/services/ingredient-nutrition";
import { EMPTY_NUTRITION_DRAFT, type NutritionDraft } from "@/lib/services/nutrition-draft";
import { FIX_FIELDS_MESSAGE, normalizeQuantity } from "@/lib/services/recipe-form";
import type { NutritionValues, RecipeValidationIssue } from "@/types";

/*
 * Pure parts of editing one ingredient's nutrition on the recipe page (`IngredientNutritionEditor`): the
 * typed drafts, the request body of `PATCH /api/ingredients/<id>/nutrition`, validation issues placed on
 * the fields the shared component shows, and the Polish message of a failed save.
 */

/** What `IngredientNutritionFields` shows for errors: one message per value, and one for the macros together. */
export interface NutritionDraftErrors {
  errors: Partial<Record<NutritionField, string>>;
  rowError?: string;
}

export const NO_NUTRITION_ERRORS: NutritionDraftErrors = { errors: {} };

export const NUTRITION_NETWORK_ERROR_MESSAGE = "Nie udało się zapisać wartości. Sprawdź połączenie i spróbuj ponownie.";

/** The values as the editor starts from them: each as plain text (kcal whole, a dot decimal); empty without values. */
export function draftFromValues(values: NutritionValues | null): NutritionDraft {
  if (values === null) {
    return EMPTY_NUTRITION_DRAFT;
  }
  return {
    kcal: String(values.kcal),
    protein: String(values.protein),
    fat: String(values.fat),
    carbs: String(values.carbs),
  };
}

/**
 * Places validation issues (from the client check or a `400` response) on the fields: a path naming one of
 * the four values goes to that value, anything else (`nutrition`, an empty path, an unknown one) is about
 * the values together. The first message for a target wins.
 */
export function issuesToDraftErrors(issues: RecipeValidationIssue[]): NutritionDraftErrors {
  const errors: NutritionDraftErrors["errors"] = {};
  let rowError: string | undefined;
  for (const { path, message } of issues) {
    const field = NUTRITION_FIELDS.find((candidate) => candidate === path);
    if (field === undefined) {
      rowError ??= message;
    } else {
      errors[field] ??= message;
    }
  }
  return rowError === undefined ? { errors } : { errors, rowError };
}

export type DraftCheck = { ok: true; values: NutritionValues } | { ok: false; errors: NutritionDraftErrors };

/**
 * The client-side check before saving: the same schema as the API (a Polish decimal comma becomes a dot
 * first). All four values are needed (the database holds all or none), so an empty one is reported with the
 * schema's "required" message. On success `values` are the numbers to send, per 100 g.
 */
export function checkNutritionDraft(draft: NutritionDraft): DraftCheck {
  const parsed = ingredientNutritionSchema.safeParse({
    kcal: normalizeQuantity(draft.kcal),
    protein: normalizeQuantity(draft.protein),
    fat: normalizeQuantity(draft.fat),
    carbs: normalizeQuantity(draft.carbs),
  });
  if (parsed.success) {
    const { kcal, protein, fat, carbs } = parsed.data;
    return { ok: true, values: { kcal, protein, fat, carbs } };
  }
  return {
    ok: false,
    errors: issuesToDraftErrors(
      parsed.error.issues.map((issue) => ({ path: issue.path.map(String).join("."), message: issue.message })),
    ),
  };
}

/** The message for a failed save that is not a validation error. */
export function nutritionSaveErrorMessage(status: number): string {
  switch (status) {
    case 401:
      return "Sesja wygasła. Zaloguj się ponownie.";
    case 404:
      return "Nie znaleziono składnika.";
    default:
      return "Nie udało się zapisać wartości. Spróbuj ponownie.";
  }
}

function isIssueList(value: unknown): value is RecipeValidationIssue[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every(
      (issue: unknown) =>
        typeof issue === "object" &&
        issue !== null &&
        typeof (issue as { path?: unknown }).path === "string" &&
        typeof (issue as { message?: unknown }).message === "string",
    )
  );
}

/** What to show after the API refused a save: the alert text and, for a `400`, the messages under the fields. */
export interface NutritionSaveFeedback extends NutritionDraftErrors {
  message: string;
}

/** Maps a non-OK response (its status and parsed JSON body, `null` when it had none) to what the editor shows. */
export function nutritionSaveFeedback(status: number, body: unknown): NutritionSaveFeedback {
  const issues = (body as { issues?: unknown } | null)?.issues;
  if (status === 400 && isIssueList(issues)) {
    return { ...issuesToDraftErrors(issues), message: FIX_FIELDS_MESSAGE };
  }
  return { errors: {}, message: nutritionSaveErrorMessage(status) };
}
