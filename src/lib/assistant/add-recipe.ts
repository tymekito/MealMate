import { z } from "zod";
import { Constants } from "@/db/database.types";
import type { AssistantAction, AssistantActionContext } from "@/lib/assistant/actions";
import { log } from "@/lib/log";
import { loadIngredientCatalog } from "@/lib/services/ingredient-catalog";
import {
  formatMacros,
  missingReasonLabel,
  recipeInputSchema,
  summarizeRecipe,
  unitLabel,
  type RecipeInput,
} from "@/lib/services/recipes";
import { getRecipe, listIngredientNames, recipeNameExists, saveRecipe } from "@/lib/services/recipes-repository";
import { formatQuantity, unitAmountLabel } from "@/lib/services/shopping-list";
import type { MeasureUnit, QuantityLine, RecipeNutritionSummary } from "@/types";

/*
 * The chat command "add a recipe to the library". The model proposes a recipe by ingredient name
 * (it knows no catalog ids); the member sees a draft with the macros and approves it; only then
 * `execute` saves it through `saveRecipe`, the same path as the recipe form.
 */

const UNIT_HELP = "g, kg, ml, l, piece (sztuka), tbsp (łyżka), tsp (łyżeczka), cup (szklanka)";

/*
 * The schema the model sees. It deliberately holds no limits (min / max / length / format): strict
 * tools may reject those keywords, so the limits live in `recipeInputSchema`, which the refinement
 * below applies and `z.toJSONSchema` leaves out.
 */
const modelLineSchema = z.object({
  name: z.string().describe("Nazwa składnika po polsku, w mianowniku, np. „mąka pszenna”, „mleko 2%”."),
  quantity: z.number().describe("Ilość składnika w podanej jednostce; liczba większa od zera."),
  unit: z.enum(Constants.public.Enums.measure_unit).describe(`Jednostka ilości: ${UNIT_HELP}.`),
});

const modelRecipeSchema = z.object({
  name: z.string().describe("Nazwa przepisu."),
  servings: z.number().describe("Liczba porcji: liczba całkowita od 1 do 50."),
  steps: z
    .string()
    .optional()
    .describe("Kroki przygotowania, jeden krok w wierszu. Pomiń, jeśli użytkownik ich nie podał."),
  ingredients: z.array(modelLineSchema).describe("Składniki z ilościami; co najmniej jeden."),
  source: z
    .string()
    .optional()
    .describe("Adres strony, z której pochodzi przepis. Podaj tylko dla przepisu z linku; w innym wypadku pomiń."),
});

type ModelRecipe = z.infer<typeof modelRecipeSchema>;

const SOURCE_MAX_LENGTH = 500;
const SOURCE_PREFIX = "Źródło: ";

/** The page address the recipe came from: `http`/`https`, no whitespace, at most 500 characters. */
function isValidSource(source: string): boolean {
  if (source.length > SOURCE_MAX_LENGTH || /\s/.test(source)) {
    return false;
  }
  try {
    const { protocol } = new URL(source);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

/** The steps with a closing "Źródło: <address>" line when the recipe has a source (that line alone when there are no steps). */
function stepsWithSource(steps: string | undefined, source: string | undefined): string {
  if (source === undefined) {
    return steps ?? "";
  }
  const line = `${SOURCE_PREFIX}${source.trim()}`;
  const body = (steps ?? "").trim();
  return body === "" ? line : `${body}\n${line}`;
}

/**
 * The model's recipe as the recipe form's input: each ingredient by name, steps defaulting to none,
 * the source (when given) as the steps' last line.
 */
export function toRecipeInput(input: ModelRecipe): unknown {
  return {
    name: input.name,
    servings: input.servings,
    steps: stepsWithSource(input.steps, input.source),
    ingredients: input.ingredients.map((line) => ({ newName: line.name, quantity: line.quantity, unit: line.unit })),
  };
}

/** The `recipeInputSchema` path of an issue, renamed back to the model's field names. */
function modelPath(path: PropertyKey[]): PropertyKey[] {
  return path.map((part) => (part === "newName" ? "name" : part));
}

/** What the model may send: a recipe that passes every limit of the recipe form. */
export const addRecipeInputSchema = modelRecipeSchema.superRefine((input, ctx) => {
  if (input.source !== undefined && !isValidSource(input.source.trim())) {
    ctx.addIssue({ code: "custom", message: "Nieprawidłowy adres źródła.", path: ["source"] });
  }
  const parsed = recipeInputSchema.safeParse(toRecipeInput(input));
  if (parsed.success) {
    return;
  }
  for (const issue of parsed.error.issues) {
    ctx.addIssue({ code: "custom", message: issue.message, path: modelPath(issue.path) });
  }
});

export type AddRecipeInput = z.infer<typeof addRecipeInputSchema>;

function parseRecipe(input: AddRecipeInput): RecipeInput {
  return recipeInputSchema.parse(toRecipeInput(input));
}

function lineName(line: RecipeInput["ingredients"][number]): string {
  if (line.newName === undefined) {
    // Unreachable for input built by `toRecipeInput`.
    throw new Error("Recipe line has no ingredient name");
  }
  return line.newName;
}

/** "1 porcja", "2 porcje", "5 porcji", "22 porcje". */
export function servingsLabel(servings: number): string {
  const lastDigit = servings % 10;
  const lastTwoDigits = servings % 100;
  let noun = "porcji";
  if (servings === 1) {
    noun = "porcja";
  } else if (lastDigit >= 2 && lastDigit <= 4 && (lastTwoDigits < 12 || lastTwoDigits > 14)) {
    noun = "porcje";
  }
  return `${String(servings)} ${noun}`;
}

function amountLabel(quantity: number, unit: MeasureUnit): string {
  const label = unit === "kg" || unit === "l" ? unitLabel(unit) : unitAmountLabel(quantity, unit);
  return `${formatQuantity(quantity)} ${label}`;
}

/** One ingredient of the proposed recipe, as the draft shows it. */
export interface PreviewLine {
  /** The catalog's name for a known ingredient, the member's wording for a new one. */
  name: string;
  quantity: number;
  unit: MeasureUnit;
  /** The ingredient is not in the catalog yet: saving the recipe adds it, without nutrition values. */
  isNew: boolean;
}

export interface RecipePreview {
  name: string;
  servings: number;
  steps: string;
  lines: PreviewLine[];
  /** Macros of the lines that are in the catalog; `missing` lists the ones that could not be counted. */
  nutrition: RecipeNutritionSummary;
  duplicateName: boolean;
}

const NEW_INGREDIENT_REASON = "nowy składnik, brak wartości odżywczych";

/**
 * The draft card's text: name and servings, ingredients, steps, the macros in total and per serving,
 * what was left out of the macros and why, and a warning about a recipe with the same name. Pure.
 */
export function renderRecipePreview(preview: RecipePreview): string {
  const sections: string[] = [`Dodać przepis „${preview.name}” (${servingsLabel(preview.servings)})?`];

  sections.push(
    [
      "Składniki:",
      ...preview.lines.map(
        (line) => `- ${amountLabel(line.quantity, line.unit)} ${line.name}${line.isNew ? " (nowy składnik)" : ""}`,
      ),
    ].join("\n"),
  );

  if (preview.steps !== "") {
    sections.push(`Kroki:\n${preview.steps}`);
  }

  const skipped = [
    ...preview.lines.filter((line) => line.isNew).map((line) => `${line.name} (${NEW_INGREDIENT_REASON})`),
    ...preview.nutrition.missing.map(
      (missing) => `${missing.ingredientName ?? "nieznany składnik"} (${missingReasonLabel(missing.reason)})`,
    ),
  ];
  const counted = preview.lines.length - skipped.length;
  const macroLines: string[] = [];
  if (counted > 0) {
    const total = formatMacros(preview.nutrition.totals);
    const perServing = formatMacros(preview.nutrition.perServing);
    macroLines.push(
      `Makro łącznie: ${total.kcal} kcal · B ${total.protein} g · T ${total.fat} g · W ${total.carbs} g`,
      `Na porcję: ${perServing.kcal} kcal · B ${perServing.protein} g · T ${perServing.fat} g · W ${perServing.carbs} g`,
    );
  } else {
    macroLines.push("Makro: nie da się wyliczyć.");
  }
  if (skipped.length > 0) {
    macroLines.push(`Nie wliczono do makro: ${skipped.join(", ")}.`);
  }
  sections.push(macroLines.join("\n"));

  if (preview.duplicateName) {
    sections.push("Masz już przepis o tej nazwie.");
  }

  return sections.join("\n\n");
}

/** Resolves the proposed lines against the catalog and the library, then renders the draft text. */
async function summarizeAddRecipe(input: AddRecipeInput, ctx: AssistantActionContext): Promise<string> {
  const recipe = parseRecipe(input);
  const [catalogNames, duplicateName] = await Promise.all([
    listIngredientNames(ctx.supabase),
    recipeNameExists(ctx.supabase, recipe.name),
  ]);
  const byName = new Map(catalogNames.map((ingredient) => [ingredient.name.toLowerCase(), ingredient]));

  const lines: PreviewLine[] = [];
  const known: QuantityLine[] = [];
  for (const line of recipe.ingredients) {
    const name = lineName(line);
    const match = byName.get(name.toLowerCase());
    lines.push({ name: match?.name ?? name, quantity: line.quantity, unit: line.unit, isNew: match === undefined });
    if (match) {
      known.push({ ingredientId: match.id, quantity: line.quantity, unit: line.unit });
    }
  }

  const catalog = await loadIngredientCatalog(
    ctx.supabase,
    known.map((line) => line.ingredientId),
  );
  return renderRecipePreview({
    name: recipe.name,
    servings: recipe.servings,
    steps: recipe.steps,
    lines,
    nutrition: summarizeRecipe(known, recipe.servings, catalog),
    duplicateName,
  });
}

/**
 * The message on the approved draft's card. A recipe whose macros are incomplete says so instead of
 * quoting a misleadingly low kcal.
 */
export function recipeSavedMessage(name: string, summary: RecipeNutritionSummary | null): string {
  const saved = `Dodano przepis „${name}”`;
  if (summary === null) {
    return `${saved}.`;
  }
  if (!summary.complete) {
    return `${saved}. Makro jest niepełne — nie wszystkie składniki mają wartości odżywcze w katalogu.`;
  }
  return `${saved} (${formatMacros(summary.perServing).kcal} kcal na porcję).`;
}

async function executeAddRecipe(ctx: AssistantActionContext, input: AddRecipeInput): Promise<{ message: string }> {
  const recipe = parseRecipe(input);

  let recipeId: string;
  try {
    recipeId = await saveRecipe(ctx.supabase, null, recipe);
  } catch (error) {
    // The member sees a Polish message on the draft.
    log.error("Saving the assistant's recipe failed", { error });
    throw new Error("Nie udało się zapisać przepisu. Spróbuj ponownie.", { cause: error });
  }

  // The recipe is saved; failing to read it back only costs the macros in the message.
  let summary: RecipeNutritionSummary | null = null;
  try {
    summary = (await getRecipe(ctx.supabase, recipeId))?.summary ?? null;
  } catch (error) {
    // The message goes without macros.
    log.error("Reading back the assistant's recipe failed", { error });
  }
  return { message: recipeSavedMessage(recipe.name, summary) };
}

export const addRecipeAction: AssistantAction<AddRecipeInput> = {
  name: "add_recipe",
  description:
    "Proponuje dodanie przepisu do biblioteki użytkownika; przepis zapisze się dopiero po zatwierdzeniu szkicu. " +
    "Wywołaj to narzędzie tylko wtedy, gdy znasz nazwę przepisu, liczbę porcji oraz ilość z jednostką każdego składnika. " +
    "Jeśli czegoś brakuje, zapytaj użytkownika — nie zgaduj i nie wymyślaj ilości. " +
    "Nazwy składników najpierw sprawdź narzędziem find_ingredients i użyj nazw z katalogu dosłownie; składnik spoza katalogu zapisze się bez wartości odżywczych.",
  inputSchema: addRecipeInputSchema,
  summarize: summarizeAddRecipe,
  // The card says which ingredients are new and left out of the macros; the model's reply must agree with it.
  summaryForModel: true,
  execute: executeAddRecipe,
};
