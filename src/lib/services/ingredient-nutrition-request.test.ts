import { describe, expect, it } from "vitest";
import {
  checkNutritionDraft,
  draftFromValues,
  issuesToDraftErrors,
  nutritionSaveErrorMessage,
  nutritionSaveFeedback,
} from "@/lib/services/ingredient-nutrition-request";
import { EMPTY_NUTRITION_DRAFT } from "@/lib/services/nutrition-draft";
import { FIX_FIELDS_MESSAGE } from "@/lib/services/recipe-form";

describe("draftFromValues", () => {
  it("shows the stored numbers as plain text (kcal whole, dot decimals)", () => {
    expect(draftFromValues({ kcal: 143, protein: 12.6, fat: 9.9, carbs: 0.7 })).toEqual({
      kcal: "143",
      protein: "12.6",
      fat: "9.9",
      carbs: "0.7",
    });
    expect(draftFromValues({ kcal: 0, protein: 0, fat: 0, carbs: 0 })).toEqual({
      kcal: "0",
      protein: "0",
      fat: "0",
      carbs: "0",
    });
  });

  it("starts empty for an ingredient without values", () => {
    expect(draftFromValues(null)).toEqual(EMPTY_NUTRITION_DRAFT);
  });
});

describe("checkNutritionDraft", () => {
  it("turns four typed values into the numbers to send, a Polish comma included", () => {
    const check = checkNutritionDraft({ kcal: " 160 ", protein: "2,5", fat: "14.7", carbs: "8,5" });

    expect(check).toEqual({ ok: true, values: { kcal: 160, protein: 2.5, fat: 14.7, carbs: 8.5 } });
  });

  it("accepts the values a saved ingredient starts from, unchanged", () => {
    const values = { kcal: 364, protein: 10.3, fat: 1, carbs: 76.3 };

    expect(checkNutritionDraft(draftFromValues(values))).toEqual({ ok: true, values });
  });

  it("asks for every empty value, none is optional (the database holds all four or none)", () => {
    const check = checkNutritionDraft({ kcal: "160", protein: "", fat: "  ", carbs: "" });

    expect(check).toEqual({
      ok: false,
      errors: {
        errors: { protein: "Podaj białko.", fat: "Podaj tłuszcz.", carbs: "Podaj węglowodany." },
      },
    });
  });

  it("asks for all four when nothing is typed", () => {
    const check = checkNutritionDraft(EMPTY_NUTRITION_DRAFT);

    expect(check).toEqual({
      ok: false,
      errors: {
        errors: {
          kcal: "Podaj kalorie.",
          protein: "Podaj białko.",
          fat: "Podaj tłuszcz.",
          carbs: "Podaj węglowodany.",
        },
      },
    });
  });

  it("names a value that is not a number or out of range on that value", () => {
    const check = checkNutritionDraft({ kcal: "160,5", protein: "abc", fat: "101", carbs: "8" });

    expect(check).toEqual({
      ok: false,
      errors: {
        errors: {
          kcal: "Kalorie muszą być liczbą całkowitą.",
          protein: "Białko musi być liczbą.",
          fat: "Tłuszcz musi wynosić od 0 do 100 g na 100 g.",
        },
      },
    });
  });

  it("puts a macro sum over the limit on the row, not on a single value", () => {
    const check = checkNutritionDraft({ kcal: "500", protein: "50", fat: "40", carbs: "20" });

    expect(check).toEqual({
      ok: false,
      errors: {
        errors: {},
        rowError: "Białko, tłuszcz i węglowodany razem nie mogą przekraczać 101 g na 100 g.",
      },
    });
  });
});

describe("issuesToDraftErrors", () => {
  it("places an issue on the value its path names", () => {
    expect(
      issuesToDraftErrors([
        { path: "kcal", message: "k" },
        { path: "carbs", message: "c" },
      ]),
    ).toEqual({ errors: { kcal: "k", carbs: "c" } });
  });

  it("puts `nutrition`, an empty path and an unknown path on the row; the first message wins", () => {
    expect(issuesToDraftErrors([{ path: "nutrition", message: "razem" }])).toEqual({
      errors: {},
      rowError: "razem",
    });
    expect(issuesToDraftErrors([{ path: "", message: "pusta" }])).toEqual({ errors: {}, rowError: "pusta" });
    expect(
      issuesToDraftErrors([
        { path: "payload", message: "pierwszy" },
        { path: "nutrition", message: "drugi" },
        { path: "fat", message: "f1" },
        { path: "fat", message: "f2" },
      ]),
    ).toEqual({ errors: { fat: "f1" }, rowError: "pierwszy" });
  });

  it("has no row error when every issue sits on a value", () => {
    expect(issuesToDraftErrors([])).toEqual({ errors: {} });
  });
});

describe("nutritionSaveErrorMessage", () => {
  it("names an expired session and a missing ingredient, and is generic for the rest", () => {
    expect(nutritionSaveErrorMessage(401)).toBe("Sesja wygasła. Zaloguj się ponownie.");
    expect(nutritionSaveErrorMessage(404)).toBe("Nie znaleziono składnika.");
    expect(nutritionSaveErrorMessage(500)).toBe("Nie udało się zapisać wartości. Spróbuj ponownie.");
    expect(nutritionSaveErrorMessage(503)).toBe("Nie udało się zapisać wartości. Spróbuj ponownie.");
    expect(nutritionSaveErrorMessage(418)).toBe("Nie udało się zapisać wartości. Spróbuj ponownie.");
  });
});

describe("nutritionSaveFeedback", () => {
  it("maps a 400 with issues onto the values and tells the member to fix them", () => {
    const body = {
      error: "invalid",
      issues: [
        { path: "kcal", message: "Kalorie muszą być liczbą." },
        { path: "nutrition", message: "Za dużo." },
      ],
    };

    expect(nutritionSaveFeedback(400, body)).toEqual({
      errors: { kcal: "Kalorie muszą być liczbą." },
      rowError: "Za dużo.",
      message: FIX_FIELDS_MESSAGE,
    });
  });

  it("falls back to the generic message for a 400 without usable issues", () => {
    const generic = "Nie udało się zapisać wartości. Spróbuj ponownie.";

    expect(nutritionSaveFeedback(400, null)).toEqual({ errors: {}, message: generic });
    expect(nutritionSaveFeedback(400, { error: "invalid", issues: [] })).toEqual({ errors: {}, message: generic });
    expect(nutritionSaveFeedback(400, { error: "invalid", issues: [{ path: 1 }] })).toEqual({
      errors: {},
      message: generic,
    });
  });

  it("maps the other statuses to their message, with nothing on the fields", () => {
    expect(nutritionSaveFeedback(401, { error: "unauthorized" })).toEqual({
      errors: {},
      message: "Sesja wygasła. Zaloguj się ponownie.",
    });
    expect(nutritionSaveFeedback(404, { error: "not_found" })).toEqual({
      errors: {},
      message: "Nie znaleziono składnika.",
    });
    expect(nutritionSaveFeedback(500, null)).toEqual({
      errors: {},
      message: "Nie udało się zapisać wartości. Spróbuj ponownie.",
    });
  });
});
