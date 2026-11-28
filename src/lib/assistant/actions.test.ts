import { describe, expect, it } from "vitest";
import { z } from "zod";
import { toTools, type AssistantAction } from "@/lib/assistant/actions";
import { assistantActions } from "@/lib/assistant/registry";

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
