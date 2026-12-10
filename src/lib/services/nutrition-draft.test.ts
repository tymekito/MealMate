import { describe, expect, it } from "vitest";
import {
  EMPTY_NUTRITION_DRAFT,
  derivedColumnText,
  hasNutritionText,
  nutritionFieldTexts,
  nutritionFillState,
  per100gTextAfterEdit,
} from "@/lib/services/nutrition-draft";

describe("nutritionFillState / hasNutritionText", () => {
  it("is empty without any text, whitespace included", () => {
    expect(nutritionFillState(EMPTY_NUTRITION_DRAFT)).toBe("empty");
    expect(nutritionFillState({ kcal: " ", protein: "", fat: "  ", carbs: "" })).toBe("empty");
    expect(hasNutritionText(EMPTY_NUTRITION_DRAFT)).toBe(false);
  });

  it("is partial while at least one but not all four values have text", () => {
    expect(nutritionFillState({ kcal: "155", protein: "", fat: "", carbs: "" })).toBe("partial");
    expect(nutritionFillState({ kcal: "155", protein: "1,6", fat: "0", carbs: " " })).toBe("partial");
    expect(hasNutritionText({ kcal: "", protein: "", fat: "", carbs: "1" })).toBe(true);
  });

  it("is full with all four values, zero included", () => {
    expect(nutritionFillState({ kcal: "0", protein: "0", fat: "0", carbs: "0" })).toBe("full");
  });
});

describe("derivedColumnText", () => {
  it("derives per 1 kg from per 100 g: x10, kcal whole, macros one decimal", () => {
    expect(derivedColumnText("kcal", "per100g", "155")).toBe("1550"); // 155 * 10
    expect(derivedColumnText("protein", "per100g", "1,6")).toBe("16"); // 1.6 * 10 = 16 (comma accepted)
    expect(derivedColumnText("carbs", "per100g", "3.45")).toBe("34.5"); // 34.5 exactly: 3.45 * 10
  });

  it("derives per 100 g from per 1 kg: /10 half up, kcal whole, macros one decimal", () => {
    expect(derivedColumnText("kcal", "perKg", "1555")).toBe("156"); // 155.5 -> 156 (half up)
    expect(derivedColumnText("kcal", "perKg", "1554")).toBe("155"); // 155.4 -> 155
    expect(derivedColumnText("protein", "perKg", "345")).toBe("34.5"); // 345 / 10
    expect(derivedColumnText("fat", "perKg", "34,55")).toBe("3.5"); // 3.455 -> 3.5 (one decimal, half up)
  });

  it("gives an empty text for empty or not-a-number input", () => {
    expect(derivedColumnText("kcal", "per100g", "")).toBe("");
    expect(derivedColumnText("protein", "perKg", "abc")).toBe("");
    expect(derivedColumnText("protein", "perKg", "1,2,3")).toBe("");
  });
});

describe("per100gTextAfterEdit", () => {
  it("stores the per-100 g column exactly as typed", () => {
    expect(per100gTextAfterEdit("protein", "per100g", "1,")).toBe("1,");
    expect(per100gTextAfterEdit("kcal", "per100g", "abc")).toBe("abc");
  });

  it("converts the per-1 kg column to per 100 g", () => {
    expect(per100gTextAfterEdit("kcal", "perKg", "1550")).toBe("155"); // 1550 / 10
    expect(per100gTextAfterEdit("carbs", "perKg", "345")).toBe("34.5"); // 345 / 10
  });

  it("clears on empty and keeps a not-a-number text so the validation can name it", () => {
    expect(per100gTextAfterEdit("fat", "perKg", "  ")).toBe("");
    expect(per100gTextAfterEdit("fat", "perKg", "abc")).toBe("abc");
  });
});

describe("nutritionFieldTexts", () => {
  it("derives the per-1 kg column from the stored value when nothing is being edited", () => {
    expect(nutritionFieldTexts("kcal", "155", null)).toEqual({ per100g: "155", perKg: "1550" });
    expect(nutritionFieldTexts("kcal", "", null)).toEqual({ per100g: "", perKg: "" });
  });

  it("keeps the edited column as typed and derives the other one from it", () => {
    // typing "34," in the per-1 kg column of protein: "34," is not a number yet, so per 100 g is empty
    expect(nutritionFieldTexts("protein", "", { field: "protein", column: "perKg", text: "34," })).toEqual({
      per100g: "",
      perKg: "34,",
    });
    // "345" per kg -> 34.5 per 100 g
    expect(nutritionFieldTexts("protein", "34.5", { field: "protein", column: "perKg", text: "345" })).toEqual({
      per100g: "34.5",
      perKg: "345",
    });
    // "1,6" per 100 g stays "1,6" while typing; per kg = 16
    expect(nutritionFieldTexts("protein", "1,6", { field: "protein", column: "per100g", text: "1,6" })).toEqual({
      per100g: "1,6",
      perKg: "16",
    });
  });

  it("ignores an edit that belongs to another field", () => {
    expect(nutritionFieldTexts("fat", "2", { field: "kcal", column: "perKg", text: "99" })).toEqual({
      per100g: "2",
      perKg: "20",
    });
  });
});
