import { z } from "zod";
import { ReadToolError, type AssistantReadTool } from "@/lib/assistant/actions";
import { fetchPage, PageFetchError, type FetchedPage } from "@/lib/services/page-fetch";
import { describePageForModel, extractPageRecipes, extractPageText } from "@/lib/services/recipe-page";

/*
 * The chat tool "read a recipe page": fetches the page whose link the member pasted and hands the
 * model the recipe from it as text. It writes nothing; the model then proposes the recipe with
 * `add_recipe`. Only an address the member typed themselves may be fetched, so a page cannot make
 * the model fetch another address (for example one that carries data out in its query).
 */

/*
 * The schema the model sees. `choice` is optional and its limits live in the refinement: strict tools
 * may reject limit keywords.
 */
const readRecipePageInputSchema = z
  .object({
    url: z.string().describe("Adres strony z przepisem, dokładnie taki, jaki wpisał użytkownik."),
    choice: z
      .number()
      .optional()
      .describe(
        "Numer przepisu z listy (od 1), gdy strona ma kilka przepisów i użytkownik wybrał jeden. Pomiń przy pierwszym wywołaniu.",
      ),
  })
  .superRefine((input, ctx) => {
    if (input.choice !== undefined && (!Number.isInteger(input.choice) || input.choice < 1)) {
      ctx.addIssue({ code: "custom", message: "Numer przepisu musi być liczbą całkowitą od 1.", path: ["choice"] });
    }
  });

export type ReadRecipePageInput = z.infer<typeof readRecipePageInputSchema>;

export interface ReadRecipePageDeps {
  /** Fetches the page at a normalised address; throws `PageFetchError` with a Polish message on failure. */
  fetchPage: (url: string) => Promise<FetchedPage>;
}

/** The tool with its page fetching injected (the real one is `readRecipePageTool`). */
export function createReadRecipePageTool(deps: ReadRecipePageDeps): AssistantReadTool<ReadRecipePageInput> {
  return {
    name: "read_recipe_page",
    description:
      "Odczytuje stronę internetową z przepisem pod adresem, który wkleił użytkownik, i zwraca przepis ze strony jako tekst. " +
      "Niczego nie zapisuje. Wywołaj, gdy użytkownik poda link do przepisu. " +
      "Adres musi być dokładnie tym, który wpisał użytkownik. " +
      "Gdy narzędzie zwróci listę kilku przepisów, zapytaj użytkownika, który dodać, i wywołaj je ponownie z numerem (choice).",
    inputSchema: readRecipePageInputSchema,
    failureMessage: "Nie udało się odczytać strony. Spróbuj ponownie lub podaj inny link.",
    async run(input, ctx) {
      let url: URL;
      try {
        url = new URL(input.url);
      } catch {
        throw new ReadToolError("Nieprawidłowy adres.");
      }
      if (!ctx.memberUrls.includes(url.href)) {
        throw new ReadToolError("Ten adres nie został podany przez użytkownika. Poproś o wklejenie linku.");
      }

      let page: FetchedPage;
      try {
        page = await deps.fetchPage(url.href);
      } catch (error) {
        if (error instanceof PageFetchError) {
          throw new ReadToolError(error.message);
        }
        throw error;
      }

      const recipes = extractPageRecipes(page.html);
      // The page text is only read when there is no structured recipe, to keep the work on a big page down.
      const { text, truncated } = recipes.length > 0 ? { text: "", truncated: false } : extractPageText(page.html);
      try {
        return describePageForModel(
          { url: page.url, truncated: page.truncated || truncated, recipes, text },
          input.choice,
        );
      } catch (error) {
        if (error instanceof RangeError) {
          throw new ReadToolError(
            `Na stronie nie ma przepisu o numerze ${String(input.choice)}. Wybierz numer z listy.`,
          );
        }
        // The only other failure of `describePageForModel`: a page with too little readable text.
        if (error instanceof Error) {
          throw new ReadToolError(error.message);
        }
        throw error;
      }
    },
  };
}

export const readRecipePageTool = createReadRecipePageTool({ fetchPage: (url) => fetchPage(url) });
