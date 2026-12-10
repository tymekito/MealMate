import {
  NUTRITION_FIELDS,
  parseNutritionText,
  per100gToPerKg,
  perKgToPer100g,
  type NutritionField,
} from "@/lib/services/ingredient-nutrition";

/*
 * Pure logic of the nutrition fields (`IngredientNutritionFields`): the values are kept as typed text per
 * 100 g (the only stored value); the per-1 kg column is an input aid. Typing in one column derives the
 * other one, and the column being typed in is never rewritten while typing.
 */

/** The four values of an ingredient per 100 g as typed (a Polish comma or a dot for the macros). */
export type NutritionDraft = Record<NutritionField, string>;

export const EMPTY_NUTRITION_DRAFT: NutritionDraft = { kcal: "", protein: "", fat: "", carbs: "" };

export type NutritionColumn = "per100g" | "perKg";

/** The field and column the member is typing in right now, with the exact text in that input. */
export interface NutritionEdit {
  field: NutritionField;
  column: NutritionColumn;
  text: string;
}

export interface NutritionFieldTexts {
  per100g: string;
  perKg: string;
}

/** How many of the four values are filled: `empty` (none), `partial` (some) or `full` (all four). */
export type NutritionFillState = "empty" | "partial" | "full";

export function nutritionFillState(draft: NutritionDraft): NutritionFillState {
  const filled = NUTRITION_FIELDS.filter((field) => draft[field].trim() !== "").length;
  if (filled === 0) {
    return "empty";
  }
  return filled === NUTRITION_FIELDS.length ? "full" : "partial";
}

/** Whether any of the four values has text (the panel starts open then). */
export function hasNutritionText(draft: NutritionDraft): boolean {
  return nutritionFillState(draft) !== "empty";
}

/** A value as text for an input: a whole number as "155", one decimal as "34.5" (dot decimal). */
function valueText(value: number): string {
  return String(value);
}

/**
 * The text for the other column, derived from what is typed in `column`: "" for empty or not-a-number
 * text (the validation names the mistake in the column that was typed in).
 */
export function derivedColumnText(field: NutritionField, column: NutritionColumn, text: string): string {
  const value = parseNutritionText(text);
  if (value === null) {
    return "";
  }
  return valueText(column === "per100g" ? per100gToPerKg(field, value) : perKgToPer100g(field, value));
}

/**
 * The per-100 g text to store after typing `text` in `column`: the text itself for the per-100 g column;
 * for the per-1 kg column the converted value, or the text as typed when it is not a number (so the
 * validation still sees, and names, the mistake) and "" when it is empty.
 */
export function per100gTextAfterEdit(field: NutritionField, column: NutritionColumn, text: string): string {
  if (column === "per100g") {
    return text;
  }
  if (text.trim() === "") {
    return "";
  }
  const derived = derivedColumnText(field, "perKg", text);
  return derived === "" ? text : derived;
}

/**
 * The texts shown in the two inputs of a field: while `edit` is on this field the typed column keeps
 * its exact text and the other one is derived from it; otherwise the per-1 kg column is derived from
 * the stored per-100 g text.
 */
export function nutritionFieldTexts(
  field: NutritionField,
  per100gText: string,
  edit: NutritionEdit | null,
): NutritionFieldTexts {
  if (edit?.field === field) {
    const other = derivedColumnText(field, edit.column, edit.text);
    return edit.column === "per100g" ? { per100g: edit.text, perKg: other } : { per100g: other, perKg: edit.text };
  }
  return { per100g: per100gText, perKg: derivedColumnText(field, "per100g", per100gText) };
}
