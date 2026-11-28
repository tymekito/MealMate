/** A recipe as the matcher needs it: enough to tell recipes apart and to name them to the member. */
export interface RecipeRef {
  id: string;
  name: string;
}

/**
 * Which recipe a phrase means: exactly one (`found`), none (`none`), or several the phrase fits
 * equally well (`ambiguous`, sorted by name), so the caller must ask instead of choosing.
 */
export type RecipeMatch =
  { kind: "found"; recipe: RecipeRef } | { kind: "none" } | { kind: "ambiguous"; candidates: RecipeRef[] };

/** Trimmed, inner whitespace collapsed, lower case in Polish: the form names are compared in. */
function normalize(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLocaleLowerCase("pl");
}

/**
 * Finds the recipe a member's phrase means, e.g. "owsianka" among "Owsianka" and "Owsianka z bananem".
 *
 * - A name equal to the phrase wins, even when other names contain it; two recipes with that very
 *   name are ambiguous.
 * - Otherwise the names containing the phrase decide: one is the match, several are ambiguous, none
 *   is `none`.
 * - An empty phrase matches nothing. There is no fuzzy matching: the phrase must be written like the
 *   name (inflection, typos and missing diacritics do not match).
 *
 * Pure: the caller loads the member's recipes.
 */
export function matchRecipeName(recipes: readonly RecipeRef[], phrase: string): RecipeMatch {
  const wanted = normalize(phrase);
  if (wanted === "") {
    return { kind: "none" };
  }

  const exact = recipes.filter((recipe) => normalize(recipe.name) === wanted);
  const matches = exact.length > 0 ? exact : recipes.filter((recipe) => normalize(recipe.name).includes(wanted));

  if (matches.length === 0) {
    return { kind: "none" };
  }
  if (matches.length === 1) {
    return { kind: "found", recipe: matches[0] };
  }
  return {
    kind: "ambiguous",
    candidates: [...matches].sort((a, b) => a.name.localeCompare(b.name, "pl") || a.id.localeCompare(b.id)),
  };
}
