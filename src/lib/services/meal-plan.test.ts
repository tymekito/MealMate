import { describe, expect, it } from "vitest";
import {
  formatPlanDate,
  isPlanDate,
  kcalProgress,
  mealPlanInputSchema,
  planErrorMessage,
  relativeDayLabel,
  scaleNutrition,
  servingsLabel,
  shiftDate,
  summarizeDay,
  summarizePlanMeal,
  toDashboardToday,
} from "@/lib/services/meal-plan";
import type { CatalogIngredient, DailyTarget, IngredientCatalog, PlanEntry, PlanMeal, QuantityLine } from "@/types";

const RECIPE_ID = "3f2b6c1e-8d4a-4f5b-9c2e-1a2b3c4d5e6f";

/** Default zod messages are English; none of them may reach the member. */
const ENGLISH_DEFAULT = /^(Invalid|Too (small|big)|Expected|Required|Unrecognized)/;

describe("isPlanDate", () => {
  it("accepts existing days, including 29 February in a leap year", () => {
    expect(isPlanDate("2026-11-16")).toBe(true);
    expect(isPlanDate("2028-02-29")).toBe(true);
    expect(isPlanDate("2000-01-01")).toBe(true);
    expect(isPlanDate("2099-12-31")).toBe(true);
  });

  it("rejects days that do not exist", () => {
    expect(isPlanDate("2026-02-30")).toBe(false);
    expect(isPlanDate("2026-02-29")).toBe(false);
    expect(isPlanDate("2026-13-01")).toBe(false);
  });

  it("rejects other formats, empty strings and text", () => {
    expect(isPlanDate("2026-2-3")).toBe(false);
    expect(isPlanDate("")).toBe(false);
    expect(isPlanDate("dziś")).toBe(false);
    expect(isPlanDate("2026-11-16T00:00:00Z")).toBe(false);
  });

  it("rejects years outside 2000–2099", () => {
    expect(isPlanDate("1999-12-31")).toBe(false);
    expect(isPlanDate("2100-01-01")).toBe(false);
  });
});

describe("shiftDate", () => {
  it("crosses the end of a month and of a year", () => {
    expect(shiftDate("2026-11-30", 1)).toBe("2026-12-01");
    expect(shiftDate("2026-12-01", -1)).toBe("2026-11-30");
    expect(shiftDate("2026-12-31", 1)).toBe("2027-01-01");
    expect(shiftDate("2027-01-01", -1)).toBe("2026-12-31");
  });

  it("goes through 29 February in a leap year only", () => {
    expect(shiftDate("2028-02-28", 1)).toBe("2028-02-29");
    expect(shiftDate("2028-02-29", 1)).toBe("2028-03-01");
    expect(shiftDate("2026-02-28", 1)).toBe("2026-03-01");
  });

  it("is not shifted by the DST changes", () => {
    expect(shiftDate("2026-03-29", 1)).toBe("2026-03-30");
    expect(shiftDate("2026-03-30", -1)).toBe("2026-03-29");
    expect(shiftDate("2026-10-25", -1)).toBe("2026-10-24");
    expect(shiftDate("2026-10-24", 1)).toBe("2026-10-25");
  });

  it("keeps the day for 0 and moves by several days", () => {
    expect(shiftDate("2026-11-16", 0)).toBe("2026-11-16");
    expect(shiftDate("2026-11-16", 30)).toBe("2026-12-16");
  });
});

describe("mealPlanInputSchema", () => {
  const validInput = { date: "2026-11-16", recipeId: RECIPE_ID, servings: "1" };

  function parseServings(servings: unknown): number | undefined {
    return mealPlanInputSchema.parse({ ...validInput, servings }).servings;
  }

  function errorFor(input: Record<string, unknown>, field: "date" | "recipeId" | "servings"): string | undefined {
    const result = mealPlanInputSchema.safeParse({ ...validInput, ...input });
    expect(result.success).toBe(false);
    for (const issue of result.error?.issues ?? []) {
      expect(issue.message).not.toMatch(ENGLISH_DEFAULT);
    }
    return result.error?.issues.find((issue) => issue.path[0] === field)?.message;
  }

  const servingsRange = "Liczba porcji musi wynosić od 0,5 do 20, co 0,5.";

  it("accepts a valid input and turns servings into a number", () => {
    expect(mealPlanInputSchema.parse(validInput)).toEqual({ date: "2026-11-16", recipeId: RECIPE_ID, servings: 1 });
  });

  it("accepts a decimal comma, spaces and the range boundaries", () => {
    expect(parseServings("1,5")).toBe(1.5);
    expect(parseServings(" 2 ")).toBe(2);
    expect(parseServings("0,5")).toBe(0.5);
    expect(parseServings("20")).toBe(20);
    expect(parseServings(2.5)).toBe(2.5);
  });

  it("rejects servings out of range or not in steps of 0,5", () => {
    expect(errorFor({ servings: "0" }, "servings")).toBe(servingsRange);
    expect(errorFor({ servings: "0,25" }, "servings")).toBe(servingsRange);
    expect(errorFor({ servings: "20,5" }, "servings")).toBe(servingsRange);
    expect(errorFor({ servings: "1,2" }, "servings")).toBe(servingsRange);
    expect(errorFor({ servings: "-1" }, "servings")).toBe(servingsRange);
  });

  it("rejects text and empty servings", () => {
    expect(errorFor({ servings: "abc" }, "servings")).toBe(servingsRange);
    expect(errorFor({ servings: "" }, "servings")).toBe("Podaj liczbę porcji.");
    expect(errorFor({ servings: "   " }, "servings")).toBe("Podaj liczbę porcji.");
    expect(errorFor({ servings: undefined }, "servings")).toBe("Podaj liczbę porcji.");
  });

  it("rejects a recipe id that is not a uuid", () => {
    expect(errorFor({ recipeId: "nope" }, "recipeId")).toBe("Wybierz przepis.");
    expect(errorFor({ recipeId: "" }, "recipeId")).toBe("Wybierz przepis.");
    expect(errorFor({ recipeId: undefined }, "recipeId")).toBe("Wybierz przepis.");
  });

  it("rejects an invalid date", () => {
    expect(errorFor({ date: "2026-02-30" }, "date")).toBe("Nieprawidłowa data.");
    expect(errorFor({ date: "jutro" }, "date")).toBe("Nieprawidłowa data.");
    expect(errorFor({ date: undefined }, "date")).toBe("Nieprawidłowa data.");
  });

  it("reports every problem of an empty form in Polish", () => {
    const result = mealPlanInputSchema.safeParse({ date: "", recipeId: "", servings: "" });

    expect(result.success).toBe(false);
    expect(result.error?.issues).toHaveLength(3);
    for (const issue of result.error?.issues ?? []) {
      expect(issue.message).not.toMatch(ENGLISH_DEFAULT);
    }
  });
});

const ingredients: CatalogIngredient[] = [
  {
    id: "flour",
    name: "Mąka",
    nutritionPer100g: { kcal: 364, protein: 10, fat: 1, carbs: 76 },
    conversions: {},
  },
  {
    id: "egg",
    name: "Jajko",
    nutritionPer100g: { kcal: 143, protein: 12.6, fat: 9.5, carbs: 0.7 },
    conversions: { piece: 60 },
  },
  {
    id: "avocado",
    name: "Awokado",
    nutritionPer100g: { kcal: 160, protein: 2, fat: 14.7, carbs: 8.5 },
    conversions: {},
  },
];

const catalog: IngredientCatalog = {
  ingredients: new Map(ingredients.map((ingredient) => [ingredient.id, ingredient])),
  genericConversions: { ml: 1, tbsp: 15, tsp: 5, cup: 250 },
};

const flour100g: QuantityLine = { ingredientId: "flour", quantity: 100, unit: "g" };
const twoEggs: QuantityLine = { ingredientId: "egg", quantity: 2, unit: "piece" };
const oneAvocado: QuantityLine = { ingredientId: "avocado", quantity: 1, unit: "piece" };

// flour 100 g: 364 / 10 / 1 / 76; eggs 120 g: 171.6 / 15.12 / 11.4 / 0.84
const PANCAKES_TOTAL = { kcal: 535.6, protein: 25.12, fat: 12.4, carbs: 76.84 };

function entry(overrides: Partial<PlanEntry> = {}): PlanEntry {
  return {
    id: "entry-1",
    date: "2026-11-16",
    servings: 1,
    recipeId: RECIPE_ID,
    name: "Placki",
    recipe: { servings: 4, lines: [flour100g, twoEggs] },
    ...overrides,
  };
}

function meal(overrides: Partial<PlanMeal> = {}): PlanMeal {
  return {
    id: "meal-1",
    recipeId: RECIPE_ID,
    name: "Placki",
    servings: 1,
    nutrition: { kcal: 500, protein: 20, fat: 10, carbs: 60 },
    status: "ok",
    missing: [],
    ...overrides,
  };
}

const target: DailyTarget = { kcalTarget: 2000, mealsPerDay: 4, effectiveFrom: "2026-11-10" };

describe("scaleNutrition", () => {
  it("multiplies every value", () => {
    expect(scaleNutrition({ kcal: 100, protein: 4, fat: 2, carbs: 10 }, 1.5)).toEqual({
      kcal: 150,
      protein: 6,
      fat: 3,
      carbs: 15,
    });
  });
});

describe("summarizePlanMeal", () => {
  it("scales one serving of a complete recipe to the meal's servings", () => {
    const result = summarizePlanMeal(entry({ servings: 1.5 }), catalog);

    expect(result.status).toBe("ok");
    expect(result.missing).toEqual([]);
    expect(result.nutrition?.kcal).toBeCloseTo((PANCAKES_TOTAL.kcal / 4) * 1.5);
    expect(result.nutrition?.protein).toBeCloseTo((PANCAKES_TOTAL.protein / 4) * 1.5);
    expect(result.nutrition?.fat).toBeCloseTo((PANCAKES_TOTAL.fat / 4) * 1.5);
    expect(result.nutrition?.carbs).toBeCloseTo((PANCAKES_TOTAL.carbs / 4) * 1.5);
    expect(result).toMatchObject({ id: "entry-1", recipeId: RECIPE_ID, name: "Placki", servings: 1.5 });
  });

  it("counts what it can and reports a line without a conversion", () => {
    const result = summarizePlanMeal(
      entry({ name: "Owsianka", servings: 2, recipe: { servings: 2, lines: [flour100g, oneAvocado] } }),
      catalog,
    );

    expect(result.status).toBe("incomplete");
    expect(result.nutrition?.kcal).toBeCloseTo(364);
    expect(result.missing).toEqual([{ line: oneAvocado, ingredientName: "Awokado", reason: "missing_conversion" }]);
  });

  it("marks a meal of a deleted recipe without nutrition, keeping its name", () => {
    const result = summarizePlanMeal(entry({ recipeId: null, name: "Placki babci", recipe: null }), catalog);

    expect(result).toEqual({
      id: "entry-1",
      recipeId: null,
      name: "Placki babci",
      servings: 1,
      nutrition: null,
      status: "recipe_deleted",
      missing: [],
    });
  });
});

describe("kcalProgress", () => {
  it("shows what is left below the target", () => {
    expect(kcalProgress(1450, 2000)).toEqual({
      targetKcal: 2000,
      totalKcal: 1450,
      remainingKcal: 550,
      overKcal: 0,
      percent: 73,
    });
  });

  it("shows the excess above the target and caps the percent at 100", () => {
    expect(kcalProgress(2120, 2000)).toEqual({
      targetKcal: 2000,
      totalKcal: 2120,
      remainingKcal: 0,
      overKcal: 120,
      percent: 100,
    });
  });

  it("shows nothing left and nothing over exactly at the target", () => {
    expect(kcalProgress(2000, 2000)).toMatchObject({ remainingKcal: 0, overKcal: 0, percent: 100 });
  });

  it("compares the rounded total, as displayed", () => {
    expect(kcalProgress(1999.6, 2000)).toEqual({
      targetKcal: 2000,
      totalKcal: 2000,
      remainingKcal: 0,
      overKcal: 0,
      percent: 100,
    });
  });
});

describe("summarizeDay", () => {
  it("sums several meals against the target", () => {
    const day = summarizeDay(
      "2026-11-16",
      [
        meal({ id: "a", nutrition: { kcal: 500.4, protein: 20, fat: 10, carbs: 60 } }),
        meal({ id: "b", nutrition: { kcal: 949.8, protein: 30.5, fat: 25, carbs: 100 } }),
      ],
      target,
    );

    expect(day.totals.kcal).toBeCloseTo(1450.2);
    expect(day.totals.protein).toBeCloseTo(50.5);
    expect(day.totals.fat).toBeCloseTo(35);
    expect(day.totals.carbs).toBeCloseTo(160);
    expect(day.complete).toBe(true);
    expect(day.target).toEqual(target);
    expect(day.kcal).toMatchObject({ totalKcal: 1450, remainingKcal: 550, percent: 73 });
    expect(day.meals.map((m) => m.id)).toEqual(["a", "b"]);
  });

  it("is incomplete with an incomplete meal and still sums it", () => {
    const day = summarizeDay(
      "2026-11-16",
      [
        meal({ id: "a" }),
        meal({ id: "b", status: "incomplete", nutrition: { kcal: 100, protein: 1, fat: 1, carbs: 1 } }),
      ],
      target,
    );

    expect(day.complete).toBe(false);
    expect(day.totals.kcal).toBeCloseTo(600);
  });

  it("is incomplete with a deleted recipe and sums the other meals", () => {
    const day = summarizeDay(
      "2026-11-16",
      [meal({ id: "a" }), meal({ id: "b", recipeId: null, status: "recipe_deleted", nutrition: null })],
      target,
    );

    expect(day.complete).toBe(false);
    expect(day.totals).toEqual({ kcal: 500, protein: 20, fat: 10, carbs: 60 });
  });

  it("is complete with zeros on an empty day", () => {
    const day = summarizeDay("2026-11-16", [], target);

    expect(day.totals).toEqual({ kcal: 0, protein: 0, fat: 0, carbs: 0 });
    expect(day.complete).toBe(true);
    expect(day.kcal).toMatchObject({ totalKcal: 0, remainingKcal: 2000, overKcal: 0, percent: 0 });
  });

  it("has no kcal progress without a target", () => {
    const day = summarizeDay("2026-11-16", [meal()], null);

    expect(day.target).toBeNull();
    expect(day.kcal).toBeNull();
    expect(day.totals.kcal).toBe(500);
  });
});

describe("servingsLabel", () => {
  it("uses the Polish noun for whole servings", () => {
    expect(servingsLabel(1)).toBe("1 porcja");
    expect(servingsLabel(2)).toBe("2 porcje");
    expect(servingsLabel(4)).toBe("4 porcje");
    expect(servingsLabel(5)).toBe("5 porcji");
    expect(servingsLabel(12)).toBe("12 porcji");
    expect(servingsLabel(22)).toBe("22 porcje");
  });

  it("uses porcji and a decimal comma for fractions", () => {
    expect(servingsLabel(0.5)).toBe("0,5 porcji");
    expect(servingsLabel(1.5)).toBe("1,5 porcji");
  });
});

describe("formatPlanDate", () => {
  it("names the weekday and month in Polish", () => {
    expect(formatPlanDate("2026-11-16")).toBe("poniedziałek, 16 listopada 2026");
    expect(formatPlanDate("2026-03-29")).toBe("niedziela, 29 marca 2026");
    expect(formatPlanDate("2026-10-25")).toBe("niedziela, 25 października 2026");
  });
});

describe("relativeDayLabel", () => {
  it("labels today, yesterday and tomorrow", () => {
    expect(relativeDayLabel("2026-11-16", "2026-11-16")).toBe("Dziś");
    expect(relativeDayLabel("2026-11-15", "2026-11-16")).toBe("Wczoraj");
    expect(relativeDayLabel("2026-11-17", "2026-11-16")).toBe("Jutro");
  });

  it("works across a year boundary and returns null for other days", () => {
    expect(relativeDayLabel("2026-12-31", "2027-01-01")).toBe("Wczoraj");
    expect(relativeDayLabel("2026-11-14", "2026-11-16")).toBeNull();
    expect(relativeDayLabel("2026-11-18", "2026-11-16")).toBeNull();
  });
});

describe("planErrorMessage", () => {
  it("has a Polish message for every known key", () => {
    expect(planErrorMessage("invalid")).toBe("Nieprawidłowe dane posiłku. Spróbuj ponownie.");
    expect(planErrorMessage("invalid_servings")).toBe("Liczba porcji musi wynosić od 0,5 do 20, co 0,5.");
    expect(planErrorMessage("recipe_not_found")).toBe("Nie znaleziono przepisu.");
    expect(planErrorMessage("save_failed")).toBe("Nie udało się dodać posiłku. Spróbuj ponownie.");
    expect(planErrorMessage("not_found")).toBe("Ten posiłek został już usunięty.");
    expect(planErrorMessage("remove_failed")).toBe("Nie udało się usunąć posiłku. Spróbuj ponownie.");
  });

  it("returns null for an unknown, inherited or missing key", () => {
    expect(planErrorMessage("boom")).toBeNull();
    expect(planErrorMessage("toString")).toBeNull();
    expect(planErrorMessage("")).toBeNull();
    expect(planErrorMessage(null)).toBeNull();
    expect(planErrorMessage(undefined)).toBeNull();
  });
});

describe("toDashboardToday", () => {
  it("maps a day with a target", () => {
    const day = summarizeDay(
      "2026-11-16",
      [
        meal({ id: "a", nutrition: { kcal: 700.4, protein: 0, fat: 0, carbs: 0 } }),
        meal({ id: "b", status: "incomplete" }),
      ],
      target,
    );

    expect(toDashboardToday(day)).toEqual({
      kind: "loaded",
      totalKcal: 1200,
      targetKcal: 2000,
      mealsCount: 2,
      mealsTarget: 4,
      complete: false,
    });
  });

  it("maps an empty day without a target", () => {
    expect(toDashboardToday(summarizeDay("2026-11-16", [], null))).toEqual({
      kind: "loaded",
      totalKcal: 0,
      targetKcal: null,
      mealsCount: 0,
      mealsTarget: null,
      complete: true,
    });
  });
});
