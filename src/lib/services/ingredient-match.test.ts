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

  it("only calls a name similar when it sits inside a longer phrase, never found", () => {
    expect(matchIngredientName(catalog, "mąka pszenna typ 450")).toEqual({
      kind: "similar",
      candidates: [ingredient("1", "mąka pszenna")],
    });
  });

  it("lists every name inside the phrase as similar, sorted by name", () => {
    const names = [ingredient("1", "mąka"), ingredient("2", "mąka pszenna"), ingredient("3", "ser")];

    expect(matchIngredientName(names, "mąka pszenna typ 450")).toEqual({
      kind: "similar",
      candidates: [ingredient("1", "mąka"), ingredient("2", "mąka pszenna")],
    });
  });

  it("does not take a more specific phrase for the generic ingredient it contains", () => {
    const names = [ingredient("1", "masło"), ingredient("2", "mleko"), ingredient("3", "ser"), ingredient("4", "ryż")];

    // Each of these is a different product than the catalog name inside it: never `found`.
    for (const [phrase, name] of [
      ["masło orzechowe", "masło"],
      ["mleko kokosowe", "mleko"],
      ["serek wiejski", "ser"],
      ["mąka ryżowa", "ryż"],
    ] as const) {
      const match = matchIngredientName(names, phrase);
      expect(match.kind).not.toBe("found");
      if (match.kind === "similar") {
        expect(match.candidates.map((candidate) => candidate.name)).toEqual([name]);
      }
    }
  });

  it("compares whole words: a name is not found inside a longer word", () => {
    // "ryż" is a substring of "ryżowa", "ser" of "serek", but neither is a word of the other string.
    expect(matchIngredientName([ingredient("1", "mąka ryżowa")], "ryż")).toEqual({ kind: "none" });
    expect(matchIngredientName([ingredient("1", "serek wiejski")], "ser")).toEqual({ kind: "none" });
    expect(matchIngredientName([ingredient("1", "ryż")], "mąka ryżowa")).toEqual({ kind: "none" });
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

  it("prefers names that contain the phrase over names inside it", () => {
    const names = [ingredient("1", "mąka"), ingredient("2", "mąka pszenna typ 450 bio")];

    expect(matchIngredientName(names, "mąka pszenna")).toEqual({
      kind: "found",
      ingredient: ingredient("2", "mąka pszenna typ 450 bio"),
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
    // The 2-character name "ma" inside the phrase is ignored; only "jajko" is similar.
    expect(matchIngredientName(catalog, "jajko ma")).toEqual({
      kind: "similar",
      candidates: [ingredient("5", "jajko")],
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

  it("returns the caller's own objects, with their extra fields, for found, ambiguous and similar results", () => {
    const rich = [
      { ...ingredient("1", "mąka pszenna"), hasNutrition: true },
      { ...ingredient("2", "mąka ryżowa"), hasNutrition: false },
      { ...ingredient("3", "masło"), hasNutrition: false },
    ];

    expect(matchIngredientName(rich, "mąka pszenna")).toEqual({ kind: "found", ingredient: rich[0] });
    expect(matchIngredientName(rich, "mąka")).toEqual({ kind: "ambiguous", candidates: [rich[0], rich[1]] });
    expect(matchIngredientName(rich, "masło orzechowe")).toEqual({ kind: "similar", candidates: [rich[2]] });
    const found = matchIngredientName(rich, "masło");
    expect(found.kind === "found" && found.ingredient.hasNutrition).toBe(false);
  });
});
