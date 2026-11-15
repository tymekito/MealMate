import { z } from "zod";
import { Constants } from "@/db/database.types";
import { computeNutrition } from "@/lib/services/nutrition";
import type {
  IngredientCatalog,
  MeasureUnit,
  MissingLine,
  NutritionValues,
  QuantityLine,
  RecipeNutritionSummary,
} from "@/types";

// Limits mirror the check constraints in supabase/migrations/20261115120000_recipe_library.sql.
export const RECIPE_NAME_MAX = 120;
export const SERVINGS_MIN = 1;
export const SERVINGS_MAX = 50;
export const STEPS_MAX = 5000;
export const QUANTITY_MAX = 100000;
export const INGREDIENT_NAME_MAX = 80;
export const INGREDIENT_LINES_MIN = 1;
export const INGREDIENT_LINES_MAX = 50;
export const PHOTO_MAX_BYTES = 5 * 1024 * 1024;

/** Accepted photo MIME types and the file extension each one is stored under. */
export const PHOTO_EXTENSIONS: Readonly<Partial<Record<string, string>>> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

/** Private Storage bucket holding recipe photos. */
export const RECIPE_PHOTOS_BUCKET = "recipe-photos";

/**
 * A number form field: accepts numbers and form strings ("2", "1.5"); an empty string counts as
 * a missing value.
 */
function numberField<T extends z.ZodType>(schema: T) {
  return z.preprocess((value) => {
    if (typeof value !== "string") {
      return value;
    }
    const trimmed = value.trim();
    return trimmed === "" ? undefined : Number(trimmed);
  }, schema);
}

function numberError(messages: { required: string; notNumber: string }) {
  return {
    error: (issue: { input?: unknown }) => (issue.input === undefined ? messages.required : messages.notNumber),
  };
}

const servingsRange = `Liczba porcji musi wynosić od ${String(SERVINGS_MIN)} do ${String(SERVINGS_MAX)}.`;

const recipeLineSchema = z
  .object({
    ingredientId: z.uuid({ error: "Nieprawidłowy identyfikator składnika." }).optional(),
    newName: z
      .string({ error: "Nazwa składnika musi być tekstem." })
      .trim()
      .min(1, "Podaj nazwę składnika.")
      .max(INGREDIENT_NAME_MAX, `Nazwa składnika może mieć najwyżej ${String(INGREDIENT_NAME_MAX)} znaków.`)
      .optional(),
    quantity: numberField(
      z
        .number(numberError({ required: "Podaj ilość.", notNumber: "Ilość musi być liczbą." }))
        .gt(0, "Ilość musi być większa od zera.")
        .max(QUANTITY_MAX, `Ilość może wynosić najwyżej ${String(QUANTITY_MAX)}.`),
    ),
    unit: z.enum(Constants.public.Enums.measure_unit, { error: "Wybierz jednostkę z listy." }),
  })
  .refine((line) => line.ingredientId === undefined || line.newName === undefined, {
    message: "Wybierz składnik z listy albo podaj nowy, nie oba naraz.",
  })
  .refine((line) => line.ingredientId !== undefined || line.newName !== undefined, {
    message: "Wybierz składnik z listy albo podaj nazwę nowego składnika.",
  });

/**
 * A recipe as entered in the form (or proposed by the assistant), with error messages in Polish.
 * Each ingredient line names either a catalog ingredient (`ingredientId`) or a new one by name
 * (`newName`), never both.
 */
export const recipeInputSchema = z.object({
  name: z
    .string({ error: "Podaj nazwę przepisu." })
    .trim()
    .min(1, "Podaj nazwę przepisu.")
    .max(RECIPE_NAME_MAX, `Nazwa przepisu może mieć najwyżej ${String(RECIPE_NAME_MAX)} znaków.`),
  servings: numberField(
    z
      .number(numberError({ required: "Podaj liczbę porcji.", notNumber: "Liczba porcji musi być liczbą." }))
      .int("Liczba porcji musi być liczbą całkowitą.")
      .min(SERVINGS_MIN, servingsRange)
      .max(SERVINGS_MAX, servingsRange),
  ),
  steps: z
    .string({ error: "Kroki przygotowania muszą być tekstem." })
    .trim()
    .max(STEPS_MAX, `Kroki przygotowania mogą mieć najwyżej ${String(STEPS_MAX)} znaków.`)
    .default(""),
  ingredients: z
    .array(recipeLineSchema, { error: "Dodaj co najmniej jeden składnik." })
    .min(INGREDIENT_LINES_MIN, "Dodaj co najmniej jeden składnik.")
    .max(INGREDIENT_LINES_MAX, `Przepis może mieć najwyżej ${String(INGREDIENT_LINES_MAX)} składników.`),
});

export type RecipeInput = z.infer<typeof recipeInputSchema>;

export type PhotoCheck = { ok: true; ext: string } | { ok: false; message: string };

/** Checks a photo's type and size against the `recipe-photos` bucket limits. */
export function validatePhoto(file: { type: string; size: number }): PhotoCheck {
  const ext = PHOTO_EXTENSIONS[file.type];
  if (ext === undefined) {
    return { ok: false, message: "Zdjęcie musi być w formacie JPEG, PNG albo WebP." };
  }
  if (file.size > PHOTO_MAX_BYTES) {
    return { ok: false, message: "Zdjęcie może mieć najwyżej 5 MB." };
  }
  return { ok: true, ext };
}

/** The recipe's macros (via `computeNutrition`) plus the values for one serving. Not rounded. */
export function summarizeRecipe(
  lines: QuantityLine[],
  servings: number,
  catalog: IngredientCatalog,
): RecipeNutritionSummary {
  const { totals, complete, missing } = computeNutrition(lines, catalog);
  const perServing: NutritionValues = {
    kcal: totals.kcal / servings,
    protein: totals.protein / servings,
    fat: totals.fat / servings,
    carbs: totals.carbs / servings,
  };
  return { totals, perServing, complete, missing };
}

/** Why a line was left out of the macros, as a Polish label for the recipe page. */
export function missingReasonLabel(reason: MissingLine["reason"]): string {
  switch (reason) {
    case "invalid_quantity":
      return "nieprawidłowa ilość";
    case "unknown_ingredient":
      return "składnika nie ma w katalogu";
    case "missing_conversion":
      return "brak przelicznika dla tej jednostki";
    case "missing_nutrition":
      return "brak wartości odżywczych";
    default: {
      // Adding a reason to the union breaks the build here until it gets a label.
      const unhandled: never = reason;
      return unhandled;
    }
  }
}

const UNIT_LABELS: Record<MeasureUnit, string> = {
  g: "g",
  kg: "kg",
  ml: "ml",
  l: "l",
  piece: "szt.",
  tbsp: "łyżka",
  tsp: "łyżeczka",
  cup: "szklanka",
};

/** The Polish short label of a unit ("szt.", "łyżka", …). */
export function unitLabel(unit: MeasureUnit): string {
  return UNIT_LABELS[unit];
}

const kcalFormat = new Intl.NumberFormat("pl-PL", { maximumFractionDigits: 0, useGrouping: false });
const gramsFormat = new Intl.NumberFormat("pl-PL", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
  useGrouping: false,
});

/** Macros for display: kcal as a whole number, protein / fat / carbs with one decimal (Polish comma). */
export function formatMacros(values: NutritionValues): Record<keyof NutritionValues, string> {
  return {
    kcal: kcalFormat.format(values.kcal),
    protein: gramsFormat.format(values.protein),
    fat: gramsFormat.format(values.fat),
    carbs: gramsFormat.format(values.carbs),
  };
}

/** Recipe steps as a list: one step per non-empty line, trimmed. */
export function stepsToList(steps: string): string[] {
  return steps
    .split(/\r?\n/)
    .map((step) => step.trim())
    .filter((step) => step !== "");
}

/** Escapes `\`, `%` and `_` so a search phrase matches literally inside a LIKE / ILIKE pattern. */
export function escapeLikePattern(q: string): string {
  return q.replace(/[\\%_]/g, "\\$&");
}

/** Object path of a recipe photo in the bucket: `<userId>/<recipeId>/<fileId>.<ext>`. */
export function photoPathFor(userId: string, recipeId: string, fileId: string, ext: string): string {
  return `${userId}/${recipeId}/${fileId}.${ext}`;
}

/** One element of the `p_lines` argument of `save_recipe`. */
export type RecipeRpcLine =
  | { ingredient_id: string; quantity: number; unit: MeasureUnit }
  | { new_name: string; quantity: number; unit: MeasureUnit };

/** Maps validated recipe lines to the `p_lines` JSON array of `save_recipe`, in recipe order. */
export function toRpcLines(input: Pick<RecipeInput, "ingredients">): RecipeRpcLine[] {
  return input.ingredients.map((line) => {
    if (line.ingredientId !== undefined) {
      return { ingredient_id: line.ingredientId, quantity: line.quantity, unit: line.unit };
    }
    if (line.newName !== undefined) {
      return { new_name: line.newName, quantity: line.quantity, unit: line.unit };
    }
    // Unreachable for input parsed by recipeInputSchema.
    throw new Error("Recipe line has neither ingredientId nor newName");
  });
}
