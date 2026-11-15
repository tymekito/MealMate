import { z } from "zod";
import { mealsNoun } from "@/lib/services/daily-targets";
import { isPlanDate, relativeDayLabel, shiftDate } from "@/lib/services/meal-plan";
import { toGrams } from "@/lib/services/unit-conversion";
import type {
  GramsFailure,
  IngredientCatalog,
  MeasureUnit,
  PlanEntry,
  ShoppingAmount,
  ShoppingDayOption,
  ShoppingItemDraft,
  ShoppingItemView,
  ShoppingListDraft,
  ShoppingUnit,
} from "@/types";

/** How many days, from today on, the new list form offers. */
export const LIST_WINDOW_DAYS = 14;

/** Most days one list may cover; mirrors the check on `shopping_lists.plan_dates`. */
export const MAX_LIST_DAYS = 14;

/** The order of a row's quantities: household measures first, mass last. */
export const SHOPPING_UNIT_ORDER = [
  "piece",
  "cup",
  "tbsp",
  "tsp",
  "ml",
  "g",
] as const satisfies readonly ShoppingUnit[];

const GRAMS_FAILURES = [
  "invalid_quantity",
  "unknown_ingredient",
  "missing_conversion",
] as const satisfies readonly GramsFailure[];

const UNKNOWN_INGREDIENT_NAME = "Nieznany składnik";

const GRAMS_PER_KG = 1000;
const ML_PER_L = 1000;

/** `kg` and `l` as `g` and `ml`, so the same amount in either unit sums into one quantity. */
function normalizeUnit(quantity: number, unit: MeasureUnit): { quantity: number; unit: ShoppingUnit } {
  if (unit === "kg") {
    return { quantity: quantity * GRAMS_PER_KG, unit: "g" };
  }
  if (unit === "l") {
    return { quantity: quantity * ML_PER_L, unit: "ml" };
  }
  return { quantity, unit };
}

/**
 * The shopping list for the given days from their plan entries. Pure.
 *
 * Every ingredient appears once: its lines from all recipes, meals and days are summed per unit
 * (after `kg` → `g` and `l` → `ml`), each scaled by the meal's servings over the recipe's. Each
 * unit's sum is converted to grams with one `toGrams` call (it is linear in the quantity), so a unit
 * either converts as a whole or is reported with its reason. Nothing is dropped: a meal whose recipe
 * was deleted becomes a gap, and an ingredient missing from the catalog stays on the list as
 * "Nieznany składnik". Items are sorted by name in Polish, dates ascending.
 */
export function buildShoppingList(
  dates: string[],
  entries: PlanEntry[],
  catalog: IngredientCatalog,
): ShoppingListDraft {
  const gaps: ShoppingListDraft["gaps"] = [];
  const sums = new Map<string, Map<ShoppingUnit, number>>();

  for (const entry of entries) {
    if (entry.recipe === null) {
      gaps.push({ date: entry.date, name: entry.name });
      continue;
    }
    const factor = entry.servings / entry.recipe.servings;
    for (const line of entry.recipe.lines) {
      const { quantity, unit } = normalizeUnit(line.quantity * factor, line.unit);
      let units = sums.get(line.ingredientId);
      if (units === undefined) {
        units = new Map();
        sums.set(line.ingredientId, units);
      }
      units.set(unit, (units.get(unit) ?? 0) + quantity);
    }
  }

  const items: ShoppingItemDraft[] = [];
  for (const [ingredientId, units] of sums) {
    const ingredient = catalog.ingredients.get(ingredientId);
    const amounts: ShoppingAmount[] = [];
    for (const unit of SHOPPING_UNIT_ORDER) {
      const quantity = units.get(unit);
      if (quantity === undefined) {
        continue;
      }
      const result = toGrams({ ingredientId, quantity, unit }, catalog);
      amounts.push(
        result.ok
          ? { unit, quantity, grams: result.grams, reason: null }
          : { unit, quantity, grams: null, reason: result.reason },
      );
    }
    items.push({
      // An id the catalog does not know is not saved: it could not reference an ingredient.
      ingredientId: ingredient ? ingredientId : null,
      name: ingredient?.name ?? UNKNOWN_INGREDIENT_NAME,
      amounts,
    });
  }

  items.sort(
    (a, b) => a.name.localeCompare(b.name, "pl") || (a.ingredientId ?? "").localeCompare(b.ingredientId ?? ""),
  );

  return { dates: [...new Set(dates)].sort(), items, gaps };
}

const quantityFormat = new Intl.NumberFormat("pl-PL", { maximumFractionDigits: 2, useGrouping: false });

/** `n` rounded to 2 decimal places, the value the member sees. */
function roundQuantity(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * A quantity as the member sees it: at most 2 decimal places, decimal comma, no trailing zeros and
 * no grouping ("1,25", "1,5", "2", "1300"). A positive amount that rounds to 0 reads "< 0,01".
 */
export function formatQuantity(n: number): string {
  if (n > 0 && roundQuantity(n) === 0) {
    return "< 0,01";
  }
  return quantityFormat.format(n);
}

/** An abbreviation that never changes, or a noun's forms for 1, 2–4 (and fractions), and the rest. */
const UNIT_LABELS: Record<ShoppingUnit, string | { one: string; few: string; many: string }> = {
  g: "g",
  ml: "ml",
  piece: "szt.",
  tbsp: { one: "łyżka", few: "łyżki", many: "łyżek" },
  tsp: { one: "łyżeczka", few: "łyżeczki", many: "łyżeczek" },
  cup: { one: "szklanka", few: "szklanki", many: "szklanek" },
};

/**
 * The unit after a quantity: `g`, `ml` and `szt.` as they are; spoons and cups declined for the
 * quantity as displayed: 1 łyżka, 2–4 łyżki (also 22–24, but not 12–14), other whole numbers łyżek,
 * fractions łyżki ("1,5 łyżki").
 */
export function unitAmountLabel(quantity: number, unit: ShoppingUnit): string {
  const nouns = UNIT_LABELS[unit];
  if (typeof nouns === "string") {
    return nouns;
  }
  const shown = roundQuantity(quantity);
  // "< 0,01" is a fraction too.
  if (!Number.isInteger(shown) || (shown === 0 && quantity > 0)) {
    return nouns.few;
  }
  if (shown === 1) {
    return nouns.one;
  }
  const lastDigit = shown % 10;
  const lastTwoDigits = shown % 100;
  if (lastDigit >= 2 && lastDigit <= 4 && (lastTwoDigits < 12 || lastTwoDigits > 14)) {
    return nouns.few;
  }
  return nouns.many;
}

function formatAmount(amount: Pick<ShoppingAmount, "quantity" | "unit">): string {
  return `${formatQuantity(amount.quantity)} ${unitAmountLabel(amount.quantity, amount.unit)}`;
}

/**
 * A list row's texts. `measure` joins the quantities ("2 szt. + 50 g"). `weight` is the converted
 * total ("ok. 170 g"), followed by each quantity that has no grams ("ok. 100 g + 1 szt. bez
 * przelicznika"); it is `null` when every quantity is already in grams or none could be converted.
 * `hasGap` marks a row with any quantity that has no grams.
 */
export function formatShoppingItem(item: ShoppingItemDraft): ShoppingItemView {
  const measure = item.amounts.map(formatAmount).join(" + ");
  const missing = item.amounts.filter((amount) => amount.grams === null);
  const converted = item.amounts.filter((amount) => amount.grams !== null);
  const allInGrams = item.amounts.every((amount) => amount.unit === "g");

  let weight: string | null = null;
  if (!allInGrams && converted.length > 0) {
    const grams = Math.round(converted.reduce((sum, amount) => sum + (amount.grams ?? 0), 0));
    weight = [`ok. ${String(grams)} g`, ...missing.map((amount) => `${formatAmount(amount)} bez przelicznika`)].join(
      " + ",
    );
  }

  return { name: item.name, measure, weight, hasGap: missing.length > 0 };
}

const INVALID_DATE = "Nieprawidłowa data.";
const NO_DAYS = "Zaznacz co najmniej jeden dzień.";
const TOO_MANY_DAYS = `Można zaznaczyć najwyżej ${String(MAX_LIST_DAYS)} dni.`;

/**
 * The days to build a list from (the form's `getAll("dates")` or a chat command), with error
 * messages in Polish: every value a plan date, 1–14 days after removing duplicates. Parses to the
 * unique days sorted ascending.
 */
export const shoppingInputSchema = z.object({
  dates: z
    .array(z.string({ error: INVALID_DATE }).refine(isPlanDate, INVALID_DATE), {
      error: (issue) => (issue.input === undefined ? NO_DAYS : INVALID_DATE),
    })
    .transform((dates) => [...new Set(dates)].sort())
    .pipe(z.array(z.string()).min(1, NO_DAYS).max(MAX_LIST_DAYS, TOO_MANY_DAYS)),
});

export type ShoppingInput = z.infer<typeof shoppingInputSchema>;

/** The `amounts` of a saved list item, as read from `jsonb`. */
export const storedAmountsSchema = z
  .array(
    z.object({
      unit: z.enum(SHOPPING_UNIT_ORDER),
      quantity: z.number(),
      grams: z.number().nullable(),
      reason: z.enum(GRAMS_FAILURES).nullable(),
    }),
  )
  .min(1);

/** The `gaps` of a saved list, as read from `jsonb`. */
export const storedGapsSchema = z.array(z.object({ date: z.string(), name: z.string() }));

const weekdayFormat = new Intl.DateTimeFormat("pl-PL", { weekday: "short", timeZone: "UTC" });

/** A list day in short form, e.g. "pon. 16.11". */
export function formatShortDate(date: string): string {
  const [year, month, day] = date.split("-");
  const weekday = weekdayFormat.format(new Date(Date.UTC(Number(year), Number(month) - 1, Number(day))));
  return `${weekday} ${day}.${month}`;
}

/** The new list form's days: `LIST_WINDOW_DAYS` days from `today`, with planned meals per day (0 when absent). */
export function dayOptions(today: string, counts: Map<string, number>): ShoppingDayOption[] {
  return Array.from({ length: LIST_WINDOW_DAYS }, (_, offset) => {
    const date = shiftDate(today, offset);
    return {
      date,
      label: formatShortDate(date),
      relative: relativeDayLabel(date, today),
      meals: counts.get(date) ?? 0,
    };
  });
}

/** "brak posiłków", "1 posiłek", "2 posiłki", "5 posiłków". */
export function mealsCountLabel(n: number): string {
  return n === 0 ? "brak posiłków" : `${String(n)} ${mealsNoun(n)}`;
}

/** How many items are ticked off, out of all. */
export function checkedProgress(items: readonly { checked: boolean }[]): { checked: number; total: number } {
  return { checked: items.filter((item) => item.checked).length, total: items.length };
}

const GAP_REASON_LABELS: Record<GramsFailure, string> = {
  missing_conversion: "bez przelicznika",
  unknown_ingredient: "nieznany składnik",
  invalid_quantity: "nieprawidłowa ilość",
};

/** Why a quantity has no grams, in Polish. */
export function gapReasonLabel(reason: GramsFailure): string {
  return GAP_REASON_LABELS[reason];
}

const SHOPPING_ERROR_MESSAGES = {
  invalid: "Nieprawidłowe dane formularza. Spróbuj ponownie.",
  no_days: NO_DAYS,
  too_many_days: TOO_MANY_DAYS,
  no_meals: "W zaznaczonych dniach nie ma posiłków.",
  save_failed: "Nie udało się utworzyć listy zakupów. Spróbuj ponownie.",
} as const;

/** An error code the shopping list API puts in `?error=`; the page turns it into text with `shoppingErrorMessage`. */
export type ShoppingErrorKey = keyof typeof SHOPPING_ERROR_MESSAGES;

/** The Polish message for a known `?error=` key; `null` for anything else. */
export function shoppingErrorMessage(key: string | null | undefined): string | null {
  if (key === null || key === undefined || !Object.hasOwn(SHOPPING_ERROR_MESSAGES, key)) {
    return null;
  }
  return SHOPPING_ERROR_MESSAGES[key as ShoppingErrorKey];
}
