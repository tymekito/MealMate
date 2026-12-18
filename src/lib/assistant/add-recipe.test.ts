import { describe, expect, it } from "vitest";
import { toTools } from "@/lib/assistant/actions";
import {
  addRecipeAction,
  addRecipeInputSchema,
  dropNutritionForFilledIngredients,
  recipeSavedMessage,
  renderRecipePreview,
  servingsLabel,
  toRecipeInput,
  type AddRecipeInput,
  type PreviewLine,
  type RecipePreview,
} from "@/lib/assistant/add-recipe";
import type { IngredientOption } from "@/lib/services/recipe-form";
import { summarizeRecipe, type RecipeInput } from "@/lib/services/recipes";
import { seedCatalog, seedId } from "@/test/fixtures/seed-catalog";
import type { MeasureUnit, NutritionValues } from "@/types";

function recipe(overrides: Partial<AddRecipeInput> = {}): AddRecipeInput {
  return {
    name: "Owsianka",
    servings: 2,
    steps: "Wymieszać.\nUsmażyć.",
    ingredients: [
      { name: "jajko", quantity: 2, unit: "piece" },
      { name: "mąka pszenna", quantity: 100, unit: "g" },
    ],
    ...overrides,
  };
}

function issues(input: unknown) {
  const result = addRecipeInputSchema.safeParse(input);
  return result.success ? [] : result.error.issues.map((issue) => ({ path: issue.path, message: issue.message }));
}

describe("addRecipeInputSchema", () => {
  it("accepts a complete recipe, with or without steps", () => {
    expect(addRecipeInputSchema.safeParse(recipe()).success).toBe(true);
    const { steps: _steps, ...withoutSteps } = recipe();
    expect(addRecipeInputSchema.safeParse(withoutSteps).success).toBe(true);
  });

  it("applies the recipe form's limits with its Polish messages, on the model's field names", () => {
    expect(issues(recipe({ servings: 0 }))).toEqual([
      { path: ["servings"], message: "Liczba porcji musi wynosić od 1 do 50." },
    ]);
    expect(issues(recipe({ servings: 2.5 }))).toEqual([
      { path: ["servings"], message: "Liczba porcji musi być liczbą całkowitą." },
    ]);
    expect(issues(recipe({ name: "   " }))).toEqual([{ path: ["name"], message: "Podaj nazwę przepisu." }]);
    expect(issues(recipe({ ingredients: [] }))).toEqual([
      { path: ["ingredients"], message: "Dodaj co najmniej jeden składnik." },
    ]);
    expect(issues(recipe({ ingredients: [{ name: "jajko", quantity: 0, unit: "piece" }] }))).toEqual([
      { path: ["ingredients", 0, "quantity"], message: "Ilość musi być większa od zera." },
    ]);
    expect(issues(recipe({ ingredients: [{ name: " ", quantity: 1, unit: "g" }] }))).toEqual([
      { path: ["ingredients", 0, "name"], message: "Podaj nazwę składnika." },
    ]);
    const tooMany = Array.from({ length: 51 }, (_, index) => ({
      name: `składnik ${String(index)}`,
      quantity: 1,
      unit: "g",
    }));
    expect(issues(recipe({ ingredients: tooMany as AddRecipeInput["ingredients"] }))).toEqual([
      { path: ["ingredients"], message: "Przepis może mieć najwyżej 50 składników." },
    ]);
  });

  // The parsed value is stored as the draft's payload and parsed again on approval (see `AssistantAction.inputSchema`).
  it("is idempotent: parsing the parsed value gives the same value, unknown keys stripped on the first parse", () => {
    const { steps: _steps, ...withoutSteps } = recipe();
    const inputs: Record<string, unknown> = {
      "with optional steps": recipe(),
      "without optional steps": withoutSteps,
      "with unknown keys at both levels": {
        ...recipe(),
        injected: "extra",
        ingredients: [{ name: "jajko", quantity: 2, unit: "piece", note: "extra" }],
      },
    };

    for (const [label, input] of Object.entries(inputs)) {
      const once = addRecipeInputSchema.parse(input);
      const twice = addRecipeInputSchema.parse(once);

      expect(twice, label).toEqual(once);
    }

    const stripped = addRecipeInputSchema.parse(inputs["with unknown keys at both levels"]);
    expect(stripped).not.toHaveProperty("injected");
    expect(stripped.ingredients[0]).not.toHaveProperty("note");
    expect(stripped.ingredients[0]).toEqual({ name: "jajko", quantity: 2, unit: "piece" });
  });

  it("rejects a missing field and an unknown unit", () => {
    const { servings: _servings, ...withoutServings } = recipe();
    expect(addRecipeInputSchema.safeParse(withoutServings).success).toBe(false);
    expect(
      addRecipeInputSchema.safeParse(
        recipe({ ingredients: [{ name: "jajko", quantity: 1, unit: "garść" as MeasureUnit }] }),
      ).success,
    ).toBe(false);
  });
});

describe("addRecipeInputSchema nutrition", () => {
  const AVOCADO: NutritionValues = { kcal: 160, protein: 2, fat: 14.7, carbs: 8.5 };

  function withNutrition(nutrition: unknown, quantity = 100): AddRecipeInput {
    return recipe({
      ingredients: [{ name: "kardamon", quantity, unit: "g", nutrition } as AddRecipeInput["ingredients"][number]],
    });
  }

  it("accepts a line with its values per 100 g and a line without them", () => {
    expect(addRecipeInputSchema.safeParse(withNutrition(AVOCADO)).success).toBe(true);
    expect(addRecipeInputSchema.safeParse(withNutrition(undefined)).success).toBe(true);
    expect(addRecipeInputSchema.safeParse(recipe()).success).toBe(true);
  });

  it("applies the ingredient form's limits to the values, on the model's paths", () => {
    expect(issues(withNutrition({ ...AVOCADO, kcal: 901 }))).toEqual([
      { path: ["ingredients", 0, "nutrition", "kcal"], message: "Kalorie muszą wynosić od 0 do 900 kcal na 100 g." },
    ]);
    expect(issues(withNutrition({ ...AVOCADO, fat: -1 }))).toEqual([
      { path: ["ingredients", 0, "nutrition", "fat"], message: "Tłuszcz musi wynosić od 0 do 100 g na 100 g." },
    ]);
    expect(issues(withNutrition({ kcal: 500, protein: 50, fat: 40, carbs: 20 }))).toEqual([
      {
        path: ["ingredients", 0, "nutrition"],
        message: "Białko, tłuszcz i węglowodany razem nie mogą przekraczać 101 g na 100 g.",
      },
    ]);
  });

  it("rejects a partial or non-numeric set of values", () => {
    expect(addRecipeInputSchema.safeParse(withNutrition({ kcal: 160, protein: 2, fat: 14.7 })).success).toBe(false);
    expect(addRecipeInputSchema.safeParse(withNutrition({ ...AVOCADO, kcal: "dużo" })).success).toBe(false);
  });

  it("rejects different values for the same ingredient on two lines", () => {
    const lines = [
      { name: "kardamon", quantity: 1, unit: "g", nutrition: AVOCADO },
      { name: "Kardamon", quantity: 2, unit: "g", nutrition: { ...AVOCADO, kcal: 161 } },
    ] as AddRecipeInput["ingredients"];

    expect(issues(recipe({ ingredients: lines }))).toEqual([
      {
        path: ["ingredients", 1, "nutrition"],
        message: "Ten sam składnik ma w przepisie różne wartości odżywcze. Wpisz takie same albo podaj je tylko raz.",
      },
    ]);
  });

  it("is idempotent with values, and strips unknown keys inside them", () => {
    const input = withNutrition({ ...AVOCADO, injected: "extra" });

    const once = addRecipeInputSchema.parse(input);
    const twice = addRecipeInputSchema.parse(once);

    expect(twice).toEqual(once);
    expect(once.ingredients[0].nutrition).toEqual(AVOCADO);
  });
});

describe("addRecipeInputSchema source", () => {
  const SOURCE = "https://przepisy.example.pl/owsianka";

  it("accepts an http or https address up to 500 characters", () => {
    expect(addRecipeInputSchema.safeParse(recipe({ source: SOURCE })).success).toBe(true);
    expect(addRecipeInputSchema.safeParse(recipe({ source: "http://example.pl/x" })).success).toBe(true);
    expect(addRecipeInputSchema.safeParse(recipe({ source: `https://example.pl/${"a".repeat(480)}` })).success).toBe(
      true,
    );
  });

  it("rejects an address that is not http(s), is not an address, has whitespace or is longer than 500 characters", () => {
    const rejected = [
      "ftp://example.pl/x",
      "owsianka",
      "https://example.pl/a b",
      "",
      `https://example.pl/${"a".repeat(500)}`,
    ];

    for (const source of rejected) {
      expect(issues(recipe({ source })), source).toEqual([
        { path: ["source"], message: "Nieprawidłowy adres źródła." },
      ]);
    }
  });

  it("still holds the steps to the form's limit after the source line is added", () => {
    expect(issues(recipe({ steps: "a".repeat(4990), source: SOURCE }))).toEqual([
      { path: ["steps"], message: "Kroki przygotowania mogą mieć najwyżej 5000 znaków." },
    ]);
    expect(addRecipeInputSchema.safeParse(recipe({ steps: "a".repeat(4900), source: SOURCE })).success).toBe(true);
  });

  it("is idempotent and keeps the source in the payload instead of merging it into the steps", () => {
    const once = addRecipeInputSchema.parse(recipe({ source: SOURCE }));
    const twice = addRecipeInputSchema.parse(once);

    expect(twice).toEqual(once);
    expect(once.source).toBe(SOURCE);
    expect(once.steps).toBe("Wymieszać.\nUsmażyć.");
  });
});

describe("toRecipeInput", () => {
  const SOURCE = "https://przepisy.example.pl/owsianka";

  it("appends the source as the last line of the steps", () => {
    expect(toRecipeInput(recipe({ source: SOURCE }))).toMatchObject({
      steps: `Wymieszać.\nUsmażyć.\nŹródło: ${SOURCE}`,
    });
  });

  it("makes the source line the only step when there are no steps", () => {
    const { steps: _steps, ...withoutSteps } = recipe({ source: SOURCE });

    expect(toRecipeInput(withoutSteps)).toMatchObject({ steps: `Źródło: ${SOURCE}` });
    expect(toRecipeInput(recipe({ steps: "  ", source: SOURCE }))).toMatchObject({ steps: `Źródło: ${SOURCE}` });
  });

  it("forwards a line's nutrition and adds nothing to a line without one", () => {
    const values = { kcal: 160, protein: 2, fat: 14.7, carbs: 8.5 };
    const input = recipe({
      ingredients: [
        { name: "awokado", quantity: 1, unit: "piece", nutrition: values },
        { name: "jajko", quantity: 2, unit: "piece" },
      ],
    });

    const { ingredients } = toRecipeInput(input) as { ingredients: Record<string, unknown>[] };

    expect(ingredients[0]).toEqual({ newName: "awokado", quantity: 1, unit: "piece", nutrition: values });
    expect(ingredients[1]).not.toHaveProperty("nutrition");
  });

  it("leaves the steps as they are without a source", () => {
    expect(toRecipeInput(recipe())).toMatchObject({ steps: "Wymieszać.\nUsmażyć." });
  });

  it("names every line as a new-by-name ingredient and defaults the steps to none", () => {
    const { steps: _steps, ...withoutSteps } = recipe();

    expect(toRecipeInput(withoutSteps)).toEqual({
      name: "Owsianka",
      servings: 2,
      steps: "",
      ingredients: [
        { newName: "jajko", quantity: 2, unit: "piece" },
        { newName: "mąka pszenna", quantity: 100, unit: "g" },
      ],
    });
  });
});

/** Every JSON Schema keyword used anywhere in a tool's input schema (property names are not keywords). */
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

describe("the add_recipe tool", () => {
  const [tool] = toTools([addRecipeAction]);

  it("is a strict, closed tool", () => {
    expect(tool).toMatchObject({ name: "add_recipe", strict: true, input_schema: { additionalProperties: false } });
  });

  it("uses only the JSON Schema keywords strict tools are sure to accept (limits live in the refinement)", () => {
    const allowed = new Set(["type", "properties", "required", "items", "enum", "description", "additionalProperties"]);

    const unsupported = [...keywordsOf(tool.input_schema)].filter((keyword) => !allowed.has(keyword));

    expect(unsupported).toEqual([]);
  });

  it("describes the line's nutrition as optional, four required numbers, taken only from calculate_ingredient_macros", () => {
    const line = (tool.input_schema as { properties: { ingredients: { items: Record<string, unknown> } } }).properties
      .ingredients.items;

    expect(line).toMatchObject({
      required: ["name", "quantity", "unit"],
      properties: {
        nutrition: {
          type: "object",
          required: ["kcal", "protein", "fat", "carbs"],
          additionalProperties: false,
          properties: { kcal: { type: "number" }, carbs: { type: "number" } },
        },
      },
    });
    const description = (line.properties as { nutrition: { description: string } }).nutrition.description;
    expect(description).toContain("na 100 g");
    expect(description).toContain("calculate_ingredient_macros");
    expect(description).toContain("pomiń, gdy brak");
  });

  it("asks for steps and the source optionally and the rest as required", () => {
    expect(tool.input_schema).toMatchObject({
      required: ["name", "servings", "ingredients"],
      properties: { source: { type: "string" } },
    });
  });
});

const catalog = seedCatalog();

function known(name: string, quantity: number, unit: MeasureUnit): PreviewLine {
  return { name, quantity, unit, isNew: false };
}

function preview(lines: PreviewLine[], overrides: Partial<RecipePreview> = {}): RecipePreview {
  const servings = overrides.servings ?? 2;
  const counted = lines
    .filter((line) => !line.isNew)
    .map((line) => ({ ingredientId: seedId(line.name), quantity: line.quantity, unit: line.unit }));
  return {
    name: "Owsianka",
    servings,
    steps: "Wymieszać.\nUsmażyć.",
    lines,
    nutrition: summarizeRecipe(counted, servings, catalog),
    duplicateName: false,
    ...overrides,
  };
}

const FULL_LINES = [known("jajko", 2, "piece"), known("mąka pszenna", 100, "g"), known("mleko 2%", 200, "ml")];

describe("renderRecipePreview", () => {
  it("shows name, servings, ingredients, steps and the macros in total and per serving", () => {
    // Hand-computed from the seed: 2 jajko = 120 g (171,6 kcal, B 15,12, T 11,88, W 0,84), 100 g mąki
    // (364, 10,3, 1,0, 76,3), 200 ml mleka = 200 g (100, 6,6, 4,0, 9,6); total 635,6 kcal, B 32,02, T 16,88, W 86,74.
    expect(renderRecipePreview(preview(FULL_LINES))).toBe(
      [
        "Dodać przepis „Owsianka” (2 porcje)?",
        "Składniki:\n- 2 szt. jajko\n- 100 g mąka pszenna\n- 200 ml mleko 2%",
        "Kroki:\nWymieszać.\nUsmażyć.",
        "Makro łącznie: 636 kcal · B 32,0 g · T 16,9 g · W 86,7 g\nNa porcję: 318 kcal · B 16,0 g · T 8,4 g · W 43,4 g",
      ].join("\n\n"),
    );
  });

  it("omits the steps section when there are no steps", () => {
    expect(renderRecipePreview(preview(FULL_LINES, { steps: "" }))).not.toContain("Kroki:");
  });

  it("shows the source line as the last line of the steps", () => {
    const parsed = addRecipeInputSchema.parse(recipe({ source: "https://przepisy.example.pl/owsianka" }));
    const steps = (toRecipeInput(parsed) as { steps: string }).steps;

    expect(renderRecipePreview(preview(FULL_LINES, { steps }))).toContain(
      "Kroki:\nWymieszać.\nUsmażyć.\nŹródło: https://przepisy.example.pl/owsianka\n\nMakro łącznie",
    );
  });

  it("flags a new ingredient and leaves it out of the macros", () => {
    const text = renderRecipePreview(
      preview([known("mąka pszenna", 100, "g"), { name: "cynamon", quantity: 1, unit: "tsp", isNew: true }]),
    );

    expect(text).toContain("- 1 łyżeczka cynamon (nowy składnik)");
    expect(text).toContain("Nie wliczono do makro: cynamon (nowy składnik, brak wartości odżywczych).");
    expect(text).toContain("Makro łącznie: 364 kcal");
  });

  it("explains a catalog ingredient without nutrition values and one without a conversion", () => {
    const text = renderRecipePreview(
      preview([known("jajko", 2, "piece"), known("przyprawa domowa", 1, "tsp"), known("mąka pszenna", 1, "piece")]),
    );

    expect(text).toContain(
      "Nie wliczono do makro: przyprawa domowa (brak wartości odżywczych), mąka pszenna (brak przelicznika dla tej jednostki).",
    );
    expect(text).toContain("Makro łącznie: 172 kcal");
  });

  it("says the macros cannot be computed when no line can be counted", () => {
    const text = renderRecipePreview(preview([{ name: "cynamon", quantity: 1, unit: "tsp", isNew: true }]));

    expect(text).toContain("Makro: nie da się wyliczyć.");
    expect(text).not.toContain("Makro łącznie");
  });

  it("warns about a recipe with the same name, after everything else", () => {
    const text = renderRecipePreview(preview(FULL_LINES, { duplicateName: true }));

    expect(text.endsWith("\n\nMasz już przepis o tej nazwie.")).toBe(true);
    expect(renderRecipePreview(preview(FULL_LINES))).not.toContain("Masz już");
  });

  it("writes quantities the way the list does: kg and l as they are, spoons declined", () => {
    const text = renderRecipePreview(
      preview([
        known("mąka pszenna", 1.5, "kg"),
        known("mleko 2%", 2, "l"),
        known("cukier", 2, "tsp"),
        known("cukier", 0.5, "cup"),
      ]),
    );

    expect(text).toContain("- 1,5 kg mąka pszenna\n- 2 l mleko 2%\n- 2 łyżeczki cukier\n- 0,5 szklanki cukier");
  });
});

describe("dropNutritionForFilledIngredients", () => {
  const VALUES: NutritionValues = { kcal: 160, protein: 2, fat: 14.7, carbs: 8.5 };
  const options: IngredientOption[] = [
    { id: "1", name: "awokado", hasNutrition: true },
    { id: "2", name: "przyprawa domowa", hasNutrition: false },
  ];

  function recipeOf(...lines: { newName: string; nutrition?: NutritionValues }[]): RecipeInput {
    return {
      name: "Sałatka",
      servings: 1,
      steps: "",
      ingredients: lines.map((line) => ({ ...line, quantity: 1, unit: "g" as const })),
    };
  }

  it("removes the values of a line whose ingredient is in the catalog with values", () => {
    const result = dropNutritionForFilledIngredients(recipeOf({ newName: "awokado", nutrition: VALUES }), options);

    expect(result.ingredients[0]).toEqual({ newName: "awokado", quantity: 1, unit: "g" });
    expect(result.ingredients[0]).not.toHaveProperty("nutrition");
  });

  it("compares names without regard to letter case or outer spaces", () => {
    const result = dropNutritionForFilledIngredients(
      recipeOf({ newName: "AWOKADO", nutrition: VALUES }, { newName: "  Awokado ", nutrition: VALUES }),
      [{ id: "1", name: " Awokado", hasNutrition: true }],
    );

    expect(result.ingredients.map((line) => "nutrition" in line)).toEqual([false, false]);
  });

  it("keeps the values of a new ingredient and of a catalog ingredient that has none", () => {
    const recipe = recipeOf(
      { newName: "kardamon", nutrition: VALUES },
      { newName: "przyprawa domowa", nutrition: VALUES },
    );

    expect(dropNutritionForFilledIngredients(recipe, options)).toEqual(recipe);
  });

  it("leaves lines without values, and the rest of the recipe, as they are", () => {
    const recipe = recipeOf({ newName: "awokado" }, { newName: "kardamon", nutrition: VALUES });

    const result = dropNutritionForFilledIngredients(recipe, options);

    expect(result).toEqual(recipe);
    expect(result).not.toBe(recipe);
  });

  it("does not change the recipe it was given", () => {
    const recipe = recipeOf({ newName: "awokado", nutrition: VALUES });

    dropNutritionForFilledIngredients(recipe, options);

    expect(recipe.ingredients[0].nutrition).toEqual(VALUES);
  });

  it("does nothing for an empty catalog", () => {
    const recipe = recipeOf({ newName: "awokado", nutrition: VALUES });

    expect(dropNutritionForFilledIngredients(recipe, [])).toEqual(recipe);
  });
});

describe("renderRecipePreview with estimated values", () => {
  const ESTIMATE: NutritionValues = { kcal: 160, protein: 2, fat: 14.7, carbs: 8.5 };
  const ANNOTATION = "(przybliżone makro z wyszukiwania w sieci: 160 kcal, B 2 g, T 14.7 g, W 8.5 g na 100 g)";

  /** A catalog with the estimate counted for a new ingredient, the way `summarizeAddRecipe` builds it. */
  function previewWithNew(lines: PreviewLine[], counted: { name: string; quantity: number; unit: MeasureUnit }[]) {
    const catalogWithNew = seedCatalog();
    catalogWithNew.ingredients.set("new:kardamon", {
      id: "new:kardamon",
      name: "kardamon",
      nutritionPer100g: ESTIMATE,
      conversions: {},
    });
    const quantityLines = counted.map((line) => ({
      ingredientId: line.name === "kardamon" ? "new:kardamon" : seedId(line.name),
      quantity: line.quantity,
      unit: line.unit,
    }));
    return preview(lines, { nutrition: summarizeRecipe(quantityLines, 2, catalogWithNew) });
  }

  it("annotates a new ingredient's line, counts it in the macros and does not list it as left out", () => {
    const lines: PreviewLine[] = [
      known("mąka pszenna", 100, "g"),
      { name: "kardamon", quantity: 50, unit: "g", isNew: true, estimate: ESTIMATE },
    ];

    const text = renderRecipePreview(
      previewWithNew(lines, [
        { name: "mąka pszenna", quantity: 100, unit: "g" },
        { name: "kardamon", quantity: 50, unit: "g" },
      ]),
    );

    expect(text).toContain(`- 50 g kardamon (nowy składnik) ${ANNOTATION}`);
    expect(text).toContain("- 100 g mąka pszenna\n");
    // 100 g mąki (364 kcal) + 50 g of the estimate (80 kcal).
    expect(text).toContain("Makro łącznie: 444 kcal");
    expect(text).not.toContain("Nie wliczono do makro");
  });

  it("still lists an estimated ingredient whose unit cannot be turned into grams, with the conversion reason", () => {
    const lines: PreviewLine[] = [
      known("mąka pszenna", 100, "g"),
      { name: "kardamon", quantity: 1, unit: "piece", isNew: true, estimate: ESTIMATE },
    ];

    const text = renderRecipePreview(
      previewWithNew(lines, [
        { name: "mąka pszenna", quantity: 100, unit: "g" },
        { name: "kardamon", quantity: 1, unit: "piece" },
      ]),
    );

    expect(text).toContain(`- 1 szt. kardamon (nowy składnik) ${ANNOTATION}`);
    expect(text).toContain("Nie wliczono do makro: kardamon (brak przelicznika dla tej jednostki).");
    expect(text).not.toContain("nowy składnik, brak wartości odżywczych");
    expect(text).toContain("Makro łącznie: 364 kcal");
  });

  it("annotates a catalog ingredient that got values and counts it", () => {
    const withValues = seedCatalog();
    const spice = withValues.ingredients.get(seedId("przyprawa domowa"));
    if (spice) {
      spice.nutritionPer100g = ESTIMATE;
    }
    const lines: PreviewLine[] = [
      known("jajko", 2, "piece"),
      { ...known("przyprawa domowa", 10, "g"), estimate: ESTIMATE },
    ];
    const counted = lines.map((line) => ({
      ingredientId: seedId(line.name),
      quantity: line.quantity,
      unit: line.unit,
    }));

    const text = renderRecipePreview(preview(lines, { nutrition: summarizeRecipe(counted, 2, withValues) }));

    expect(text).toContain(`- 10 g przyprawa domowa ${ANNOTATION}\n`);
    expect(text).not.toContain("przyprawa domowa (nowy składnik)");
    expect(text).not.toContain("Nie wliczono");
    // 2 jajka (171,6 kcal) + 10 g of the estimate (16 kcal).
    expect(text).toContain("Makro łącznie: 188 kcal");
  });

  it("keeps a new ingredient without an estimate flagged and left out, next to one with an estimate", () => {
    const lines: PreviewLine[] = [
      { name: "cynamon", quantity: 1, unit: "tsp", isNew: true },
      { name: "kardamon", quantity: 50, unit: "g", isNew: true, estimate: ESTIMATE },
    ];

    const text = renderRecipePreview(previewWithNew(lines, [{ name: "kardamon", quantity: 50, unit: "g" }]));

    expect(text).toContain("- 1 łyżeczka cynamon (nowy składnik)\n");
    expect(text).toContain("Nie wliczono do makro: cynamon (nowy składnik, brak wartości odżywczych).");
    expect(text).toContain("Makro łącznie: 80 kcal");
  });
});

describe("addRecipeAction", () => {
  // Sentinel: the model reads this description, so its key sentences must not be dropped by accident.
  it("tells the model to check names with find_ingredients and to take nutrition only from calculate_ingredient_macros", () => {
    expect(addRecipeAction.description).toContain("find_ingredients");
    expect(addRecipeAction.description).toContain("nutrition");
    expect(addRecipeAction.description).toContain("wyłącznie z wyniku narzędzia calculate_ingredient_macros");
    expect(addRecipeAction.description).toContain(
      "bez nich składnik spoza katalogu zapisze się bez wartości odżywczych",
    );
  });

  it("asks for the card's text in the proposal's result, so the model's reply agrees with the new-ingredient flags", () => {
    expect(addRecipeAction.summaryForModel).toBe(true);
  });
});

describe("servingsLabel", () => {
  it.each([
    [1, "1 porcja"],
    [2, "2 porcje"],
    [5, "5 porcji"],
    [12, "12 porcji"],
    [22, "22 porcje"],
    [50, "50 porcji"],
  ])("%i → %s", (servings, label) => {
    expect(servingsLabel(servings)).toBe(label);
  });
});

describe("recipeSavedMessage", () => {
  it("quotes kcal per serving when the macros are complete", () => {
    expect(recipeSavedMessage("Owsianka", preview(FULL_LINES).nutrition)).toBe(
      "Dodano przepis „Owsianka” (318 kcal na porcję).",
    );
  });

  it("does not quote kcal when the macros are incomplete", () => {
    const incomplete = preview([known("mąka pszenna", 100, "g"), known("przyprawa domowa", 1, "tsp")]).nutrition;

    expect(recipeSavedMessage("Owsianka", incomplete)).toBe(
      "Dodano przepis „Owsianka”. Makro jest niepełne — nie wszystkie składniki mają wartości odżywcze w katalogu.",
    );
  });

  it("is just the confirmation when the recipe could not be read back", () => {
    expect(recipeSavedMessage("Owsianka", null)).toBe("Dodano przepis „Owsianka”.");
  });

  it("names the ingredients whose saved values are approximate, after any of the three messages", () => {
    const note =
      "Makro składników: awokado, kardamon to wartości przybliżone z wyszukiwania w sieci — sprawdź je na stronie przepisu.";
    const estimated = ["awokado", "kardamon"];
    const incomplete = preview([known("mąka pszenna", 100, "g"), known("przyprawa domowa", 1, "tsp")]).nutrition;

    expect(recipeSavedMessage("Owsianka", preview(FULL_LINES).nutrition, estimated)).toBe(
      `Dodano przepis „Owsianka” (318 kcal na porcję). ${note}`,
    );
    expect(recipeSavedMessage("Owsianka", incomplete, estimated)).toBe(
      `Dodano przepis „Owsianka”. Makro jest niepełne — nie wszystkie składniki mają wartości odżywcze w katalogu. ${note}`,
    );
    expect(recipeSavedMessage("Owsianka", null, estimated)).toBe(`Dodano przepis „Owsianka”. ${note}`);
  });

  it("adds nothing without estimated ingredients", () => {
    expect(recipeSavedMessage("Owsianka", preview(FULL_LINES).nutrition, [])).toBe(
      "Dodano przepis „Owsianka” (318 kcal na porcję).",
    );
  });
});
