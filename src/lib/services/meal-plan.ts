import { z } from "zod";
import { summarizeRecipe } from "@/lib/services/recipes";
import type {
  DailyTarget,
  DashboardToday,
  DayPlan,
  IngredientCatalog,
  KcalProgress,
  NutritionValues,
  PlanEntry,
  PlanMeal,
} from "@/types";

// Limits mirror the check constraints in supabase/migrations/20261115130000_meal_plan.sql.
export const SERVINGS_MIN = 0.5;
export const SERVINGS_MAX = 20;
export const SERVINGS_STEP = 0.5;

const PLAN_YEAR_MIN = 2000;
const PLAN_YEAR_MAX = 2099;

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/*
 * Plan dates are `YYYY-MM-DD` calendar days without a time zone. All date arithmetic and formatting
 * runs in UTC on `Date.UTC(...)`: the server's or browser's local zone would shift a day across the
 * DST changes (29.03, 25.10). "Today" always comes from `todayInAppTimeZone()`.
 */

function parseDate(value: string): { year: number; month: number; day: number } | null {
  const match = DATE_PATTERN.exec(value);
  if (match === null) {
    return null;
  }
  return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
}

function toUtcDate(date: string): Date {
  const parts = parseDate(date);
  if (parts === null) {
    throw new Error(`Invalid plan date: ${date}`);
  }
  return new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
}

function formatUtcDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** `YYYY-MM-DD` naming an existing calendar day in the years 2000–2099. */
export function isPlanDate(value: string): boolean {
  const parts = parseDate(value);
  if (parts === null || parts.year < PLAN_YEAR_MIN || parts.year > PLAN_YEAR_MAX) {
    return false;
  }
  // Date.UTC rolls 2026-02-30 over to 2026-03-02; only a real day survives the round trip.
  return formatUtcDate(new Date(Date.UTC(parts.year, parts.month - 1, parts.day))) === value;
}

/** The day `days` days after `date` (before it for a negative `days`), both `YYYY-MM-DD`. */
export function shiftDate(date: string, days: number): string {
  const shifted = toUtcDate(date);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return formatUtcDate(shifted);
}

const SERVINGS_REQUIRED = "Podaj liczbę porcji.";
const SERVINGS_RANGE = "Liczba porcji musi wynosić od 0,5 do 20, co 0,5.";

/**
 * Adding a meal to the plan (from the form or an approved chat command), with error messages in
 * Polish. `servings` accepts a number or a form string with a decimal comma ("1,5"); an empty
 * string counts as a missing value.
 */
export const mealPlanInputSchema = z.object({
  date: z.string({ error: "Nieprawidłowa data." }).refine(isPlanDate, "Nieprawidłowa data."),
  recipeId: z.uuid({ error: "Wybierz przepis." }),
  servings: z.preprocess(
    (value) => {
      if (typeof value !== "string") {
        return value;
      }
      const normalized = value.trim().replace(",", ".");
      return normalized === "" ? undefined : Number(normalized);
    },
    z
      .number({ error: (issue) => (issue.input === undefined ? SERVINGS_REQUIRED : SERVINGS_RANGE) })
      .min(SERVINGS_MIN, SERVINGS_RANGE)
      .max(SERVINGS_MAX, SERVINGS_RANGE)
      .refine((servings) => Number.isInteger(servings / SERVINGS_STEP), SERVINGS_RANGE),
  ),
});

export type MealPlanInput = z.infer<typeof mealPlanInputSchema>;

/** Every value multiplied by `factor`. Not rounded. */
export function scaleNutrition(values: NutritionValues, factor: number): NutritionValues {
  return {
    kcal: values.kcal * factor,
    protein: values.protein * factor,
    fat: values.fat * factor,
    carbs: values.carbs * factor,
  };
}

/**
 * A planned meal's nutrition for its servings: the recipe's per-serving values times the meal's
 * servings. A deleted recipe has no nutrition and makes the meal `recipe_deleted`.
 */
export function summarizePlanMeal(entry: PlanEntry, catalog: IngredientCatalog): PlanMeal {
  const meal = { id: entry.id, recipeId: entry.recipeId, name: entry.name, servings: entry.servings };
  if (entry.recipe === null) {
    return { ...meal, nutrition: null, status: "recipe_deleted", missing: [] };
  }
  const summary = summarizeRecipe(entry.recipe.lines, entry.recipe.servings, catalog);
  return {
    ...meal,
    nutrition: scaleNutrition(summary.perServing, entry.servings),
    status: summary.complete ? "ok" : "incomplete",
    missing: summary.missing,
  };
}

/** The day's kcal against the target, compared on the rounded total the member sees. */
export function kcalProgress(totalKcal: number, targetKcal: number): KcalProgress {
  const total = Math.round(totalKcal);
  return {
    targetKcal,
    totalKcal: total,
    remainingKcal: Math.max(0, targetKcal - total),
    overKcal: Math.max(0, total - targetKcal),
    percent: targetKcal > 0 ? Math.min(100, Math.round((total / targetKcal) * 100)) : 100,
  };
}

/**
 * The day's totals over its meals (meals without nutrition are left out), complete only when every
 * meal counted fully (an empty day is complete), and kcal against the day's target when there is one.
 */
export function summarizeDay(date: string, meals: PlanMeal[], target: DailyTarget | null): DayPlan {
  const totals: NutritionValues = { kcal: 0, protein: 0, fat: 0, carbs: 0 };
  for (const meal of meals) {
    if (meal.nutrition === null) {
      continue;
    }
    totals.kcal += meal.nutrition.kcal;
    totals.protein += meal.nutrition.protein;
    totals.fat += meal.nutrition.fat;
    totals.carbs += meal.nutrition.carbs;
  }
  return {
    date,
    meals,
    totals,
    complete: meals.every((meal) => meal.status === "ok"),
    target,
    kcal: target ? kcalProgress(totals.kcal, target.kcalTarget) : null,
  };
}

const servingsFormat = new Intl.NumberFormat("pl-PL", { maximumFractionDigits: 1, useGrouping: false });

/**
 * Servings with the Polish noun: 1 porcja, 2–4 porcje (also 22–24, …, but not 12–14), otherwise
 * porcji; fractions always take "porcji" ("1,5 porcji").
 */
export function servingsLabel(servings: number): string {
  const number = servingsFormat.format(servings);
  if (!Number.isInteger(servings)) {
    return `${number} porcji`;
  }
  if (servings === 1) {
    return `${number} porcja`;
  }
  const lastDigit = servings % 10;
  const lastTwoDigits = servings % 100;
  if (lastDigit >= 2 && lastDigit <= 4 && (lastTwoDigits < 12 || lastTwoDigits > 14)) {
    return `${number} porcje`;
  }
  return `${number} porcji`;
}

const planDateFormat = new Intl.DateTimeFormat("pl-PL", {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

/** The plan date in Polish, e.g. "poniedziałek, 16 listopada 2026". */
export function formatPlanDate(date: string): string {
  return planDateFormat.format(toUtcDate(date));
}

/** "Dziś", "Wczoraj" or "Jutro" for `date` relative to `today` (both `YYYY-MM-DD`); `null` otherwise. */
export function relativeDayLabel(date: string, today: string): string | null {
  if (date === today) {
    return "Dziś";
  }
  if (date === shiftDate(today, -1)) {
    return "Wczoraj";
  }
  if (date === shiftDate(today, 1)) {
    return "Jutro";
  }
  return null;
}

const PLAN_ERROR_MESSAGES = {
  invalid: "Nieprawidłowe dane posiłku. Spróbuj ponownie.",
  invalid_servings: SERVINGS_RANGE,
  recipe_not_found: "Nie znaleziono przepisu.",
  save_failed: "Nie udało się dodać posiłku. Spróbuj ponownie.",
  not_found: "Ten posiłek został już usunięty.",
  remove_failed: "Nie udało się usunąć posiłku. Spróbuj ponownie.",
} as const;

/** An error code the plan API puts in `?error=`; the page turns it into text with `planErrorMessage`. */
export type PlanErrorKey = keyof typeof PLAN_ERROR_MESSAGES;

/** The Polish message for a known `?error=` key; `null` for anything else. */
export function planErrorMessage(key: string | null | undefined): string | null {
  if (key === null || key === undefined || !Object.hasOwn(PLAN_ERROR_MESSAGES, key)) {
    return null;
  }
  return PLAN_ERROR_MESSAGES[key as PlanErrorKey];
}

/** The dashboard's "Dziś" card for a loaded day: rounded kcal, meal count and the day's target. */
export function toDashboardToday(day: DayPlan): DashboardToday {
  return {
    kind: "loaded",
    totalKcal: Math.round(day.totals.kcal),
    targetKcal: day.target?.kcalTarget ?? null,
    mealsCount: day.meals.length,
    mealsTarget: day.target?.mealsPerDay ?? null,
    complete: day.complete,
  };
}
