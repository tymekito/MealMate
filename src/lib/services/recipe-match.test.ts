import { describe, expect, it } from "vitest";
import { matchRecipeName, type RecipeRef } from "@/lib/services/recipe-match";

function recipe(id: string, name: string): RecipeRef {
  return { id, name };
}

const library = [
  recipe("1", "Owsianka"),
  recipe("2", "Owsianka z bananem"),
  recipe("3", "Kurczak w curry"),
  recipe("4", "Łosoś pieczony"),
];

describe("matchRecipeName", () => {
  it("finds the recipe whose name equals the phrase, even though other names contain it", () => {
    expect(matchRecipeName(library, "owsianka")).toEqual({ kind: "found", recipe: recipe("1", "Owsianka") });
  });

  it("ignores case, outer spaces and repeated inner spaces when comparing", () => {
    expect(matchRecipeName(library, "  KURCZAK   w  Curry ")).toEqual({
      kind: "found",
      recipe: recipe("3", "Kurczak w curry"),
    });
  });

  it("treats Polish letters like any other: upper case Ł and ś compare with their lower case", () => {
    expect(matchRecipeName(library, "ŁOSOŚ PIECZONY")).toEqual({
      kind: "found",
      recipe: recipe("4", "Łosoś pieczony"),
    });
    expect(matchRecipeName(library, "łosoś")).toEqual({ kind: "found", recipe: recipe("4", "Łosoś pieczony") });
  });

  it("matches a phrase contained in exactly one name", () => {
    expect(matchRecipeName(library, "banan")).toEqual({
      kind: "found",
      recipe: recipe("2", "Owsianka z bananem"),
    });
    expect(matchRecipeName(library, "curry")).toEqual({ kind: "found", recipe: recipe("3", "Kurczak w curry") });
  });

  it("is ambiguous when several names contain the phrase and none equals it, candidates sorted by name", () => {
    const recipes = [
      recipe("b", "Zupa pomidorowa"),
      recipe("a", "Zupa ogórkowa"),
      recipe("c", "Zupa krem z dyni"),
      recipe("d", "Sałatka"),
    ];

    expect(matchRecipeName(recipes, "zupa")).toEqual({
      kind: "ambiguous",
      candidates: [recipe("c", "Zupa krem z dyni"), recipe("a", "Zupa ogórkowa"), recipe("b", "Zupa pomidorowa")],
    });
  });

  it("is ambiguous when two recipes have the very name the phrase equals", () => {
    const twins = [recipe("2", "Naleśniki"), recipe("1", "naleśniki"), recipe("3", "Naleśniki z serem")];

    expect(matchRecipeName(twins, "Naleśniki")).toEqual({
      kind: "ambiguous",
      candidates: [recipe("1", "naleśniki"), recipe("2", "Naleśniki")],
    });
  });

  it("finds nothing for an unknown phrase, an inflected form, a missing diacritic or an empty phrase", () => {
    expect(matchRecipeName(library, "pizza")).toEqual({ kind: "none" });
    // No fuzzy matching: the phrase must be written like the name.
    expect(matchRecipeName(library, "owsiankę")).toEqual({ kind: "none" });
    expect(matchRecipeName(library, "losos")).toEqual({ kind: "none" });
    expect(matchRecipeName(library, "")).toEqual({ kind: "none" });
    expect(matchRecipeName(library, "   ")).toEqual({ kind: "none" });
  });

  it("finds nothing in an empty library", () => {
    expect(matchRecipeName([], "owsianka")).toEqual({ kind: "none" });
  });

  it("does not change the library it reads", () => {
    const recipes = [recipe("2", "Zupa b"), recipe("1", "Zupa a")];

    matchRecipeName(recipes, "zupa");

    expect(recipes.map((entry) => entry.id)).toEqual(["2", "1"]);
  });
});
