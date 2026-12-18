import { describe, expect, it, vi } from "vitest";
import { toReadTools, type ReadToolContext } from "@/lib/assistant/actions";
import { createFindIngredientsTool, findIngredientsTool, MAX_NAMES } from "@/lib/assistant/find-ingredients";
import type { IngredientOption } from "@/lib/services/recipe-form";

function ingredient(id: string, name: string, hasNutrition = true): IngredientOption {
  return { id, name, hasNutrition };
}

const CATALOG = [
  ingredient("1", "mąka pszenna"),
  ingredient("2", "mleko 2%"),
  ingredient("3", "ser biały"),
  ingredient("4", "ser feta"),
  ingredient("5", "ser żółty"),
  ingredient("6", "jajko"),
];

const ctx = { supabase: {}, userId: "user-1", memberUrls: [] } as unknown as ReadToolContext;

function setup(catalog: IngredientOption[] | Error = CATALOG) {
  const listIngredientOptions = vi.fn((_ctx: ReadToolContext) =>
    catalog instanceof Error ? Promise.reject(catalog) : Promise.resolve(catalog),
  );
  const tool = createFindIngredientsTool({ listIngredientOptions });
  return { tool, listIngredientOptions };
}

describe("find_ingredients", () => {
  it("names the catalog entry for a phrase that fits exactly one", async () => {
    const { tool } = setup();

    expect(await tool.run({ names: ["mąka"] }, ctx)).toBe("mąka → w katalogu: „mąka pszenna” — użyj tej nazwy");
  });

  it("lists the candidates of a phrase that fits several and tells the model to ask", async () => {
    const { tool } = setup();

    expect(await tool.run({ names: ["ser"] }, ctx)).toBe(
      "ser → pasuje kilka: ser biały, ser feta, ser żółty — zapytaj użytkownika, którego użyć; nie wybieraj sam",
    );
  });

  it('never says "użyj tej nazwy" for a more specific phrase than the catalog name inside it', async () => {
    const { tool } = setup([ingredient("1", "masło"), ingredient("2", "ser")]);

    const result = await tool.run({ names: ["masło orzechowe", "serek wiejski"] }, ctx);

    expect(result.split("\n")).toEqual([
      "masło orzechowe → podobne w katalogu: „masło” — zapytaj użytkownika, czy chodzi o któryś z nich; jeśli nie, zapisze się jako nowy składnik — jego makro policzy narzędzie calculate_ingredient_macros (po tym, jak użytkownik potwierdzi nowy składnik)",
      "serek wiejski → brak w katalogu — zostanie zapisany jako nowy składnik; jego makro policz narzędziem calculate_ingredient_macros",
    ]);
  });

  it("sends a phrase missing from the catalog to calculate_ingredient_macros instead of promising no values", async () => {
    const { tool } = setup();

    const line = await tool.run({ names: ["kardamon"] }, ctx);

    expect(line).toBe(
      "kardamon → brak w katalogu — zostanie zapisany jako nowy składnik; jego makro policz narzędziem calculate_ingredient_macros",
    );
    expect(line).not.toContain("bez wartości odżywczych");
  });

  it("tells the model a catalog ingredient without nutrition values needs its macros counted, and leaves one with values alone", async () => {
    const { tool } = setup([ingredient("1", "przyprawa domowa", false), ingredient("2", "jajko")]);

    const result = await tool.run({ names: ["przyprawa domowa", "jajko"] }, ctx);

    expect(result.split("\n")).toEqual([
      "przyprawa domowa → w katalogu: „przyprawa domowa” (bez wartości odżywczych) — użyj tej nazwy i policz makro narzędziem calculate_ingredient_macros",
      "jajko → w katalogu: „jajko” — użyj tej nazwy",
    ]);
  });

  it("answers one line per name, in the order given, with the phrases trimmed", async () => {
    const { tool } = setup();

    const result = await tool.run({ names: ["  jajko ", "kardamon", "mąka pszenna typ 450", "ser"] }, ctx);

    expect(result.split("\n")).toEqual([
      "jajko → w katalogu: „jajko” — użyj tej nazwy",
      "kardamon → brak w katalogu — zostanie zapisany jako nowy składnik; jego makro policz narzędziem calculate_ingredient_macros",
      "mąka pszenna typ 450 → podobne w katalogu: „mąka pszenna” — zapytaj użytkownika, czy chodzi o któryś z nich; jeśli nie, zapisze się jako nowy składnik — jego makro policzy narzędzie calculate_ingredient_macros (po tym, jak użytkownik potwierdzi nowy składnik)",
      "ser → pasuje kilka: ser biały, ser feta, ser żółty — zapytaj użytkownika, którego użyć; nie wybieraj sam",
    ]);
  });

  it("lists at most 8 candidates and says how many more there are", async () => {
    const cheeses = Array.from({ length: 11 }, (_, index) =>
      ingredient(String(index), `ser ${String.fromCharCode(97 + index)}`),
    );
    const { tool } = setup(cheeses);

    const result = await tool.run({ names: ["ser"] }, ctx);

    expect(result).toBe(
      "ser → pasuje kilka: ser a, ser b, ser c, ser d, ser e, ser f, ser g, ser h (i 3 innych) — zapytaj użytkownika, którego użyć; nie wybieraj sam",
    );
  });

  it("loads the catalog once per call, with the tool's context", async () => {
    const { tool, listIngredientOptions } = setup();

    await tool.run({ names: ["jajko", "mąka", "ser"] }, ctx);

    expect(listIngredientOptions).toHaveBeenCalledOnce();
    expect(listIngredientOptions).toHaveBeenCalledWith(ctx);
  });

  it("lets a catalog load failure through unchanged, for the loop to log with its cause", async () => {
    const failure = new Error("db down");
    const { tool } = setup(failure);

    await expect(tool.run({ names: ["jajko"] }, ctx)).rejects.toBe(failure);
  });

  it("names the catalog failure for the model in its failureMessage", () => {
    const { tool } = setup();

    expect(tool.failureMessage).toBe("Nie udało się sprawdzić katalogu składników. Spróbuj ponownie.");
  });
});

describe("the find_ingredients definition", () => {
  const [definition] = toReadTools([findIngredientsTool]);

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

  it("is a strict, closed tool with the names array required", () => {
    expect(definition).toMatchObject({
      name: "find_ingredients",
      strict: true,
      input_schema: {
        type: "object",
        additionalProperties: false,
        required: ["names"],
        properties: { names: { type: "array", items: { type: "string" } } },
      },
    });
  });

  it("uses only the JSON Schema keywords strict tools are sure to accept, and no limit keywords", () => {
    const allowed = new Set(["type", "properties", "required", "items", "description", "additionalProperties"]);

    const unsupported = [...keywordsOf(definition.input_schema)].filter((keyword) => !allowed.has(keyword));

    expect(unsupported).toEqual([]);
  });

  it("describes the tool in Polish as read-only, to be called once before add_recipe, with names used verbatim", () => {
    expect(definition.description).toContain("Niczego nie zapisuje");
    expect(definition.description).toContain("przed add_recipe");
    expect(definition.description).toContain("ze wszystkimi składnikami przepisu naraz");
    expect(definition.description).toContain("dosłownie");
    expect(definition.description).toContain("calculate_ingredient_macros");
  });

  it("enforces the limits of the names in the refinement", () => {
    const schema = findIngredientsTool.inputSchema;
    const names = (count: number) => Array.from({ length: count }, (_, index) => `składnik ${String(index)}`);

    expect(schema.safeParse({ names: ["mąka"] }).success).toBe(true);
    expect(schema.safeParse({ names: names(MAX_NAMES) }).success).toBe(true);
    expect(schema.safeParse({ names: [] }).success).toBe(false);
    expect(schema.safeParse({ names: names(MAX_NAMES + 1) }).success).toBe(false);
    expect(schema.safeParse({ names: ["mąka", ""] }).success).toBe(false);
    expect(schema.safeParse({ names: ["mąka", "   "] }).success).toBe(false);
    expect(schema.safeParse({}).success).toBe(false);
    expect(schema.safeParse({ names: ["mąka"], extra: true }).success).toBe(false);
  });
});
