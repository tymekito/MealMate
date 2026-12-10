import { describe, expect, it } from "vitest";
import {
  ingredientNutritionSchema,
  parseNutritionText,
  per100gToPerKg,
  perKgToPer100g,
  roundNutritionValue,
  sameNutrition,
} from "@/lib/services/ingredient-nutrition";

/** Default zod messages are English; none of them may reach the member. */
const ENGLISH_DEFAULT = /^(Invalid|Too (small|big)|Expected|Required|Unrecognized)/;

const valid = { kcal: 250, protein: 10, fat: 20.5, carbs: 30 };

describe("roundNutritionValue", () => {
  it("rounds protein / fat / carbs half up to one decimal", () => {
    // 1.55 is exactly half between 1.5 and 1.6; the half goes up.
    expect(roundNutritionValue("protein", 1.55)).toBe(1.6);
    expect(roundNutritionValue("fat", 1.54)).toBe(1.5);
    // 1.05 is not exactly representable in binary (a float-based toFixed(1) gives 1.1 only by luck); the half still goes up.
    expect(roundNutritionValue("carbs", 1.05)).toBe(1.1);
    expect(roundNutritionValue("carbs", 0.04)).toBe(0);
  });

  it("rounds kcal half up to a whole number", () => {
    expect(roundNutritionValue("kcal", 155.5)).toBe(156);
    expect(roundNutritionValue("kcal", 155.49)).toBe(155);
    expect(roundNutritionValue("kcal", 0)).toBe(0);
  });
});

describe("per100gToPerKg", () => {
  it("multiplies by 10: kcal whole, macros with one decimal", () => {
    expect(per100gToPerKg("kcal", 155)).toBe(1550);
    expect(per100gToPerKg("protein", 1.6)).toBe(16);
    expect(per100gToPerKg("fat", 20.5)).toBe(205);
  });

  it("rounds a value with more decimals than the form shows (1.55 g -> 15.5 g, 1.555 g -> 15.6 g)", () => {
    expect(per100gToPerKg("protein", 1.55)).toBe(15.5);
    expect(per100gToPerKg("protein", 1.555)).toBe(15.6);
  });
});

describe("perKgToPer100g", () => {
  it("divides by 10: kcal whole, macros with one decimal, half up", () => {
    // 1555 kcal/kg = 155.5 kcal/100 g -> 156
    expect(perKgToPer100g("kcal", 1555)).toBe(156);
    expect(perKgToPer100g("kcal", 1554)).toBe(155);
    // 15.5 g/kg = 1.55 g/100 g -> 1.6; 15.4 g/kg = 1.54 g/100 g -> 1.5
    expect(perKgToPer100g("protein", 15.5)).toBe(1.6);
    expect(perKgToPer100g("fat", 15.4)).toBe(1.5);
    expect(perKgToPer100g("carbs", 205)).toBe(20.5);
  });

  it("goes 15.5 g/kg -> 1.6 g/100 g and back to 16 g/kg (the round trip is not exact, 100 g is the source of truth)", () => {
    const per100g = perKgToPer100g("protein", 15.5);

    expect(per100g).toBe(1.6);
    expect(per100gToPerKg("protein", per100g)).toBe(16);
  });
});

describe("parseNutritionText", () => {
  it("reads a Polish comma and a dot, trimmed", () => {
    expect(parseNutritionText("1,5")).toBe(1.5);
    expect(parseNutritionText(" 1.5 ")).toBe(1.5);
    expect(parseNutritionText("250")).toBe(250);
    expect(parseNutritionText("0")).toBe(0);
  });

  it("gives null for empty, whitespace-only and non-numeric text", () => {
    expect(parseNutritionText("")).toBeNull();
    expect(parseNutritionText("   ")).toBeNull();
    expect(parseNutritionText("abc")).toBeNull();
    expect(parseNutritionText("1,2,3")).toBeNull();
    expect(parseNutritionText("1e3")).toBeNull();
    expect(parseNutritionText("1,")).toBeNull();
  });
});

describe("ingredientNutritionSchema", () => {
  function errors(input: Record<string, unknown>): Record<string, string> {
    const result = ingredientNutritionSchema.safeParse({ ...valid, ...input });
    expect(result.success).toBe(false);
    const byPath: Record<string, string> = {};
    for (const issue of result.error?.issues ?? []) {
      expect(issue.message).not.toMatch(ENGLISH_DEFAULT);
      byPath[issue.path.join(".")] ??= issue.message;
    }
    return byPath;
  }

  it("accepts JSON numbers and numeric strings with a dot", () => {
    expect(ingredientNutritionSchema.parse(valid)).toEqual(valid);
    expect(ingredientNutritionSchema.parse({ kcal: "250", protein: "10", fat: " 20.5 ", carbs: "30" })).toEqual(valid);
  });

  it("accepts the limits: kcal 0 and 900, each macro 0 and 100 (when the sum allows)", () => {
    expect(ingredientNutritionSchema.parse({ kcal: 0, protein: 0, fat: 0, carbs: 0 }).kcal).toBe(0);
    expect(ingredientNutritionSchema.parse({ kcal: 900, protein: 100, fat: 0, carbs: 0 }).protein).toBe(100);
  });

  it("rejects kcal with a fraction, below 0 and above 900", () => {
    expect(errors({ kcal: 155.5 })).toEqual({ kcal: "Kalorie muszą być liczbą całkowitą." });
    expect(errors({ kcal: "155.5" })).toEqual({ kcal: "Kalorie muszą być liczbą całkowitą." });
    expect(errors({ kcal: -1 })).toEqual({ kcal: "Kalorie muszą wynosić od 0 do 900 kcal na 100 g." });
    expect(errors({ kcal: 901 })).toEqual({ kcal: "Kalorie muszą wynosić od 0 do 900 kcal na 100 g." });
  });

  it("rejects a macro below 0 and above 100", () => {
    expect(errors({ protein: -0.1 })).toEqual({ protein: "Białko musi wynosić od 0 do 100 g na 100 g." });
    expect(errors({ fat: 100.1 })).toEqual({ fat: "Tłuszcz musi wynosić od 0 do 100 g na 100 g." });
    expect(errors({ carbs: 101 })).toEqual({ carbs: "Węglowodany muszą wynosić od 0 do 100 g na 100 g." });
  });

  it("rounds protein, fat and carbs to one decimal, half up; kcal is never rounded (a fraction is refused)", () => {
    // 1.55 -> 1.6 and 1.54 -> 1.5 (half up on the exact decimal); 20.04 -> 20; 0.05 -> 0.1.
    const parsed = ingredientNutritionSchema.parse({ kcal: 100, protein: 1.55, fat: 1.54, carbs: "20.04" });
    expect(parsed).toEqual({ kcal: 100, protein: 1.6, fat: 1.5, carbs: 20 });
    expect(ingredientNutritionSchema.parse({ kcal: 0, protein: 0.05, fat: 0, carbs: 0 }).protein).toBe(0.1);
    expect(errors({ kcal: 100.04 })).toEqual({ kcal: "Kalorie muszą być liczbą całkowitą." });
  });

  it("checks the range on the value as sent, before rounding: -0.04 and 100.04 are refused", () => {
    // Rounding would turn -0.04 into 0 and 100.04 into 100; the member typed an out-of-range number, so say so.
    expect(errors({ protein: -0.04 })).toEqual({ protein: "Białko musi wynosić od 0 do 100 g na 100 g." });
    expect(errors({ fat: 100.04 })).toEqual({ fat: "Tłuszcz musi wynosić od 0 do 100 g na 100 g." });
  });

  it("applies the macro sum rule to the rounded values, so it agrees with the database's exact sum", () => {
    // Review finding F1. 50.0000004 + 50.0000004 + 0.9999999 = 101.0000007 exactly: the database would refuse it
    // as sent. Rounded first (50 + 50 + 1 = 101), it is accepted AND stored as 101, which the database accepts.
    const accepted = ingredientNutritionSchema.parse({
      kcal: 400,
      protein: 50.0000004,
      fat: 50.0000004,
      carbs: 0.9999999,
    });
    expect(accepted).toEqual({ kcal: 400, protein: 50, fat: 50, carbs: 1 });
    expect(accepted.protein + accepted.fat + accepted.carbs).toBeLessThanOrEqual(101);
    // The reverse: 33.6666665 x 3 = 100.9999995 exactly (the database would accept it as sent), but each rounds to
    // 33.7 and the rounded sum 101.1 is over the limit, so it is refused instead of being stored as 101.1.
    expect(errors({ protein: 33.6666665, fat: 33.6666665, carbs: 33.6666665 })).toEqual({
      "": "Białko, tłuszcz i węglowodany razem nie mogą przekraczać 101 g na 100 g.",
    });
  });

  it("accepts protein + fat + carbs = 101 and rejects 101.1", () => {
    // 50.5 + 25.3 + 25.2 = 101.0, which in floating point is not exactly 101.
    expect(ingredientNutritionSchema.safeParse({ kcal: 400, protein: 50.5, fat: 25.3, carbs: 25.2 }).success).toBe(
      true,
    );
    expect(ingredientNutritionSchema.safeParse({ kcal: 400, protein: 50, fat: 50, carbs: 1 }).success).toBe(true);
    expect(errors({ protein: 50, fat: 50, carbs: 1.1 })).toEqual({
      "": "Białko, tłuszcz i węglowodany razem nie mogą przekraczać 101 g na 100 g.",
    });
  });

  it("reports empty and whitespace-only strings and missing keys as missing values", () => {
    expect(errors({ kcal: "" })).toEqual({ kcal: "Podaj kalorie." });
    expect(errors({ protein: "   " })).toEqual({ protein: "Podaj białko." });
    expect(errors({ fat: undefined })).toEqual({ fat: "Podaj tłuszcz." });
    expect(errors({ carbs: null })).toEqual({ carbs: "Węglowodany muszą być liczbą." });
  });

  it("rejects text that is not a number, a decimal comma included (the client turns it into a dot)", () => {
    expect(errors({ kcal: "abc" })).toEqual({ kcal: "Kalorie muszą być liczbą." });
    expect(errors({ protein: "1,5" })).toEqual({ protein: "Białko musi być liczbą." });
    expect(errors({ fat: Number.NaN })).toEqual({ fat: "Tłuszcz musi być liczbą." });
  });

  it("reports every invalid field at once", () => {
    expect(errors({ kcal: 901, fat: "x" })).toEqual({
      kcal: "Kalorie muszą wynosić od 0 do 900 kcal na 100 g.",
      fat: "Tłuszcz musi być liczbą.",
    });
  });

  it("ignores keys other than the four values", () => {
    expect(ingredientNutritionSchema.parse({ ...valid, name: "Nowa nazwa" })).toEqual(valid);
  });
});

describe("sameNutrition", () => {
  it("compares all four values", () => {
    expect(sameNutrition(valid, { ...valid })).toBe(true);
    expect(sameNutrition(valid, { ...valid, carbs: 30.1 })).toBe(false);
  });
});
