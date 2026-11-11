import { z } from "zod";
import type { DailyTarget } from "@/types";

/** The time zone that defines the member's calendar day ("today", day boundaries). */
export const APP_TIME_ZONE = "Europe/Warsaw";

export const KCAL_TARGET_MIN = 800;
export const KCAL_TARGET_MAX = 6000;
export const MEALS_PER_DAY_MIN = 1;
export const MEALS_PER_DAY_MAX = 8;

const appDateFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: APP_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/**
 * Today's date (`YYYY-MM-DD`) in `APP_TIME_ZONE`. Neither `new Date().toISOString()` nor Postgres
 * `current_date` will do: both count in UTC, so a change made just after midnight in Poland would
 * land on the previous day.
 */
export function todayInAppTimeZone(now: Date = new Date()): string {
  const parts = appDateFormat.formatToParts(now);
  const part = (type: "year" | "month" | "day") => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/**
 * An integer form field in `[min, max]`. Accepts numbers and form strings ("2000"); an empty
 * string counts as a missing value.
 */
function integerField(
  min: number,
  max: number,
  messages: { required: string; notNumber: string; notInteger: string; range: string },
) {
  return z.preprocess(
    (value) => {
      if (typeof value !== "string") {
        return value;
      }
      const trimmed = value.trim();
      return trimmed === "" ? undefined : Number(trimmed);
    },
    z
      .number({ error: (issue) => (issue.input === undefined ? messages.required : messages.notNumber) })
      .int(messages.notInteger)
      .min(min, messages.range)
      .max(max, messages.range),
  );
}

/** The daily target form: kcal target and meals per day, with error messages in Polish. */
export const dailyTargetInputSchema = z.object({
  kcalTarget: integerField(KCAL_TARGET_MIN, KCAL_TARGET_MAX, {
    required: "Podaj dzienny cel kalorii.",
    notNumber: "Dzienny cel kalorii musi być liczbą.",
    notInteger: "Dzienny cel kalorii musi być liczbą całkowitą.",
    range: `Dzienny cel kalorii musi wynosić od ${String(KCAL_TARGET_MIN)} do ${String(KCAL_TARGET_MAX)} kcal.`,
  }),
  mealsPerDay: integerField(MEALS_PER_DAY_MIN, MEALS_PER_DAY_MAX, {
    required: "Podaj liczbę posiłków.",
    notNumber: "Liczba posiłków musi być liczbą.",
    notInteger: "Liczba posiłków musi być liczbą całkowitą.",
    range: `Liczba posiłków musi wynosić od ${String(MEALS_PER_DAY_MIN)} do ${String(MEALS_PER_DAY_MAX)}.`,
  }),
});

export type DailyTargetInput = z.infer<typeof dailyTargetInputSchema>;

/**
 * The Polish noun for `count` meals: 1 posiłek, 2–4 posiłki (also 22–24, …, but not 12–14),
 * otherwise posiłków.
 */
export function mealsNoun(count: number): string {
  if (count === 1) {
    return "posiłek";
  }
  const lastDigit = count % 10;
  const lastTwoDigits = count % 100;
  if (lastDigit >= 2 && lastDigit <= 4 && (lastTwoDigits < 12 || lastTwoDigits > 14)) {
    return "posiłki";
  }
  return "posiłków";
}

/**
 * The target in effect on `date` (`YYYY-MM-DD`): the one with the latest `effectiveFrom <= date`.
 * `null` when no target applies yet. Input order does not matter.
 */
export function pickTargetForDate(targets: DailyTarget[], date: string): DailyTarget | null {
  let picked: DailyTarget | null = null;
  for (const target of targets) {
    // `YYYY-MM-DD` strings compare correctly as text.
    if (target.effectiveFrom <= date && (picked === null || target.effectiveFrom > picked.effectiveFrom)) {
      picked = target;
    }
  }
  return picked;
}
