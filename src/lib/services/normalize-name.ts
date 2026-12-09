/**
 * Trimmed, inner whitespace collapsed, lower case in Polish: the form in which a member's phrase is compared
 * with recipe and catalog names. Only for matching a phrase against names the caller already holds; the
 * database matches ingredient names by `btrim` + `lower` alone, so a draft's "known or new" check must not use this.
 */
export function normalizeName(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLocaleLowerCase("pl");
}
