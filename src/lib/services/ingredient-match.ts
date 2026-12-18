import { normalizeName } from "./normalize-name";

/** A catalog ingredient as the matcher needs it: enough to tell ingredients apart and to name them. */
export interface IngredientRef {
  id: string;
  name: string;
}

/**
 * What a recipe's ingredient phrase means in the catalog: exactly one ingredient (`found`), none (`none`),
 * several the phrase fits equally well (`ambiguous`, sorted by name), or only names that sit inside a longer
 * phrase (`similar`, sorted by name): "masło orzechowe" next to a catalog "masło" may be that ingredient or a
 * different one. For `ambiguous` and `similar` the caller must ask instead of choosing.
 */
export type IngredientMatch<T extends IngredientRef = IngredientRef> =
  | { kind: "found"; ingredient: T }
  | { kind: "none" }
  | { kind: "ambiguous"; candidates: T[] }
  | { kind: "similar"; candidates: T[] };

/** The shorter of the two strings must have at least this many characters to match by containment. */
const MIN_CONTAINMENT_LENGTH = 3;

/** Whether `shorter` is a run of whole words inside `longer` ("ser" is in "ser biały", not in "serek"). */
function containsWords(longer: string, shorter: string): boolean {
  if (shorter.length < MIN_CONTAINMENT_LENGTH) {
    return false;
  }
  const longerWords = longer.split(" ");
  const shorterWords = shorter.split(" ");
  for (let start = 0; start + shorterWords.length <= longerWords.length; start++) {
    if (shorterWords.every((word, offset) => longerWords[start + offset] === word)) {
      return true;
    }
  }
  return false;
}

function sortedByName<T extends IngredientRef>(matches: T[]): T[] {
  return [...matches].sort((a, b) => a.name.localeCompare(b.name, "pl") || a.id.localeCompare(b.id));
}

/**
 * Finds the catalog ingredient a recipe's phrase means, e.g. "mąka" among "mąka pszenna" and "mąka ryżowa".
 * Names are compared word by word, so "ryż" is not found inside "ryżowa". The first rule that finds names decides:
 *
 * 1. A name equal to the phrase wins, even when other names contain it; two ingredients with that very
 *    name are `ambiguous`.
 * 2. Names that contain the phrase as whole words ("mąka" in "mąka pszenna"): one is `found`, several are
 *    `ambiguous` (sorted by name, then id).
 * 3. Names that sit inside the phrase as whole words ("masło" in "masło orzechowe"): `similar`, never `found`,
 *    because the extra words may name a different ingredient.
 * 4. Otherwise `none`.
 *
 * The shorter of the two strings in a containment must have at least 3 characters, so "ma" does not match half
 * the catalog. An empty phrase matches nothing. There is no fuzzy matching: inflection, typos and missing
 * diacritics do not match.
 *
 * Pure: the caller loads the catalog. The result holds the caller's own objects, so entries with more fields
 * than `id` and `name` come back as they went in.
 */
export function matchIngredientName<T extends IngredientRef>(
  catalog: readonly T[],
  phrase: string,
): IngredientMatch<T> {
  const wanted = normalizeName(phrase);
  if (wanted === "") {
    return { kind: "none" };
  }

  const named = catalog.map((ingredient) => ({ ingredient, name: normalizeName(ingredient.name) }));

  const exact = named.filter((entry) => entry.name === wanted).map((entry) => entry.ingredient);
  if (exact.length === 1) {
    return { kind: "found", ingredient: exact[0] };
  }
  if (exact.length > 1) {
    return { kind: "ambiguous", candidates: sortedByName(exact) };
  }

  const containing = named.filter((entry) => containsWords(entry.name, wanted)).map((entry) => entry.ingredient);
  if (containing.length === 1) {
    return { kind: "found", ingredient: containing[0] };
  }
  if (containing.length > 1) {
    return { kind: "ambiguous", candidates: sortedByName(containing) };
  }

  const contained = named.filter((entry) => containsWords(wanted, entry.name)).map((entry) => entry.ingredient);
  if (contained.length > 0) {
    return { kind: "similar", candidates: sortedByName(contained) };
  }
  return { kind: "none" };
}
