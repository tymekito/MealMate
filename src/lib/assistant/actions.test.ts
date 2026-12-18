import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  ReadToolError,
  findReadToolIn,
  toReadTools,
  toTools,
  type AssistantAction,
  type AssistantReadTool,
} from "@/lib/assistant/actions";
import { assistantActions, assistantReadTools } from "@/lib/assistant/registry";

const addItem: AssistantAction<{ name: string; quantity?: number }> = {
  name: "add_shopping_item",
  description: "Dodaje produkt do listy zakupów.",
  inputSchema: z.object({ name: z.string(), quantity: z.number().optional() }),
  summarize: (input) => `Dodaj ${input.name}`,
  execute: () => Promise.resolve({ message: "Dodano." }),
};

describe("toTools", () => {
  it("derives a closed JSON Schema and marks the tool strict", () => {
    const [tool] = toTools([addItem]);

    expect(tool).toEqual({
      name: "add_shopping_item",
      description: "Dodaje produkt do listy zakupów.",
      input_schema: {
        type: "object",
        properties: { name: { type: "string" }, quantity: { type: "number" } },
        required: ["name"],
        additionalProperties: false,
      },
      strict: true,
    });
  });

  it("returns an empty list for an empty action list", () => {
    expect(toTools([])).toEqual([]);
  });
});

describe("assistantActions", () => {
  it("exposes add_recipe, create_shopping_list and add_meal_to_plan as strict tools", () => {
    expect(toTools(assistantActions)).toEqual([
      expect.objectContaining({ name: "add_recipe", strict: true }),
      expect.objectContaining({ name: "create_shopping_list", strict: true }),
      expect.objectContaining({ name: "add_meal_to_plan", strict: true }),
    ]);
  });
});

const readPage: AssistantReadTool<{ url: string; choice?: number }> = {
  name: "read_page",
  description: "Odczytuje stronę.",
  inputSchema: z.object({ url: z.string(), choice: z.number().optional() }),
  run: (input) => Promise.resolve(`Treść ${input.url}`),
};

describe("toReadTools", () => {
  it("derives a closed JSON Schema and marks the read tool strict, like an action", () => {
    const [tool] = toReadTools([readPage]);

    expect(tool).toEqual({
      name: "read_page",
      description: "Odczytuje stronę.",
      input_schema: {
        type: "object",
        properties: { url: { type: "string" }, choice: { type: "number" } },
        required: ["url"],
        additionalProperties: false,
      },
      strict: true,
    });
  });

  it("returns an empty list for an empty tool list", () => {
    expect(toReadTools([])).toEqual([]);
  });

  it("closes the object even when the zod schema is loose", () => {
    const loose: AssistantReadTool = { ...readPage, inputSchema: z.looseObject({ url: z.string() }) };

    expect(toReadTools([loose])[0]).toMatchObject({ input_schema: { additionalProperties: false } });
  });
});

describe("findReadToolIn", () => {
  it("finds a read tool by name", () => {
    expect(findReadToolIn([readPage as AssistantReadTool], "read_page")).toBe(readPage);
    expect(findReadToolIn([readPage as AssistantReadTool], "add_recipe")).toBeUndefined();
  });
});

describe("ReadToolError", () => {
  it("is an Error with the message and its own name", () => {
    const error = new ReadToolError("Nie można odczytać.");

    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe("Nie można odczytać.");
    expect(error.name).toBe("ReadToolError");
  });
});

describe("assistantReadTools", () => {
  it("exposes read_recipe_page, find_ingredients and calculate_ingredient_macros as strict tools", () => {
    expect(toReadTools(assistantReadTools)).toEqual([
      expect.objectContaining({ name: "read_recipe_page", strict: true }),
      expect.objectContaining({ name: "find_ingredients", strict: true }),
      expect.objectContaining({ name: "calculate_ingredient_macros", strict: true }),
    ]);
  });
});
