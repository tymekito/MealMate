import { describe, expect, it } from "vitest";
import { toTools } from "@/lib/assistant/actions";
import {
  MAX_MEALS,
  addMealToPlanAction,
  addMealToPlanInputSchema,
  buildMealPlanPreview,
  mealsAddedMessage,
  problemForMember,
  problemForModel,
  renderMealPlanPreview,
  resolveMeals,
  toRequestedMeals,
  type MealPlanPreview,
  type ResolvedMeal,
} from "@/lib/assistant/add-meal-to-plan";
import type { PlannedRecipe } from "@/lib/services/meal-plan-repository";
import { seedCatalog, seedId } from "@/test/fixtures/seed-catalog";
import type { DailyTarget, PlanEntry } from "@/types";

function issues(input: unknown) {
  const result = addMealToPlanInputSchema.safeParse(input);
  return result.success ? [] : result.error.issues.map((issue) => ({ path: issue.path, message: issue.message }));
}

describe("addMealToPlanInputSchema", () => {
  it("accepts one meal and several, with or without servings", () => {
    expect(addMealToPlanInputSchema.safeParse({ meals: [{ recipe: "owsianka", date: "2030-01-07" }] }).success).toBe(
      true,
    );
    expect(
      addMealToPlanInputSchema.safeParse({
        meals: [
          { recipe: "owsianka", date: "2030-01-07", servings: 1.5 },
          { recipe: "kurczak", date: "2030-01-08", servings: 2 },
        ],
      }).success,
    ).toBe(true);
  });

  it("accepts any real calendar day, past or far ahead, like the plan form", () => {
    expect(addMealToPlanInputSchema.safeParse({ meals: [{ recipe: "a", date: "2019-03-04" }] }).success).toBe(true);
    expect(addMealToPlanInputSchema.safeParse({ meals: [{ recipe: "a", date: "2090-12-31" }] }).success).toBe(true);
  });

  it("rejects no meals and more than the limit, with Polish messages", () => {
    expect(issues({ meals: [] })).toEqual([{ path: ["meals"], message: "Podaj co najmniej jeden posiłek." }]);

    const tooMany = Array.from({ length: MAX_MEALS + 1 }, () => ({ recipe: "a", date: "2030-01-07" }));
    expect(issues({ meals: tooMany })).toEqual([
      { path: ["meals"], message: "Można dodać najwyżej 21 posiłków naraz." },
    ]);
    expect(addMealToPlanInputSchema.safeParse({ meals: tooMany.slice(0, MAX_MEALS) }).success).toBe(true);
  });

  it("rejects an empty recipe name and a missing field", () => {
    expect(issues({ meals: [{ recipe: "   ", date: "2030-01-07" }] })).toEqual([
      { path: ["meals", 0, "recipe"], message: "Podaj nazwę przepisu." },
    ]);
    expect(issues({})).not.toEqual([]);
    expect(issues({ meals: [{ recipe: "owsianka" }] })).not.toEqual([]);
  });

  it("rejects a date that is not a real day, naming the meal", () => {
    expect(
      issues({
        meals: [
          { recipe: "a", date: "2030-01-07" },
          { recipe: "b", date: "2030-02-30" },
        ],
      }),
    ).toEqual([{ path: ["meals", 1, "date"], message: "Nieprawidłowa data." }]);
    expect(issues({ meals: [{ recipe: "a", date: "jutro" }] })).toEqual([
      { path: ["meals", 0, "date"], message: "Nieprawidłowa data." },
    ]);
  });

  it("rejects servings outside 0.5 to 20 or not in steps of 0.5, with the form's message", () => {
    const message = "Liczba porcji musi wynosić od 0,5 do 20, co 0,5.";
    for (const servings of [0, 0.3, 25, -1]) {
      expect(issues({ meals: [{ recipe: "a", date: "2030-01-07", servings }] })).toEqual([
        { path: ["meals", 0, "servings"], message },
      ]);
    }
    expect(
      addMealToPlanInputSchema.safeParse({ meals: [{ recipe: "a", date: "2030-01-07", servings: 0.5 }] }).success,
    ).toBe(true);
    expect(
      addMealToPlanInputSchema.safeParse({ meals: [{ recipe: "a", date: "2030-01-07", servings: 20 }] }).success,
    ).toBe(true);
  });

  it("is idempotent, as a draft's payload must be: parsing the parsed value changes nothing", () => {
    const first = addMealToPlanInputSchema.parse({
      meals: [
        { recipe: " owsianka ", date: "2030-01-07" },
        { recipe: "kurczak", date: "2030-01-08", servings: 2 },
      ],
    });
    expect(addMealToPlanInputSchema.parse(first)).toEqual(first);
  });
});

function keywordsOf(node: unknown, found = new Set<string>()): Set<string> {
  if (typeof node !== "object" || node === null) {
    return found;
  }
  const schema = node as Record<string, unknown>;
  for (const key of Object.keys(schema)) {
    found.add(key);
  }
  if (typeof schema.properties === "object" && schema.properties !== null) {
    for (const property of Object.values(schema.properties)) {
      keywordsOf(property, found);
    }
  }
  keywordsOf(schema.items, found);
  return found;
}

describe("the add_meal_to_plan tool", () => {
  const [tool] = toTools([addMealToPlanAction]);

  it("is a strict, closed tool asking for the meals", () => {
    expect(tool).toMatchObject({
      name: "add_meal_to_plan",
      strict: true,
      input_schema: { additionalProperties: false, required: ["meals"] },
    });
  });

  it("asks for recipe and date of each meal and leaves the servings optional", () => {
    const meals = (tool.input_schema as { properties: { meals: { items: Record<string, unknown> } } }).properties.meals;

    expect(meals.items).toMatchObject({ additionalProperties: false, required: ["recipe", "date"] });
  });

  it("uses only the JSON Schema keywords strict tools are sure to accept (the rules live in the refinement)", () => {
    const allowed = new Set(["type", "properties", "required", "items", "enum", "description", "additionalProperties"]);

    const unsupported = [...keywordsOf(tool.input_schema)].filter((keyword) => !allowed.has(keyword));

    expect(unsupported).toEqual([]);
  });
});

describe("toRequestedMeals", () => {
  it("trims the recipe phrase and gives a meal without servings one serving", () => {
    expect(
      toRequestedMeals({
        meals: [
          { recipe: "  owsianka ", date: "2030-01-07" },
          { recipe: "kurczak", date: "2030-01-08", servings: 2.5 },
        ],
      }),
    ).toEqual([
      { phrase: "owsianka", date: "2030-01-07", servings: 1 },
      { phrase: "kurczak", date: "2030-01-08", servings: 2.5 },
    ]);
  });
});

describe("resolveMeals", () => {
  const library = [
    { id: "r1", name: "Owsianka" },
    { id: "r2", name: "Owsianka z bananem" },
    { id: "r3", name: "Kurczak w curry" },
    { id: "r4", name: "Zupa pomidorowa" },
    { id: "r5", name: "Zupa ogórkowa" },
  ];

  it("resolves every meal to its recipe, keeping the day and the servings", () => {
    expect(
      resolveMeals(library, [
        { phrase: "owsianka", date: "2030-01-07", servings: 1 },
        { phrase: "kurczak", date: "2030-01-08", servings: 2 },
      ]),
    ).toEqual({
      ok: true,
      meals: [
        { recipeId: "r1", recipeName: "Owsianka", date: "2030-01-07", servings: 1 },
        { recipeId: "r3", recipeName: "Kurczak w curry", date: "2030-01-08", servings: 2 },
      ],
    });
  });

  it("fails the whole command when one phrase is unknown or ambiguous, listing each problem once", () => {
    const result = resolveMeals(library, [
      { phrase: "owsianka", date: "2030-01-07", servings: 1 },
      { phrase: "zupa", date: "2030-01-07", servings: 1 },
      { phrase: "pizza", date: "2030-01-08", servings: 1 },
      { phrase: "zupa", date: "2030-01-09", servings: 1 },
    ]);

    expect(result).toEqual({
      ok: false,
      problems: [
        {
          kind: "ambiguous",
          phrase: "zupa",
          candidates: [
            { id: "r5", name: "Zupa ogórkowa" },
            { id: "r4", name: "Zupa pomidorowa" },
          ],
        },
        { kind: "none", phrase: "pizza" },
      ],
    });
  });
});

describe("problem texts", () => {
  it("tells the model a name has no recipe", () => {
    expect(problemForModel({ kind: "none", phrase: "pizza" })).toBe("Nie ma przepisu pasującego do „pizza”.");
  });

  it("tells the model which recipes fit and to ask the member", () => {
    expect(
      problemForModel({
        kind: "ambiguous",
        phrase: "zupa",
        candidates: [
          { id: "a", name: "Zupa ogórkowa" },
          { id: "b", name: "Zupa pomidorowa" },
        ],
      }),
    ).toBe("„zupa” pasuje do kilku przepisów: Zupa ogórkowa, Zupa pomidorowa. Zapytaj użytkownika, o który chodzi.");
  });

  it("lists at most 8 names and counts the rest", () => {
    const candidates = Array.from({ length: 11 }, (_, index) => ({ id: String(index), name: `Zupa ${String(index)}` }));

    const text = problemForModel({ kind: "ambiguous", phrase: "zupa", candidates });

    expect(text).toContain("Zupa 0, Zupa 1, Zupa 2, Zupa 3, Zupa 4, Zupa 5, Zupa 6, Zupa 7 (i 3 innych)");
    expect(text).not.toContain("Zupa 8");
  });

  it("tells the member, without instructions for the model, what changed", () => {
    expect(problemForMember({ kind: "none", phrase: "pizza" })).toBe("Nie ma już przepisu „pizza”.");
    expect(problemForMember({ kind: "ambiguous", phrase: "zupa", candidates: [] })).toBe(
      "„zupa” pasuje teraz do kilku przepisów.",
    );
  });
});

const catalog = seedCatalog();
const EGG = seedId("jajko");
const FLOUR = seedId("mąka pszenna");
const MILK = seedId("mleko 2%");
const SEASONING = seedId("przyprawa domowa");

/*
 * Hand-computed from the seed catalog (jajko 143 kcal per 100 g and 60 g a piece, mąka 364 kcal per
 * 100 g, mleko 2% 50 kcal per 100 g and 1 g a millilitre):
 *   Omlet (2 servings): 2 eggs + 100 g flour = 2 x 85.8 + 364 = 535.6 kcal, 267.8 a serving
 *   Naleśniki (1 serving): 200 ml milk + 1 egg = 100 + 85.8 = 185.8 kcal
 *   Jajko z przyprawą (1 serving): 1 egg + 1 tsp seasoning with no nutrition values = 85.8 kcal, incomplete
 */
const recipes = new Map<string, PlannedRecipe>([
  [
    "omlet",
    {
      name: "Omlet",
      servings: 2,
      lines: [
        { ingredientId: EGG, quantity: 2, unit: "piece" },
        { ingredientId: FLOUR, quantity: 100, unit: "g" },
      ],
    },
  ],
  [
    "nalesniki",
    {
      name: "Naleśniki",
      servings: 1,
      lines: [
        { ingredientId: MILK, quantity: 200, unit: "ml" },
        { ingredientId: EGG, quantity: 1, unit: "piece" },
      ],
    },
  ],
  [
    "przyprawa",
    {
      name: "Jajko z przyprawą",
      servings: 1,
      lines: [
        { ingredientId: EGG, quantity: 1, unit: "piece" },
        { ingredientId: SEASONING, quantity: 1, unit: "tsp" },
      ],
    },
  ],
]);

function resolved(recipeId: string, date: string, servings: number): ResolvedMeal {
  return { recipeId, recipeName: recipes.get(recipeId)?.name ?? "", date, servings };
}

function planned(id: string, date: string, recipeId: string, servings: number): PlanEntry {
  const recipe = recipes.get(recipeId);
  return {
    id,
    date,
    servings,
    recipeId,
    name: recipe?.name ?? "",
    recipe: recipe ? { servings: recipe.servings, lines: recipe.lines } : null,
  };
}

const target = (kcalTarget: number, effectiveFrom = "2026-01-01"): DailyTarget => ({
  kcalTarget,
  mealsPerDay: 3,
  effectiveFrom,
});

describe("buildMealPlanPreview", () => {
  const TODAY = "2026-11-27";

  it("counts a new meal like a planned one: the recipe's kcal a serving times the servings, rounded", () => {
    const preview = buildMealPlanPreview({
      today: TODAY,
      meals: [resolved("omlet", "2026-11-28", 1), resolved("omlet", "2026-11-29", 2)],
      recipes,
      entries: [],
      targets: [],
      catalog,
    });

    expect(preview.meals).toEqual([
      { date: "2026-11-28", recipeName: "Omlet", servings: 1, kcal: 268, complete: true },
      { date: "2026-11-29", recipeName: "Omlet", servings: 2, kcal: 536, complete: true },
    ]);
  });

  it("adds the new meals to what the day already has and compares the total with the target in effect that day", () => {
    const preview = buildMealPlanPreview({
      today: TODAY,
      meals: [resolved("nalesniki", "2026-11-28", 1)],
      recipes,
      // 267.8 planned + 185.8 new = 453.6, shown as 454.
      entries: [planned("e1", "2026-11-28", "omlet", 1)],
      // The later target does not apply to the day yet.
      targets: [target(2000), target(1500, "2026-12-01")],
      catalog,
    });

    expect(preview.days).toEqual([
      { date: "2026-11-28", totalKcal: 454, targetKcal: 2000, overKcal: 0, complete: true },
    ]);
  });

  it("reports how far over the target the day ends up", () => {
    const preview = buildMealPlanPreview({
      today: TODAY,
      meals: [resolved("nalesniki", "2026-11-28", 1)],
      recipes,
      entries: [planned("e1", "2026-11-28", "omlet", 1)],
      targets: [target(400)],
      catalog,
    });

    expect(preview.days[0]).toMatchObject({ totalKcal: 454, targetKcal: 400, overKcal: 54 });
  });

  it("has no target for a member who set none, and for a day before the first target", () => {
    const none = buildMealPlanPreview({
      today: TODAY,
      meals: [resolved("nalesniki", "2026-11-28", 1)],
      recipes,
      entries: [],
      targets: [],
      catalog,
    });
    const early = buildMealPlanPreview({
      today: TODAY,
      meals: [resolved("nalesniki", "2026-11-28", 1)],
      recipes,
      entries: [],
      targets: [target(2000, "2027-01-01")],
      catalog,
    });

    expect(none.days[0]).toMatchObject({ totalKcal: 186, targetKcal: null, overKcal: 0 });
    expect(early.days[0]).toMatchObject({ targetKcal: null });
  });

  it("totals each affected day on its own, days ascending, and leaves the others out", () => {
    const preview = buildMealPlanPreview({
      today: TODAY,
      meals: [
        resolved("nalesniki", "2026-12-01", 1),
        resolved("omlet", "2026-11-28", 1),
        resolved("omlet", "2026-12-01", 1),
      ],
      recipes,
      entries: [planned("e1", "2026-11-28", "omlet", 2), planned("e2", "2026-11-30", "omlet", 2)],
      targets: [target(2000)],
      catalog,
    });

    // 28.11: 535.6 + 267.8 = 803.4; 01.12: 185.8 + 267.8 = 453.6. The 30th is not touched.
    expect(preview.days.map((day) => [day.date, day.totalKcal])).toEqual([
      ["2026-11-28", 803],
      ["2026-12-01", 454],
    ]);
  });

  it("lists the meals by day, and within a day in the order given", () => {
    const preview = buildMealPlanPreview({
      today: TODAY,
      meals: [
        resolved("nalesniki", "2026-11-29", 1),
        resolved("omlet", "2026-11-28", 1),
        resolved("nalesniki", "2026-11-28", 1),
      ],
      recipes,
      entries: [],
      targets: [],
      catalog,
    });

    expect(preview.meals.map((meal) => [meal.date, meal.recipeName])).toEqual([
      ["2026-11-28", "Omlet"],
      ["2026-11-28", "Naleśniki"],
      ["2026-11-29", "Naleśniki"],
    ]);
  });

  it("marks a meal and its day as incomplete when an ingredient has no nutrition values", () => {
    const preview = buildMealPlanPreview({
      today: TODAY,
      meals: [resolved("przyprawa", "2026-11-28", 1)],
      recipes,
      entries: [],
      targets: [target(2000)],
      catalog,
    });

    expect(preview.meals[0]).toMatchObject({ kcal: 86, complete: false });
    expect(preview.days[0]).toMatchObject({ totalKcal: 86, complete: false });
  });

  it("flags a recipe the day already has, once per day, but not the same recipe on another day", () => {
    const preview = buildMealPlanPreview({
      today: TODAY,
      meals: [
        resolved("omlet", "2026-11-28", 1),
        resolved("omlet", "2026-11-28", 2),
        resolved("omlet", "2026-11-29", 1),
        resolved("nalesniki", "2026-11-28", 1),
      ],
      recipes,
      entries: [planned("e1", "2026-11-28", "omlet", 1)],
      targets: [],
      catalog,
    });

    expect(preview.duplicates).toEqual([{ date: "2026-11-28", recipeName: "Omlet" }]);
  });

  it("is rejected, with a reason for the model, when a recipe vanished between the lookups", () => {
    expect(() =>
      buildMealPlanPreview({
        today: TODAY,
        meals: [resolved("gone", "2026-11-28", 1)],
        recipes,
        entries: [],
        targets: [],
        catalog,
      }),
    ).toThrow("zniknął z biblioteki");
  });
});

function preview(overrides: Partial<MealPlanPreview> = {}): MealPlanPreview {
  return {
    today: "2026-11-27",
    meals: [{ date: "2026-11-28", recipeName: "Owsianka", servings: 1, kcal: 306, complete: true }],
    days: [{ date: "2026-11-28", totalKcal: 1450, targetKcal: 2000, overKcal: 0, complete: true }],
    duplicates: [],
    ...overrides,
  };
}

describe("renderMealPlanPreview", () => {
  it("shows the meal with its servings and kcal, and the day's total against the target", () => {
    expect(renderMealPlanPreview(preview())).toBe(
      [
        "Dodać do planu 1 posiłek?\n- Jutro, sob. 28.11: Owsianka — 1 porcja, 306 kcal",
        "Po dodaniu — Jutro, sob. 28.11: 1450 z 2000 kcal",
      ].join("\n\n"),
    );
  });

  it("declines the number of meals and the servings", () => {
    const text = renderMealPlanPreview(
      preview({
        meals: [
          { date: "2026-11-27", recipeName: "Owsianka", servings: 1.5, kcal: 460, complete: true },
          { date: "2026-11-27", recipeName: "Zupa", servings: 2, kcal: 300, complete: true },
          { date: "2026-12-01", recipeName: "Kurczak", servings: 5, kcal: 900, complete: true },
        ],
        days: [],
      }),
    );

    expect(text).toContain("Dodać do planu 3 posiłki?");
    expect(text).toContain("- Dziś, pt. 27.11: Owsianka — 1,5 porcji, 460 kcal");
    expect(text).toContain("- Dziś, pt. 27.11: Zupa — 2 porcje, 300 kcal");
    expect(text).toContain("- wt. 01.12: Kurczak — 5 porcji, 900 kcal");
  });

  it("says how far over the target the day goes", () => {
    expect(
      renderMealPlanPreview(
        preview({ days: [{ date: "2026-11-28", totalKcal: 2150, targetKcal: 2000, overKcal: 150, complete: true }] }),
      ),
    ).toContain("Po dodaniu — Jutro, sob. 28.11: 2150 z 2000 kcal (o 150 kcal ponad cel)");
  });

  it("says there is no target when the member has none", () => {
    expect(
      renderMealPlanPreview(
        preview({ days: [{ date: "2026-11-28", totalKcal: 1450, targetKcal: null, overKcal: 0, complete: true }] }),
      ),
    ).toContain("Po dodaniu — Jutro, sob. 28.11: 1450 kcal (brak celu)");
  });

  it("marks incomplete macros on the meal and on the day's total", () => {
    const text = renderMealPlanPreview(
      preview({
        meals: [{ date: "2026-11-28", recipeName: "Jajko z przyprawą", servings: 1, kcal: 86, complete: false }],
        days: [{ date: "2026-11-28", totalKcal: 86, targetKcal: 2000, overKcal: 0, complete: false }],
      }),
    );

    expect(text).toContain("Jajko z przyprawą — 1 porcja, 86 kcal (makro niepełne)");
    expect(text).toContain("86 z 2000 kcal (suma niepełna)");
  });

  it("warns about a recipe already planned that day, only when there is one", () => {
    expect(renderMealPlanPreview(preview())).not.toContain("Uwaga");

    expect(renderMealPlanPreview(preview({ duplicates: [{ date: "2026-11-28", recipeName: "Owsianka" }] }))).toContain(
      "Uwaga: „Owsianka” jest już w planie na Jutro, sob. 28.11.",
    );
  });
});

describe("mealsAddedMessage", () => {
  it("reports how many meals were added and where to see them", () => {
    expect(mealsAddedMessage(1)).toBe("Dodano do planu: 1 posiłek. Zobaczysz je na stronie Plan.");
    expect(mealsAddedMessage(2)).toBe("Dodano do planu: 2 posiłki. Zobaczysz je na stronie Plan.");
    expect(mealsAddedMessage(5)).toBe("Dodano do planu: 5 posiłków. Zobaczysz je na stronie Plan.");
  });
});
