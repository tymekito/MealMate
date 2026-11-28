import { describe, expect, it } from "vitest";
import { toTools } from "@/lib/assistant/actions";
import {
  buildShoppingPreview,
  createShoppingListAction,
  createShoppingListInputSchema,
  itemsLabel,
  listWindowError,
  renderShoppingPreview,
  shoppingListCreatedMessage,
  type ShoppingPreview,
} from "@/lib/assistant/create-shopping-list";
import { buildShoppingList } from "@/lib/services/shopping-list";
import { seedCatalog, seedId } from "@/test/fixtures/seed-catalog";
import type { PlanEntry, ShoppingList, ShoppingListDraft } from "@/types";

function issues(input: unknown) {
  const result = createShoppingListInputSchema.safeParse(input);
  return result.success ? [] : result.error.issues.map((issue) => ({ path: issue.path, message: issue.message }));
}

describe("createShoppingListInputSchema", () => {
  it("accepts one day, several days and repeated days", () => {
    expect(createShoppingListInputSchema.safeParse({ dates: ["2026-11-28"] }).success).toBe(true);
    expect(createShoppingListInputSchema.safeParse({ dates: ["2026-11-28", "2026-11-29", "2026-11-30"] }).success).toBe(
      true,
    );
    expect(createShoppingListInputSchema.safeParse({ dates: ["2026-11-28", "2026-11-28"] }).success).toBe(true);
  });

  it("rejects an empty list with the form's Polish message", () => {
    expect(issues({ dates: [] })).toEqual([{ path: ["dates"], message: "Zaznacz co najmniej jeden dzień." }]);
  });

  it("rejects a missing field and values that are not dates", () => {
    expect(issues({})).not.toEqual([]);
    expect(issues({ dates: ["jutro"] })).toEqual([{ path: ["dates", 0], message: "Nieprawidłowa data." }]);
    expect(issues({ dates: ["2026-02-30"] })).toEqual([{ path: ["dates", 0], message: "Nieprawidłowa data." }]);
  });

  it("rejects more than 14 days, duplicates not counted", () => {
    const fifteen = Array.from({ length: 15 }, (_, index) => `2026-12-${String(index + 1).padStart(2, "0")}`);
    expect(issues({ dates: fifteen })).toEqual([{ path: ["dates"], message: "Można zaznaczyć najwyżej 14 dni." }]);
    expect(createShoppingListInputSchema.safeParse({ dates: [...fifteen.slice(0, 14), fifteen[0]] }).success).toBe(
      true,
    );
  });

  it("is idempotent, as a draft's payload must be: parsing the parsed value changes nothing", () => {
    const first = createShoppingListInputSchema.parse({ dates: ["2026-11-29", "2026-11-28"] });
    expect(createShoppingListInputSchema.parse(first)).toEqual(first);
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

describe("the create_shopping_list tool", () => {
  const [tool] = toTools([createShoppingListAction]);

  it("is a strict, closed tool asking for the dates", () => {
    expect(tool).toMatchObject({
      name: "create_shopping_list",
      strict: true,
      input_schema: { additionalProperties: false, required: ["dates"] },
    });
  });

  it("uses only the JSON Schema keywords strict tools are sure to accept (the rules live in the refinement)", () => {
    const allowed = new Set(["type", "properties", "required", "items", "enum", "description", "additionalProperties"]);

    const unsupported = [...keywordsOf(tool.input_schema)].filter((keyword) => !allowed.has(keyword));

    expect(unsupported).toEqual([]);
  });
});

describe("listWindowError", () => {
  it("accepts today and today + 13 and anything between", () => {
    expect(listWindowError(["2026-11-27"], "2026-11-27")).toBeNull();
    expect(listWindowError(["2026-11-27", "2026-12-04", "2026-12-10"], "2026-11-27")).toBeNull();
  });

  it("rejects yesterday and today + 14, naming the day and the allowed range", () => {
    expect(listWindowError(["2026-11-26"], "2026-11-27")).toBe(
      "Lista może obejmować tylko dni od 2026-11-27 do 2026-12-10, a 2026-11-26 jest poza tym zakresem.",
    );
    expect(listWindowError(["2026-11-28", "2026-12-11"], "2026-11-27")).toBe(
      "Lista może obejmować tylko dni od 2026-11-27 do 2026-12-10, a 2026-12-11 jest poza tym zakresem.",
    );
  });

  it("counts across a year boundary", () => {
    expect(listWindowError(["2027-01-07"], "2026-12-25")).toBeNull();
    expect(listWindowError(["2027-01-08"], "2026-12-25")).toContain("od 2026-12-25 do 2027-01-07");
  });
});

describe("itemsLabel", () => {
  it("declines pozycja / pozycje / pozycji", () => {
    expect([0, 1, 2, 4, 5, 12, 14, 22].map(itemsLabel)).toEqual([
      "0 pozycji",
      "1 pozycja",
      "2 pozycje",
      "4 pozycje",
      "5 pozycji",
      "12 pozycji",
      "14 pozycji",
      "22 pozycje",
    ]);
  });
});

function preview(overrides: Partial<ShoppingPreview> = {}): ShoppingPreview {
  return {
    today: "2026-11-27",
    days: [
      { date: "2026-11-27", meals: 2 },
      { date: "2026-11-28", meals: 1 },
      { date: "2026-11-30", meals: 3 },
    ],
    itemCount: 14,
    incompleteItems: 0,
    deletedRecipeMeals: 0,
    current: null,
    ...overrides,
  };
}

describe("renderShoppingPreview", () => {
  it("lists each day with its meals and the number of items", () => {
    expect(renderShoppingPreview(preview())).toBe(
      [
        "Utworzyć listę zakupów na 3 dni?",
        "- Dziś, pt. 27.11 — 2 posiłki\n- Jutro, sob. 28.11 — 1 posiłek\n- pon. 30.11 — 3 posiłki",
        "Na liście: 14 pozycji.",
      ].join("\n\n"),
    );
  });

  it("marks a day without meals as skipped", () => {
    const text = renderShoppingPreview(
      preview({
        days: [
          { date: "2026-11-27", meals: 2 },
          { date: "2026-11-28", meals: 0 },
        ],
      }),
    );

    expect(text).toContain("- Jutro, sob. 28.11 — brak posiłków (pominięty)");
    expect(text).not.toContain("- Dziś, pt. 27.11 — 2 posiłki (pominięty)");
  });

  it("says 1 dzień for a single day", () => {
    expect(renderShoppingPreview(preview({ days: [{ date: "2026-11-27", meals: 1 }], itemCount: 1 }))).toContain(
      "Utworzyć listę zakupów na 1 dzień?",
    );
  });

  it("warns about the list it replaces, with its progress, only when there is one", () => {
    expect(renderShoppingPreview(preview())).not.toContain("Uwaga");
    expect(renderShoppingPreview(preview({ current: { checked: 3, total: 12 } }))).toContain(
      "Uwaga: zastąpi Twoją obecną listę (3 z 12 pozycji odhaczone).",
    );
    expect(renderShoppingPreview(preview({ current: { checked: 0, total: 0 } }))).toContain(
      "Uwaga: zastąpi Twoją obecną listę (0 z 0 pozycji odhaczone).",
    );
  });

  it("warns without numbers when the current list could not be read", () => {
    const text = renderShoppingPreview(preview({ current: "unknown" }));

    expect(text).toContain("Uwaga: zastąpi Twoją obecną listę.");
    expect(text).not.toContain("odhaczone");
  });

  it("names what is missing from the list only when something is", () => {
    expect(renderShoppingPreview(preview())).not.toContain("Pominięte");
    expect(renderShoppingPreview(preview())).not.toContain("braki");

    const text = renderShoppingPreview(preview({ deletedRecipeMeals: 1, incompleteItems: 2 }));

    expect(text).toContain("Pominięte posiłki z usuniętych przepisów: 1.");
    expect(text).toContain("Pozycje z brakami (bez przelicznika lub nieznany składnik): 2.");
  });
});

const catalog = seedCatalog();

function entry(id: string, date: string, recipe: PlanEntry["recipe"], servings = 1): PlanEntry {
  return { id, date, servings, recipeId: recipe === null ? null : `recipe-${id}`, name: `Posiłek ${id}`, recipe };
}

describe("buildShoppingPreview", () => {
  const dates = ["2026-11-27", "2026-11-28", "2026-11-29"];
  const entries: PlanEntry[] = [
    entry("1", "2026-11-27", {
      servings: 2,
      lines: [
        { ingredientId: seedId("jajko"), quantity: 2, unit: "piece" },
        { ingredientId: seedId("mąka pszenna"), quantity: 100, unit: "g" },
      ],
    }),
    entry("2", "2026-11-27", {
      servings: 1,
      lines: [{ ingredientId: seedId("awokado"), quantity: 1, unit: "piece" }],
    }),
    entry("3", "2026-11-29", null),
  ];

  it("counts the meals per requested day, the items, the incomplete items and the deleted recipes", () => {
    const draft = buildShoppingList(dates, entries, catalog);

    const result = buildShoppingPreview(dates, "2026-11-27", draft, entries, null);

    expect(result.days).toEqual([
      { date: "2026-11-27", meals: 2 },
      { date: "2026-11-28", meals: 0 },
      // A meal whose recipe was deleted is still a planned meal.
      { date: "2026-11-29", meals: 1 },
    ]);
    // jajko, mąka pszenna, awokado.
    expect(result.itemCount).toBe(3);
    // awokado has no conversion for a piece.
    expect(result.incompleteItems).toBe(1);
    expect(result.deletedRecipeMeals).toBe(1);
    expect(result.current).toBeNull();
  });

  it("passes an unreadable current list through as unknown", () => {
    const draft = buildShoppingList(dates, entries, catalog);

    expect(buildShoppingPreview(dates, "2026-11-27", draft, entries, "unknown").current).toBe("unknown");
  });

  it("reads the progress of the list that would be replaced", () => {
    const draft = buildShoppingList(dates, entries, catalog);
    const current: ShoppingList = {
      id: "list-1",
      dates: ["2026-11-20"],
      gaps: [],
      createdAt: "2026-11-20T10:00:00Z",
      items: [
        { id: "a", ingredientId: null, name: "a", amounts: [], checked: true },
        { id: "b", ingredientId: null, name: "b", amounts: [], checked: false },
        { id: "c", ingredientId: null, name: "c", amounts: [], checked: true },
      ],
    };

    expect(buildShoppingPreview(dates, "2026-11-27", draft, entries, current).current).toEqual({
      checked: 2,
      total: 3,
    });
  });
});

describe("shoppingListCreatedMessage", () => {
  const complete: ShoppingListDraft = {
    dates: ["2026-11-27", "2026-11-28"],
    gaps: [],
    items: [
      {
        ingredientId: seedId("mąka pszenna"),
        name: "mąka pszenna",
        amounts: [{ unit: "g", quantity: 300, grams: 300, reason: null }],
      },
    ],
  };

  it("reports the items and days and where to find the list", () => {
    expect(shoppingListCreatedMessage(complete)).toBe(
      "Utworzono listę zakupów: 1 pozycja na 2 dni. Znajdziesz ją na stronie Zakupy.",
    );
  });

  it("says the list is incomplete when a meal's recipe was deleted or a quantity has no grams", () => {
    const suffix = " Część pozycji jest niepełna — sprawdź oznaczenia na liście.";

    expect(shoppingListCreatedMessage({ ...complete, gaps: [{ date: "2026-11-27", name: "Stary przepis" }] })).toMatch(
      suffix,
    );
    expect(
      shoppingListCreatedMessage({
        ...complete,
        items: [
          {
            ingredientId: seedId("awokado"),
            name: "awokado",
            amounts: [{ unit: "piece", quantity: 1, grams: null, reason: "missing_conversion" }],
          },
        ],
      }),
    ).toMatch(suffix);
  });
});
