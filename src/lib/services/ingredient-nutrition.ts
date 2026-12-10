import { z } from "zod";
import type { NutritionValues } from "@/types";

/*
 * The rules for the nutrition values of one catalog ingredient (per 100 g): limits, the 100 g <-> 1 kg
 * conversion with its rounding, and the validation schema. Shared by the recipe form, the
 * `PATCH /api/ingredients/<id>/nutrition` route and the recipe payload, so every entry point agrees.
 * Only the per-100 g values are stored; the per-kg view is an input aid.
 */

// Limits mirror the check constraint `ingredients_nutrition_ranges` in
// supabase/migrations/20261210190000_ingredient_nutrition_editing.sql.
export const KCAL_PER_100G_MAX = 900;
export const MACRO_PER_100G_MAX = 100;
/** Protein + fat + carbs may slightly exceed 100 g (rounding in label data). */
export const MACRO_SUM_PER_100G_MAX = 101;

export type NutritionField = keyof NutritionValues;

/** The nutrition values in the order the form shows them. */
export const NUTRITION_FIELDS: readonly NutritionField[] = ["kcal", "protein", "fat", "carbs"];

/*
 * Decimal arithmetic is done on integers. A value is scaled by 10^SCALE_DIGITS into an integer (the
 * `toPrecision` call drops float noise such as 1.005 * 1e6 = 1004999.9999999999) and rounded with
 * `divideHalfUp`. `toFixed` is never used: it rounds the binary float, so 1.55 would give "1.6" only
 * by luck and 1.005 would give "1.00".
 */
const SCALE_DIGITS = 6;
const SCALE = 10 ** SCALE_DIGITS;

function toScaled(value: number): number {
  return Math.round(Number((value * SCALE).toPrecision(15)));
}

/** `numerator / denominator` rounded to the nearest integer, a half going up (towards +infinity). */
function divideHalfUp(numerator: number, denominator: number): number {
  return Math.floor((2 * numerator + denominator) / (2 * denominator));
}

/** A value scaled by `SCALE` as kcal (whole, half up) or protein / fat / carbs (one decimal, half up). */
function roundScaled(field: NutritionField, scaled: number): number {
  if (field === "kcal") {
    return divideHalfUp(scaled, SCALE);
  }
  return divideHalfUp(scaled, SCALE / 10) / 10;
}

/** Kcal as a whole number (half up); protein / fat / carbs to one decimal (half up). */
export function roundNutritionValue(field: NutritionField, value: number): number {
  return roundScaled(field, toScaled(value));
}

/** A value per 100 g as per 1 kg: multiplied by 10, then rounded (kcal whole, macros one decimal). */
export function per100gToPerKg(field: NutritionField, value: number): number {
  return roundScaled(field, toScaled(value) * 10);
}

/** A value per 1 kg as per 100 g: divided by 10, then rounded (kcal whole, macros one decimal). */
export function perKgToPer100g(field: NutritionField, value: number): number {
  // Dividing the scaled integer keeps the half-up step on the exact decimal, not on a float quotient.
  const scaled = toScaled(value);
  if (field === "kcal") {
    return divideHalfUp(scaled, SCALE * 10);
  }
  // Tenths of the per-100 g value equal the per-kg value itself (x / 10 * 10).
  return divideHalfUp(scaled, SCALE) / 10;
}

const NUMBER_TEXT = /^-?\d+(?:[.,]\d+)?$/;

/**
 * A typed number with a Polish decimal comma or a dot ("1,5", "1.5", " 12 ") as a number. `null` for
 * empty or whitespace-only text and for anything that is not a plain decimal number ("abc", "1,2,3", "1e3").
 */
export function parseNutritionText(text: string): number | null {
  const trimmed = text.trim();
  if (!NUMBER_TEXT.test(trimmed)) {
    return null;
  }
  return Number(trimmed.replace(",", "."));
}

/**
 * A number field: accepts numbers (JSON) and form strings ("1.5", dot decimal; a comma is not a
 * number here, the client turns it into a dot first); an empty string counts as a missing value.
 * `constrain` adds the field's range (and integer) rules to the number schema.
 */
function nutritionNumber(
  messages: { required: string; notNumber: string },
  constrain: (schema: z.ZodNumber) => z.ZodNumber,
) {
  return z.preprocess(
    (value) => {
      if (typeof value !== "string") {
        return value;
      }
      const trimmed = value.trim();
      return trimmed === "" ? undefined : Number(trimmed);
    },
    constrain(z.number({ error: (issue) => (issue.input === undefined ? messages.required : messages.notNumber) })),
  );
}

function macroField(
  field: Exclude<NutritionField, "kcal">,
  messages: { required: string; notNumber: string },
  subject: string,
) {
  const range = `${subject} od 0 do ${String(MACRO_PER_100G_MAX)} g na 100 g.`;
  // The range is checked on the value as sent; then it is rounded to one decimal (half up), like the form
  // does. The macro sum below and the database's exact sum (`ingredients_nutrition_ranges`) therefore both see
  // the one-decimal number that is stored, so the schema and the constraint cannot disagree.
  return nutritionNumber(messages, (schema) => schema.min(0, range).max(MACRO_PER_100G_MAX, range)).transform((value) =>
    roundNutritionValue(field, value),
  );
}

const kcalRange = `Kalorie muszą wynosić od 0 do ${String(KCAL_PER_100G_MAX)} kcal na 100 g.`;

/**
 * The nutrition values of an ingredient per 100 g, with error messages in Polish: kcal a whole number
 * 0..900, protein / fat / carbs 0..100 each (the parsed value is rounded to one decimal, half up), the three
 * macros together at most 101 (checked on the rounded values).
 */
export const ingredientNutritionSchema = z
  .object(
    {
      kcal: nutritionNumber({ required: "Podaj kalorie.", notNumber: "Kalorie muszą być liczbą." }, (schema) =>
        schema.int("Kalorie muszą być liczbą całkowitą.").min(0, kcalRange).max(KCAL_PER_100G_MAX, kcalRange),
      ),
      protein: macroField(
        "protein",
        { required: "Podaj białko.", notNumber: "Białko musi być liczbą." },
        "Białko musi wynosić",
      ),
      fat: macroField(
        "fat",
        { required: "Podaj tłuszcz.", notNumber: "Tłuszcz musi być liczbą." },
        "Tłuszcz musi wynosić",
      ),
      carbs: macroField(
        "carbs",
        { required: "Podaj węglowodany.", notNumber: "Węglowodany muszą być liczbą." },
        "Węglowodany muszą wynosić",
      ),
    },
    { error: "Nieprawidłowe wartości odżywcze." },
  )
  .refine(
    (values) =>
      toScaled(values.protein) + toScaled(values.fat) + toScaled(values.carbs) <= MACRO_SUM_PER_100G_MAX * SCALE,
    {
      message: `Białko, tłuszcz i węglowodany razem nie mogą przekraczać ${String(MACRO_SUM_PER_100G_MAX)} g na 100 g.`,
      // A field that is already invalid says what is wrong; the sum would only repeat it.
      when: (payload) => payload.issues.length === 0,
    },
  );

export type IngredientNutritionInput = z.infer<typeof ingredientNutritionSchema>;

/** Whether two sets of values are the same (compared as numbers). */
export function sameNutrition(a: NutritionValues, b: NutritionValues): boolean {
  return NUTRITION_FIELDS.every((field) => a[field] === b[field]);
}
