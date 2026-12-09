import { z } from "zod";
import type { AssistantReadTool, ReadToolContext } from "@/lib/assistant/actions";
import { matchIngredientName, type IngredientMatch, type IngredientRef } from "@/lib/services/ingredient-match";
import { listIngredientNames } from "@/lib/services/recipes-repository";

/*
 * The chat tool "find ingredients": for each ingredient name the model intends to use in a recipe, it
 * answers what the catalog holds (one entry, several, none), so the model can use the catalog's own
 * names in `add_recipe` instead of creating a duplicate ("mąka" next to "mąka pszenna"). It reads the
 * catalog under the member's session and writes nothing; new ingredients only ever appear when the
 * member approves a recipe draft.
 */

/** Most ingredient names one call may look up: a long recipe's whole list. */
export const MAX_NAMES = 30;

/** Most catalog names listed to the model when a phrase fits several. */
const MAX_CANDIDATES_LISTED = 8;

/*
 * The schema the model sees. It holds no limits (min / max / length): strict tools may reject those
 * keywords, so the rules live in the refinement below.
 */
const findIngredientsInputSchema = z
  .strictObject({
    names: z
      .array(z.string())
      .describe(
        `Nazwy składników przepisu, po polsku, w mianowniku, np. „mąka”, „mleko 2%”: co najmniej jedna, najwyżej ${String(MAX_NAMES)}. Wszystkie składniki przepisu w jednym wywołaniu.`,
      ),
  })
  .superRefine((input, ctx) => {
    if (input.names.length === 0) {
      ctx.addIssue({ code: "custom", message: "Podaj co najmniej jedną nazwę składnika.", path: ["names"] });
    }
    if (input.names.length > MAX_NAMES) {
      ctx.addIssue({
        code: "custom",
        message: `Można sprawdzić najwyżej ${String(MAX_NAMES)} nazw naraz.`,
        path: ["names"],
      });
    }
    input.names.forEach((name, index) => {
      if (name.trim() === "") {
        ctx.addIssue({ code: "custom", message: "Podaj nazwę składnika.", path: ["names", index] });
      }
    });
  });

export type FindIngredientsInput = z.infer<typeof findIngredientsInputSchema>;

export interface FindIngredientsDeps {
  /** Loads the catalog's ingredient names under the member's session; its failure is not caught here. */
  listIngredientNames: (ctx: ReadToolContext) => Promise<IngredientRef[]>;
}

function candidateNames(candidates: readonly IngredientRef[], quote = false): string {
  const listed = candidates
    .slice(0, MAX_CANDIDATES_LISTED)
    .map((candidate) => (quote ? `„${candidate.name}”` : candidate.name));
  const more = candidates.length - listed.length;
  return more > 0 ? `${listed.join(", ")} (i ${String(more)} innych)` : listed.join(", ");
}

/** One line for the model: what the catalog holds for the phrase and what to do next. */
function lineFor(phrase: string, match: IngredientMatch): string {
  switch (match.kind) {
    case "found":
      return `${phrase} → w katalogu: „${match.ingredient.name}” — użyj tej nazwy`;
    case "ambiguous":
      return `${phrase} → pasuje kilka: ${candidateNames(match.candidates)} — zapytaj użytkownika, którego użyć; nie wybieraj sam`;
    case "similar":
      return `${phrase} → podobne w katalogu: ${candidateNames(match.candidates, true)} — zapytaj użytkownika, czy chodzi o któryś z nich; jeśli nie, zapisze się jako nowy składnik bez wartości odżywczych`;
    case "none":
      return `${phrase} → brak w katalogu — zostanie zapisany jako nowy składnik bez wartości odżywczych`;
  }
}

/** The tool with its catalog loading injected (the real one is `findIngredientsTool`). */
export function createFindIngredientsTool(deps: FindIngredientsDeps): AssistantReadTool<FindIngredientsInput> {
  return {
    name: "find_ingredients",
    description:
      "Sprawdza w katalogu składników, co oznaczają podane nazwy składników przepisu, i dla każdej nazwy zwraca jedną linię: pozycję z katalogu, kilka pasujących pozycji albo brak. " +
      "Niczego nie zapisuje. Wywołaj przed add_recipe, raz, ze wszystkimi składnikami przepisu naraz. " +
      "Nazw z wyniku użyj w add_recipe dosłownie. Gdy pasuje kilka pozycji albo wynik mówi tylko o podobnych, zapytaj użytkownika, którą wybrać albo czy to ten składnik.",
    inputSchema: findIngredientsInputSchema,
    failureMessage: "Nie udało się sprawdzić katalogu składników. Spróbuj ponownie.",
    async run(input, ctx) {
      // A failed load is not caught: the loop logs it with its cause and answers with `failureMessage`.
      const catalog = await deps.listIngredientNames(ctx);
      return input.names
        .map((name) => name.trim())
        .map((phrase) => lineFor(phrase, matchIngredientName(catalog, phrase)))
        .join("\n");
    },
  };
}

export const findIngredientsTool = createFindIngredientsTool({
  listIngredientNames: (ctx) => listIngredientNames(ctx.supabase),
});
