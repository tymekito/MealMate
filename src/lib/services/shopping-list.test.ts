import { describe, expect, it } from "vitest";
import {
  buildShoppingList,
  checkedProgress,
  dayOptions,
  formatQuantity,
  formatShoppingItem,
  formatShortDate,
  gapReasonLabel,
  mealsCountLabel,
  shoppingErrorMessage,
  shoppingInputSchema,
  storedAmountsSchema,
  unitAmountLabel,
} from "@/lib/services/shopping-list";
import { buildCatalog } from "@/lib/services/ingredient-catalog";
import { SEED_CONVERSIONS, SEED_INGREDIENTS, seedCatalog, seedId } from "@/test/fixtures/seed-catalog";
import type { CatalogIngredient, IngredientCatalog, PlanEntry, QuantityLine, ShoppingItemDraft } from "@/types";

// Values as in supabase/seed.sql; "oliwa" stands in for an oil with 14 g per tablespoon.
const ingredients: CatalogIngredient[] = [
  { id: "egg", name: "jajko", nutritionPer100g: null, conversions: { piece: 60 } },
  { id: "flour", name: "mąka pszenna", nutritionPer100g: null, conversions: { tbsp: 10 } },
  { id: "milk", name: "mleko 2%", nutritionPer100g: null, conversions: {} },
  { id: "olive", name: "oliwa", nutritionPer100g: null, conversions: { tbsp: 14 } },
  { id: "avocado", name: "awokado", nutritionPer100g: null, conversions: {} },
  { id: "potato", name: "ziemniaki", nutritionPer100g: null, conversions: {} },
];

const catalog: IngredientCatalog = {
  ingredients: new Map(ingredients.map((ingredient) => [ingredient.id, ingredient])),
  genericConversions: { ml: 1, tbsp: 15, tsp: 5, cup: 250 },
};

const MONDAY = "2026-11-16";
const TUESDAY = "2026-11-17";

function line(ingredientId: string, quantity: number, unit: QuantityLine["unit"]): QuantityLine {
  return { ingredientId, quantity, unit };
}

let entryCount = 0;

function meal(date: string, servings: number, recipe: PlanEntry["recipe"], name = "Placki"): PlanEntry {
  entryCount += 1;
  return { id: `entry-${String(entryCount)}`, date, servings, recipeId: recipe ? "recipe" : null, name, recipe };
}

/** Default zod messages are English; none of them may reach the member. */
const ENGLISH_DEFAULT = /^(Invalid|Too (small|big)|Expected|Required|Unrecognized)/;

describe("buildShoppingList", () => {
  it("sums the same ingredient from two meals on two days into one item", () => {
    const recipe = { servings: 1, lines: [line("flour", 100, "g")] };
    const draft = buildShoppingList([MONDAY, TUESDAY], [meal(MONDAY, 1, recipe), meal(TUESDAY, 2, recipe)], catalog);

    expect(draft.items).toEqual([
      {
        ingredientId: "flour",
        name: "mąka pszenna",
        amounts: [{ unit: "g", quantity: 300, grams: 300, reason: null }],
      },
    ]);
  });

  it("sums the same ingredient listed twice in one recipe", () => {
    const recipe = { servings: 1, lines: [line("egg", 1, "piece"), line("egg", 2, "piece")] };
    const draft = buildShoppingList([MONDAY], [meal(MONDAY, 1, recipe)], catalog);

    expect(draft.items).toEqual([
      { ingredientId: "egg", name: "jajko", amounts: [{ unit: "piece", quantity: 3, grams: 180, reason: null }] },
    ]);
  });

  it("scales lines by the meal's servings over the recipe's", () => {
    const recipe = { servings: 4, lines: [line("egg", 2, "piece")] };
    const draft = buildShoppingList([MONDAY, TUESDAY], [meal(MONDAY, 1, recipe), meal(TUESDAY, 1.5, recipe)], catalog);

    expect(draft.items).toHaveLength(1);
    const [amount] = draft.items[0].amounts;
    expect(amount.unit).toBe("piece");
    expect(amount.quantity).toBeCloseTo(1.25);
    expect(amount.grams).toBeCloseTo(75);
    expect(amount.reason).toBeNull();
  });

  it("keeps mixed units of one ingredient as separate quantities of one item", () => {
    const recipe = { servings: 1, lines: [line("egg", 2, "piece"), line("egg", 50, "g")] };
    const draft = buildShoppingList([MONDAY], [meal(MONDAY, 1, recipe)], catalog);

    expect(draft.items).toEqual([
      {
        ingredientId: "egg",
        name: "jajko",
        amounts: [
          { unit: "piece", quantity: 2, grams: 120, reason: null },
          { unit: "g", quantity: 50, grams: 50, reason: null },
        ],
      },
    ]);
  });

  it("normalizes kg to g and l to ml before summing", () => {
    const recipe = {
      servings: 1,
      lines: [line("flour", 1, "kg"), line("flour", 300, "g"), line("milk", 1, "l"), line("milk", 200, "ml")],
    };
    const draft = buildShoppingList([MONDAY], [meal(MONDAY, 1, recipe)], catalog);

    expect(draft.items).toEqual([
      {
        ingredientId: "flour",
        name: "mąka pszenna",
        amounts: [{ unit: "g", quantity: 1300, grams: 1300, reason: null }],
      },
      { ingredientId: "milk", name: "mleko 2%", amounts: [{ unit: "ml", quantity: 1200, grams: 1200, reason: null }] },
    ]);
  });

  it("keeps a unit without a conversion with its reason and converts the other units", () => {
    const recipe = { servings: 1, lines: [line("avocado", 1, "piece"), line("avocado", 100, "g")] };
    const draft = buildShoppingList([MONDAY], [meal(MONDAY, 1, recipe)], catalog);

    expect(draft.items).toEqual([
      {
        ingredientId: "avocado",
        name: "awokado",
        amounts: [
          { unit: "piece", quantity: 1, grams: null, reason: "missing_conversion" },
          { unit: "g", quantity: 100, grams: 100, reason: null },
        ],
      },
    ]);
  });

  it("keeps an ingredient missing from the catalog as an unknown ingredient", () => {
    const recipe = { servings: 1, lines: [line("ghost", 100, "g")] };
    const draft = buildShoppingList([MONDAY], [meal(MONDAY, 1, recipe)], catalog);

    expect(draft.items).toEqual([
      {
        ingredientId: null,
        name: "Nieznany składnik",
        amounts: [{ unit: "g", quantity: 100, grams: null, reason: "unknown_ingredient" }],
      },
    ]);
  });

  it("turns a meal whose recipe was deleted into a gap, without items", () => {
    const draft = buildShoppingList([TUESDAY], [meal(TUESDAY, 2, null, "Placki")], catalog);

    expect(draft).toEqual({ dates: [TUESDAY], items: [], gaps: [{ date: TUESDAY, name: "Placki" }] });
  });

  it("sorts items by name in Polish, quantities in the fixed unit order and dates ascending", () => {
    const recipe = {
      servings: 1,
      lines: [
        line("potato", 500, "g"),
        line("milk", 200, "ml"),
        line("flour", 100, "g"),
        line("egg", 1, "piece"),
        line("avocado", 1, "piece"),
        line("olive", 5, "g"),
        line("olive", 1, "tsp"),
        line("olive", 10, "ml"),
        line("olive", 1, "tbsp"),
        line("olive", 1, "cup"),
        line("olive", 1, "piece"),
      ],
    };
    const draft = buildShoppingList([TUESDAY, MONDAY], [meal(MONDAY, 1, recipe)], catalog);

    expect(draft.dates).toEqual([MONDAY, TUESDAY]);
    expect(draft.items.map((item) => item.name)).toEqual([
      "awokado",
      "jajko",
      "mąka pszenna",
      "mleko 2%",
      "oliwa",
      "ziemniaki",
    ]);
    const olive = draft.items.find((item) => item.ingredientId === "olive");
    expect(olive?.amounts.map((amount) => amount.unit)).toEqual(["piece", "cup", "tbsp", "tsp", "ml", "g"]);
  });

  it("returns no items and no gaps without plan entries", () => {
    expect(buildShoppingList([MONDAY], [], catalog)).toEqual({ dates: [MONDAY], items: [], gaps: [] });
  });
});

describe("formatQuantity", () => {
  it("uses a decimal comma, drops trailing zeros and does not group thousands", () => {
    expect(formatQuantity(1.25)).toBe("1,25");
    expect(formatQuantity(1.5)).toBe("1,5");
    expect(formatQuantity(2)).toBe("2");
    expect(formatQuantity(1300)).toBe("1300");
  });

  it("rounds to two decimal places", () => {
    expect(formatQuantity(1 / 3)).toBe("0,33");
  });

  it("shows a tiny positive amount as less than 0,01", () => {
    expect(formatQuantity(0.004)).toBe("< 0,01");
  });
});

describe("unitAmountLabel", () => {
  it("declines tablespoons", () => {
    expect(unitAmountLabel(1, "tbsp")).toBe("łyżka");
    expect(unitAmountLabel(2, "tbsp")).toBe("łyżki");
    expect(unitAmountLabel(5, "tbsp")).toBe("łyżek");
    expect(unitAmountLabel(12, "tbsp")).toBe("łyżek");
    expect(unitAmountLabel(22, "tbsp")).toBe("łyżki");
    expect(unitAmountLabel(1.5, "tbsp")).toBe("łyżki");
  });

  it("declines teaspoons and cups", () => {
    expect(unitAmountLabel(1, "tsp")).toBe("łyżeczka");
    expect(unitAmountLabel(3, "tsp")).toBe("łyżeczki");
    expect(unitAmountLabel(5, "tsp")).toBe("łyżeczek");
    expect(unitAmountLabel(0.5, "tsp")).toBe("łyżeczki");
    expect(unitAmountLabel(1, "cup")).toBe("szklanka");
    expect(unitAmountLabel(3, "cup")).toBe("szklanki");
    expect(unitAmountLabel(5, "cup")).toBe("szklanek");
    expect(unitAmountLabel(0.5, "cup")).toBe("szklanki");
  });

  it("leaves grams, millilitres and pieces as they are", () => {
    expect(unitAmountLabel(1, "g")).toBe("g");
    expect(unitAmountLabel(5, "ml")).toBe("ml");
    expect(unitAmountLabel(2, "piece")).toBe("szt.");
  });
});

describe("formatShoppingItem", () => {
  function item(name: string, amounts: ShoppingItemDraft["amounts"]): ShoppingItemDraft {
    return { ingredientId: "id", name, amounts };
  }

  it("joins mixed units and adds the converted total", () => {
    const view = formatShoppingItem(
      item("jajko", [
        { unit: "piece", quantity: 2, grams: 120, reason: null },
        { unit: "g", quantity: 50, grams: 50, reason: null },
      ]),
    );

    expect(view).toEqual({ name: "jajko", measure: "2 szt. + 50 g", weight: "ok. 170 g", hasGap: false });
  });

  it("adds no weight when the measure is already in grams", () => {
    const view = formatShoppingItem(item("mąka pszenna", [{ unit: "g", quantity: 300, grams: 300, reason: null }]));

    expect(view).toEqual({ name: "mąka pszenna", measure: "300 g", weight: null, hasGap: false });
  });

  it("adds the weight of millilitres", () => {
    const view = formatShoppingItem(item("mleko 2%", [{ unit: "ml", quantity: 500, grams: 500, reason: null }]));

    expect(view.measure).toBe("500 ml");
    expect(view.weight).toBe("ok. 500 g");
  });

  it("declines spoons and rounds the weight", () => {
    const view = formatShoppingItem(item("oliwa", [{ unit: "tbsp", quantity: 1.5, grams: 21.000001, reason: null }]));

    expect(view.measure).toBe("1,5 łyżki");
    expect(view.weight).toBe("ok. 21 g");
  });

  it("names each quantity without grams after the converted total", () => {
    const view = formatShoppingItem(
      item("awokado", [
        { unit: "piece", quantity: 1, grams: null, reason: "missing_conversion" },
        { unit: "g", quantity: 100, grams: 100, reason: null },
      ]),
    );

    expect(view).toEqual({
      name: "awokado",
      measure: "1 szt. + 100 g",
      weight: "ok. 100 g + 1 szt. bez przelicznika",
      hasGap: true,
    });
  });

  it("adds no weight when no quantity has grams", () => {
    const view = formatShoppingItem(
      item("awokado", [{ unit: "piece", quantity: 2, grams: null, reason: "missing_conversion" }]),
    );

    expect(view).toEqual({ name: "awokado", measure: "2 szt.", weight: null, hasGap: true });
  });
});

describe("shoppingInputSchema", () => {
  function errorFor(dates: unknown): string | undefined {
    const result = shoppingInputSchema.safeParse({ dates });
    expect(result.success).toBe(false);
    return result.error?.issues[0]?.message;
  }

  it("accepts a single day", () => {
    expect(shoppingInputSchema.parse({ dates: [MONDAY] })).toEqual({ dates: [MONDAY] });
  });

  it("removes duplicates and sorts the days", () => {
    expect(shoppingInputSchema.parse({ dates: [TUESDAY, MONDAY, TUESDAY] })).toEqual({ dates: [MONDAY, TUESDAY] });
  });

  it("allows 14 days given with duplicates", () => {
    const days = Array.from({ length: 14 }, (_, i) => `2026-11-${String(16 + i)}`);

    expect(shoppingInputSchema.parse({ dates: [...days, MONDAY] }).dates).toHaveLength(14);
  });

  it("rejects no days", () => {
    expect(errorFor([])).toBe("Zaznacz co najmniej jeden dzień.");
    expect(errorFor(undefined)).toBe("Zaznacz co najmniej jeden dzień.");
  });

  it("rejects 15 days", () => {
    const days = Array.from({ length: 15 }, (_, i) => `2026-11-${String(16 + i).padStart(2, "0")}`);

    expect(errorFor(days)).toBe("Można zaznaczyć najwyżej 14 dni.");
  });

  it("rejects an invalid date", () => {
    expect(errorFor([MONDAY, "2026-02-30"])).toBe("Nieprawidłowa data.");
    expect(errorFor(["jutro"])).toBe("Nieprawidłowa data.");
    expect(errorFor("2026-11-16")).toBe("Nieprawidłowa data.");
  });

  it("never shows a default English message", () => {
    for (const dates of [
      [],
      undefined,
      ["x"],
      [42],
      "x",
      Array.from({ length: 15 }, (_, i) => `2027-01-${String(10 + i)}`),
    ]) {
      const result = shoppingInputSchema.safeParse({ dates });
      expect(result.success).toBe(false);
      for (const issue of result.error?.issues ?? []) {
        expect(issue.message).not.toMatch(ENGLISH_DEFAULT);
      }
    }
  });
});

describe("dayOptions", () => {
  it("lists 14 days from today across the end of a month and a year, with meal counts", () => {
    const counts = new Map([
      ["2026-12-25", 3],
      ["2027-01-02", 1],
    ]);
    const days = dayOptions("2026-12-25", counts);

    expect(days).toHaveLength(14);
    expect(days[0]).toEqual({ date: "2026-12-25", label: "pt. 25.12", relative: "Dziś", meals: 3 });
    expect(days[1]).toEqual({ date: "2026-12-26", label: "sob. 26.12", relative: "Jutro", meals: 0 });
    expect(days[8]).toEqual({ date: "2027-01-02", label: "sob. 02.01", relative: null, meals: 1 });
    expect(days[13]).toEqual({ date: "2027-01-07", label: "czw. 07.01", relative: null, meals: 0 });
  });
});

describe("formatShortDate", () => {
  it("shows the short weekday and the day and month", () => {
    expect(formatShortDate("2026-11-16")).toBe("pon. 16.11");
    expect(formatShortDate("2027-01-03")).toBe("niedz. 03.01");
  });
});

describe("mealsCountLabel", () => {
  it("declines the number of meals", () => {
    expect(mealsCountLabel(0)).toBe("brak posiłków");
    expect(mealsCountLabel(1)).toBe("1 posiłek");
    expect(mealsCountLabel(2)).toBe("2 posiłki");
    expect(mealsCountLabel(5)).toBe("5 posiłków");
    expect(mealsCountLabel(22)).toBe("22 posiłki");
  });
});

describe("checkedProgress", () => {
  it("counts ticked items out of all", () => {
    expect(checkedProgress([{ checked: true }, { checked: false }, { checked: true }])).toEqual({
      checked: 2,
      total: 3,
    });
    expect(checkedProgress([])).toEqual({ checked: 0, total: 0 });
  });
});

describe("gapReasonLabel", () => {
  it("names every reason in Polish", () => {
    expect(gapReasonLabel("missing_conversion")).toBe("bez przelicznika");
    expect(gapReasonLabel("unknown_ingredient")).toBe("nieznany składnik");
    expect(gapReasonLabel("invalid_quantity")).toBe("nieprawidłowa ilość");
  });
});

describe("shoppingErrorMessage", () => {
  it("returns a Polish message for every known key", () => {
    expect(shoppingErrorMessage("invalid")).toBe("Nieprawidłowe dane formularza. Spróbuj ponownie.");
    expect(shoppingErrorMessage("no_days")).toBe("Zaznacz co najmniej jeden dzień.");
    expect(shoppingErrorMessage("too_many_days")).toBe("Można zaznaczyć najwyżej 14 dni.");
    expect(shoppingErrorMessage("no_meals")).toBe("W zaznaczonych dniach nie ma posiłków.");
    expect(shoppingErrorMessage("save_failed")).toBe("Nie udało się utworzyć listy zakupów. Spróbuj ponownie.");
  });

  it("returns null for unknown or missing keys", () => {
    expect(shoppingErrorMessage("toString")).toBeNull();
    expect(shoppingErrorMessage("nope")).toBeNull();
    expect(shoppingErrorMessage(null)).toBeNull();
    expect(shoppingErrorMessage(undefined)).toBeNull();
  });
});

describe("storedAmountsSchema", () => {
  it("accepts saved amounts", () => {
    const amounts = [
      { unit: "piece", quantity: 1, grams: null, reason: "missing_conversion" },
      { unit: "g", quantity: 100, grams: 100, reason: null },
    ];

    expect(storedAmountsSchema.parse(amounts)).toEqual(amounts);
  });

  it("rejects an unknown unit, a unit that should have been normalized and an empty list", () => {
    expect(storedAmountsSchema.safeParse([{ unit: "oz", quantity: 1, grams: 28, reason: null }]).success).toBe(false);
    expect(storedAmountsSchema.safeParse([{ unit: "kg", quantity: 1, grams: 1000, reason: null }]).success).toBe(false);
    expect(storedAmountsSchema.safeParse([]).success).toBe(false);
  });
});

// Expected values below are computed by hand from supabase/seed.sql and the generic conversions in
// the ingredient catalog migration (ml 1 g, tbsp 15 g, tsp 5 g, cup 250 g), never from a run.
describe("buildShoppingList with the seed catalog", () => {
  const WEDNESDAY = "2026-11-18";
  const EGG = seedId("jajko");
  const FLOUR = seedId("mąka pszenna");
  const MILK = seedId("mleko 2%");
  const AVOCADO = seedId("awokado");

  it("sums three days into one row per ingredient, with grams where convertible and every gap visible", () => {
    const recipeA = { servings: 2, lines: [line(EGG, 2, "piece"), line(FLOUR, 100, "g")] };
    const recipeB = { servings: 1, lines: [line(AVOCADO, 1, "piece"), line(MILK, 200, "ml")] };
    const draft = buildShoppingList(
      [MONDAY, TUESDAY, WEDNESDAY],
      [
        meal(MONDAY, 1, recipeA),
        meal(TUESDAY, 1.5, recipeA),
        meal(TUESDAY, 1, recipeB),
        meal(WEDNESDAY, 1, null, "Zupa"),
      ],
      seedCatalog(),
    );

    // Recipe A factors: Mon 1/2 = 0.5, Tue 1.5/2 = 0.75. Recipe B factor: Tue 1/1 = 1.
    expect(draft).toEqual({
      dates: [MONDAY, TUESDAY, WEDNESDAY],
      items: [
        // awokado: 1 x 1 = 1 szt.; the seed has no "piece" for it and generic never covers "piece".
        {
          ingredientId: AVOCADO,
          name: "awokado",
          amounts: [{ unit: "piece", quantity: 1, grams: null, reason: "missing_conversion" }],
        },
        // jajko: 2 x 0.5 + 2 x 0.75 = 1 + 1.5 = 2.5 szt.; 2.5 x 60 g (seed piece) = 150 g
        { ingredientId: EGG, name: "jajko", amounts: [{ unit: "piece", quantity: 2.5, grams: 150, reason: null }] },
        // mąka pszenna: 100 x 0.5 + 100 x 0.75 = 50 + 75 = 125 g
        {
          ingredientId: FLOUR,
          name: "mąka pszenna",
          amounts: [{ unit: "g", quantity: 125, grams: 125, reason: null }],
        },
        // mleko 2%: 200 x 1 = 200 ml; no own ml conversion, generic ml 1 g -> 200 g
        { ingredientId: MILK, name: "mleko 2%", amounts: [{ unit: "ml", quantity: 200, grams: 200, reason: null }] },
      ],
      // Wednesday's recipe was deleted: a gap in the same draft as the items.
      gaps: [{ date: WEDNESDAY, name: "Zupa" }],
    });
  });

  it("sums generic units of one ingredient across meals and reads the total weight", () => {
    const withCup = { servings: 1, lines: [line(MILK, 1, "cup")] };
    const withTbsp = { servings: 1, lines: [line(MILK, 2, "tbsp")] };
    const draft = buildShoppingList([MONDAY], [meal(MONDAY, 1, withCup), meal(MONDAY, 1, withTbsp)], seedCatalog());

    // mleko 2% has no own conversions: cup 1 x 250 g = 250 g; tbsp 2 x 15 g = 30 g. Unit order cup -> tbsp.
    expect(draft.items).toEqual([
      {
        ingredientId: MILK,
        name: "mleko 2%",
        amounts: [
          { unit: "cup", quantity: 1, grams: 250, reason: null },
          { unit: "tbsp", quantity: 2, grams: 30, reason: null },
        ],
      },
    ]);
    // 250 g + 30 g = 280 g
    expect(formatShoppingItem(draft.items[0]).weight).toBe("ok. 280 g");
  });

  it("sums fractional servings without float drift", () => {
    const recipe = { servings: 3, lines: [line(FLOUR, 100, "g")] };
    const draft = buildShoppingList(
      [MONDAY, TUESDAY, WEDNESDAY],
      [meal(MONDAY, 0.5, recipe), meal(TUESDAY, 0.5, recipe), meal(WEDNESDAY, 0.5, recipe)],
      seedCatalog(),
    );

    expect(draft.items).toHaveLength(1);
    const [amount] = draft.items[0].amounts;
    expect(amount.unit).toBe("g");
    // per day 100 g x (0.5 / 3) = 50/3 g; 3 days x 50/3 g = 50 g (each day alone is not exact in floats)
    expect(amount.quantity).toBeCloseTo(50, 9);
    expect(amount.grams).toBeCloseTo(50, 9);
  });

  it("keeps one row without grams for a piece without a conversion, summed across days with different factors", () => {
    const recipe = { servings: 2, lines: [line(AVOCADO, 1, "piece")] };
    const draft = buildShoppingList(
      [MONDAY, TUESDAY],
      [meal(MONDAY, 1, recipe), meal(TUESDAY, 3, recipe)],
      seedCatalog(),
    );

    // 1 x (1/2) + 1 x (3/2) = 0.5 + 1.5 = 2 szt.; awokado has no "piece" conversion in the seed.
    expect(draft.items).toEqual([
      {
        ingredientId: AVOCADO,
        name: "awokado",
        amounts: [{ unit: "piece", quantity: 2, grams: null, reason: "missing_conversion" }],
      },
    ]);
    expect(formatShoppingItem(draft.items[0]).hasGap).toBe(true);
  });

  it("keeps a day without meals in the dates, with neither a gap nor an item from it", () => {
    const recipe = { servings: 1, lines: [line(FLOUR, 100, "g")] };
    const draft = buildShoppingList([MONDAY, TUESDAY], [meal(MONDAY, 1, recipe)], seedCatalog());

    // Only Monday's 100 g of flour; Tuesday adds nothing.
    expect(draft).toEqual({
      dates: [MONDAY, TUESDAY],
      items: [
        {
          ingredientId: FLOUR,
          name: "mąka pszenna",
          amounts: [{ unit: "g", quantity: 100, grams: 100, reason: null }],
        },
      ],
      gaps: [],
    });
  });

  it("keeps two gaps for two deleted meals with the same name on the same day (characterization)", () => {
    const draft = buildShoppingList(
      [MONDAY],
      [meal(MONDAY, 1, null, "Zupa"), meal(MONDAY, 2, null, "Zupa")],
      seedCatalog(),
    );

    expect(draft.gaps).toEqual([
      { date: MONDAY, name: "Zupa" },
      { date: MONDAY, name: "Zupa" },
    ]);
    expect(draft.items).toEqual([]);
  });

  it("keeps two unknown-ingredient rows for two different ids missing from the catalog (characterization)", () => {
    const recipe = { servings: 1, lines: [line("ghost-1", 100, "g"), line("ghost-2", 50, "g")] };
    const draft = buildShoppingList([MONDAY], [meal(MONDAY, 1, recipe)], seedCatalog());

    expect(draft.items).toEqual([
      {
        ingredientId: null,
        name: "Nieznany składnik",
        amounts: [{ unit: "g", quantity: 100, grams: null, reason: "unknown_ingredient" }],
      },
      {
        ingredientId: null,
        name: "Nieznany składnik",
        amounts: [{ unit: "g", quantity: 50, grams: null, reason: "unknown_ingredient" }],
      },
    ]);
  });

  // Accepted v1 limit: ingredients are merged by id, not by name, so name variants stay separate rows.
  // Decision recorded in the archive (S-02) and listed in context/foundation/test-plan.md §7.
  it("keeps name variants jajko / jajka as two rows (characterization, accepted v1 limit, S-02, test-plan §7)", () => {
    const EGGS_VARIANT = "00000000-0000-4000-8000-0000000000aa";
    const catalog = buildCatalog(
      [
        ...SEED_INGREDIENTS,
        {
          id: EGGS_VARIANT,
          name: "jajka",
          kcal_per_100g: 143,
          protein_per_100g: 12.6,
          fat_per_100g: 9.9,
          carbs_per_100g: 0.7,
        },
      ],
      [...SEED_CONVERSIONS, { ingredient_id: EGGS_VARIANT, unit: "piece", grams_per_unit: 60 }],
    );
    const recipe = { servings: 1, lines: [line(EGG, 2, "piece"), line(EGGS_VARIANT, 1, "piece")] };
    const draft = buildShoppingList([MONDAY], [meal(MONDAY, 1, recipe)], catalog);

    // "jajka" sorts before "jajko" (a < o). jajka: 1 x 60 g = 60 g; jajko: 2 x 60 g = 120 g.
    expect(draft.items).toEqual([
      {
        ingredientId: EGGS_VARIANT,
        name: "jajka",
        amounts: [{ unit: "piece", quantity: 1, grams: 60, reason: null }],
      },
      { ingredientId: EGG, name: "jajko", amounts: [{ unit: "piece", quantity: 2, grams: 120, reason: null }] },
    ]);
  });
});
