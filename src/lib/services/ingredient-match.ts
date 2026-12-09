/** A catalog ingredient as the matcher needs it: enough to tell ingredients apart and to name them. */
export interface IngredientRef {
  id: string;
  name: string;
}

/**
 * What a recipe's ingredient phrase means in the catalog: exactly one ingredient (`found`), none (`none`),
 * or several the phrase fits equally well (`ambiguous`, sorted by name), so the caller must ask
 * instead of choosing.
 */
export type IngredientMatch =
  { kind: "found"; ingredient: IngredientRef } | { kind: "none" } | { kind: "ambiguous"; candidates: IngredientRef[] };

/** The shorter of the two strings must have at least this many characters to match by containment. */
const MIN_CONTAINMENT_LENGTH = 3;

/** Trimmed, inner whitespace collapsed, lower case in Polish: the form names are compared in. */
function normalize(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLocaleLowerCase("pl");
}

/** Whether one of the strings contains the other, provided the shorter one is long enough to mean something. */
function containsEitherWay(name: string, wanted: string): boolean {
  const [shorter, longer] = name.length <= wanted.length ? [name, wanted] : [wanted, name];
  return shorter.length >= MIN_CONTAINMENT_LENGTH && longer.includes(shorter);
}

/**
 * Finds the catalog ingredient a recipe's phrase means, e.g. "mąka" or "mąka pszenna typ 450" among
 * "mąka pszenna" and "mąka ryżowa".
 *
 * - A name equal to the phrase wins, even when other names contain it; two ingredients with that very
 *   name are ambiguous.
 * - Otherwise the names that contain the phrase, or are contained in it, decide (the shorter of the two
 *   must have at least 3 characters, so "ma" does not match half the catalog): one is the match,
 *   several are ambiguous (sorted by name, then id), none is `none`.
 * - An empty phrase matches nothing. There is no fuzzy matching: inflection, typos and missing
 *   diacritics do not match.
 *
 * Pure: the caller loads the catalog.
 */
export function matchIngredientName(catalog: readonly IngredientRef[], phrase: string): IngredientMatch {
  const wanted = normalize(phrase);
  if (wanted === "") {
    return { kind: "none" };
  }

  const exact = catalog.filter((ingredient) => normalize(ingredient.name) === wanted);
  const matches =
    exact.length > 0 ? exact : catalog.filter((ingredient) => containsEitherWay(normalize(ingredient.name), wanted));

  if (matches.length === 0) {
    return { kind: "none" };
  }
  if (matches.length === 1) {
    return { kind: "found", ingredient: matches[0] };
  }
  return {
    kind: "ambiguous",
    candidates: [...matches].sort((a, b) => a.name.localeCompare(b.name, "pl") || a.id.localeCompare(b.id)),
  };
}
