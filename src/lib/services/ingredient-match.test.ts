import { describe, expect, it } from "vitest";
import { matchIngredientName, type IngredientRef } from "@/lib/services/ingredient-match";

function ingredient(id: string, name: string): IngredientRef {
  return { id, name };
}

const catalog = [
  ingredient("1", "mąka pszenna"),
  ingredient("2", "mleko"),
  ingredient("3", "mleko 2%"),
  ingredient("4", "Łosoś"),
  ingredient("5", "jajko"),
  ingredient("6", "ma"),
];

describe("matchIngredientName", () => {
  it("finds the ingredient whose name equals the phrase, even though other names contain it", () => {
    expect(matchIngredientName(catalog, "Mleko")).toEqual({ kind: "found", ingredient: ingredient("2", "mleko") });
  });

  it("ignores case, outer spaces and repeated inner spaces when comparing", () => {
    expect(matchIngredientName(catalog, "  MĄKA   Pszenna ")).toEqual({
      kind: "found",
      ingredient: ingredient("1", "mąka pszenna"),
    });
  });

  it("treats Polish letters like any other: upper case Ł and Ś compare with their lower case", () => {
    expect(matchIngredientName(catalog, "ŁOSOŚ")).toEqual({ kind: "found", ingredient: ingredient("4", "Łosoś") });
    expect(matchIngredientName([ingredient("9", "ŻUREK")], "żurek")).toEqual({
      kind: "found",
      ingredient: ingredient("9", "ŻUREK"),
    });
  });

  it("matches a phrase contained in exactly one name", () => {
    expect(matchIngredientName(catalog, "mąka")).toEqual({
      kind: "found",
      ingredient: ingredient("1", "mąka pszenna"),
    });
  });

  it("matches a name contained in the phrase", () => {
    expect(matchIngredientName(catalog, "mąka pszenna typ 450")).toEqual({
      kind: "found",
      ingredient: ingredient("1", "mąka pszenna"),
    });
  });

  it("is ambiguous when several names fit and none equals the phrase, candidates sorted by name", () => {
    const names = [
      ingredient("b", "ser żółty"),
      ingredient("a", "ser biały"),
      ingredient("c", "ser feta"),
      ingredient("d", "masło"),
    ];

    expect(matchIngredientName(names, "ser")).toEqual({
      kind: "ambiguous",
      candidates: [ingredient("a", "ser biały"), ingredient("c", "ser feta"), ingredient("b", "ser żółty")],
    });
  });

  it("sorts candidates with equal names by id", () => {
    const names = [ingredient("2", "ser żółty"), ingredient("1", "ser żółty z dziurami")];

    expect(matchIngredientName(names, "ser")).toEqual({
      kind: "ambiguous",
      candidates: [ingredient("2", "ser żółty"), ingredient("1", "ser żółty z dziurami")],
    });
  });

  it("is ambiguous when a phrase contains one name and is contained in another", () => {
    const names = [ingredient("1", "mąka"), ingredient("2", "mąka pszenna typ 450 bio")];

    expect(matchIngredientName(names, "mąka pszenna")).toEqual({
      kind: "ambiguous",
      candidates: [ingredient("1", "mąka"), ingredient("2", "mąka pszenna typ 450 bio")],
    });
  });

  it("is ambiguous when two ingredients have the very name the phrase equals", () => {
    const twins = [ingredient("2", "Cukier"), ingredient("1", "cukier"), ingredient("3", "cukier puder")];

    expect(matchIngredientName(twins, "cukier")).toEqual({
      kind: "ambiguous",
      candidates: [ingredient("1", "cukier"), ingredient("2", "Cukier")],
    });
  });

  it("does not match by containment when the shorter string has fewer than 3 characters", () => {
    // "ma" is a substring of "mama mia" and of "mama", but at two characters it may not match by containment.
    expect(matchIngredientName([ingredient("1", "mama mia")], "ma")).toEqual({ kind: "none" });
    expect(matchIngredientName(catalog, "mama")).toEqual({ kind: "none" });
    expect(matchIngredientName(catalog, "jajko ma")).toEqual({
      kind: "found",
      ingredient: ingredient("5", "jajko"),
    });
  });

  it("still lets a short name win by equality", () => {
    expect(matchIngredientName(catalog, "ma")).toEqual({ kind: "found", ingredient: ingredient("6", "ma") });
  });

  it("finds nothing for an unknown phrase, an inflected form, a missing diacritic or an empty phrase", () => {
    expect(matchIngredientName(catalog, "pomidor")).toEqual({ kind: "none" });
    // No fuzzy matching: the phrase must be written like the name.
    expect(matchIngredientName(catalog, "jajka")).toEqual({ kind: "none" });
    expect(matchIngredientName(catalog, "losos")).toEqual({ kind: "none" });
    expect(matchIngredientName(catalog, "")).toEqual({ kind: "none" });
    expect(matchIngredientName(catalog, "   ")).toEqual({ kind: "none" });
  });

  it("finds nothing in an empty catalog", () => {
    expect(matchIngredientName([], "mąka")).toEqual({ kind: "none" });
  });

  it("does not change the catalog it reads", () => {
    const names = [ingredient("2", "ser b"), ingredient("1", "ser a")];

    matchIngredientName(names, "ser");

    expect(names.map((entry) => entry.id)).toEqual(["2", "1"]);
  });
});
