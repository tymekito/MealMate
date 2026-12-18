import { z } from "zod";
import { Constants } from "@/db/database.types";
import type { AssistantAction, AssistantActionContext } from "@/lib/assistant/actions";
import { log } from "@/lib/log";
import { loadIngredientCatalog } from "@/lib/services/ingredient-catalog";
import type { IngredientOption } from "@/lib/services/recipe-form";
import {
  formatMacros,
  missingReasonLabel,
  recipeInputSchema,
  summarizeRecipe,
  unitLabel,
  type RecipeInput,
} from "@/lib/services/recipes";
import { getRecipe, listIngredientOptions, recipeNameExists, saveRecipe } from "@/lib/services/recipes-repository";
import { formatQuantity, unitAmountLabel } from "@/lib/services/shopping-list";
import type { CatalogIngredient, MeasureUnit, NutritionValues, QuantityLine, RecipeNutritionSummary } from "@/types";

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
const modelNutritionSchema = z
  .object({
    kcal: z.number().describe("Kalorie (kcal) na 100 g produktu."),
    protein: z.number().describe("Białko w gramach na 100 g produktu."),
    fat: z.number().describe("Tłuszcz w gramach na 100 g produktu."),
    carbs: z.number().describe("Węglowodany w gramach na 100 g produktu."),
  })
  .describe(
    "Wartości odżywcze składnika na 100 g produktu, tylko z wyniku calculate_ingredient_macros; pomiń, gdy brak.",
  );

const modelLineSchema = z.object({
  name: z.string().describe("Nazwa składnika po polsku, w mianowniku, np. „mąka pszenna”, „mleko 2%”."),
  quantity: z.number().describe("Ilość składnika w podanej jednostce; liczba większa od zera."),
  unit: z.enum(Constants.public.Enums.measure_unit).describe(`Jednostka ilości: ${UNIT_HELP}.`),
  nutrition: modelNutritionSchema.optional(),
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
 * The model's recipe as the recipe form's input: each ingredient by name (with its nutrition values when
 * given), steps defaulting to none, the source (when given) as the steps' last line.
 */
export function toRecipeInput(input: ModelRecipe): unknown {
  return {
    name: input.name,
    servings: input.servings,
    steps: stepsWithSource(input.steps, input.source),
    ingredients: input.ingredients.map((line) => ({
      newName: line.name,
      quantity: line.quantity,
      unit: line.unit,
      ...(line.nutrition === undefined ? {} : { nutrition: line.nutrition }),
    })),
  };
}

/** The `recipeInputSchema` path of an issue, renamed back to the model's field names (`nutrition` paths are the same). */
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

function nameKey(name: string): string {
  return name.trim().toLowerCase();
}

/**
 * The recipe without the `nutrition` of lines whose ingredient is already in the catalog with values.
 * `save_recipe` overwrites an ingredient's four values with any line's `nutrition`, and the catalog is shared, so an
 * estimate from a web search must never replace values that are already there. Other lines are left as they are. Pure.
 */
export function dropNutritionForFilledIngredients(recipe: RecipeInput, catalog: IngredientOption[]): RecipeInput {
  const filled = new Set(
    catalog.filter((ingredient) => ingredient.hasNutrition).map((ingredient) => nameKey(ingredient.name)),
  );
  return {
    ...recipe,
    ingredients: recipe.ingredients.map((line) => {
      if (line.nutrition === undefined || line.newName === undefined || !filled.has(nameKey(line.newName))) {
        return line;
      }
      const { nutrition: _dropped, ...rest } = line;
      return rest;
    }),
  };
}

/** The estimated values of each ingredient (by lower-case name) that some line carries `nutrition` for. */
function estimatesByName(recipe: RecipeInput): Map<string, NutritionValues> {
  const estimates = new Map<string, NutritionValues>();
  for (const line of recipe.ingredients) {
    if (line.nutrition !== undefined && line.newName !== undefined && !estimates.has(nameKey(line.newName))) {
      estimates.set(nameKey(line.newName), line.nutrition);
    }
  }
  return estimates;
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
  /** The ingredient is not in the catalog yet: saving the recipe adds it (with `estimate` as its values, if there is one). */
  isNew: boolean;
  /** Approximate values per 100 g from a web search that saving the recipe writes for this ingredient. */
  estimate?: NutritionValues;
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

function estimateLabel(estimate: NutritionValues): string {
  const { kcal, protein, fat, carbs } = estimate;
  return `(przybliżone makro z wyszukiwania w sieci: ${String(kcal)} kcal, B ${String(protein)} g, T ${String(fat)} g, W ${String(carbs)} g na 100 g)`;
}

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
        (line) =>
          `- ${amountLabel(line.quantity, line.unit)} ${line.name}${line.isNew ? " (nowy składnik)" : ""}${line.estimate === undefined ? "" : ` ${estimateLabel(line.estimate)}`}`,
      ),
    ].join("\n"),
  );

  if (preview.steps !== "") {
    sections.push(`Kroki:\n${preview.steps}`);
  }

  const skipped = [
    // A new ingredient with an estimate is counted (or listed below with its own reason) like a catalog one.
    ...preview.lines
      .filter((line) => line.isNew && line.estimate === undefined)
      .map((line) => `${line.name} (${NEW_INGREDIENT_REASON})`),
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
  const parsed = parseRecipe(input);
  const [options, duplicateName] = await Promise.all([
    listIngredientOptions(ctx.supabase),
    recipeNameExists(ctx.supabase, parsed.name),
  ]);
  // The same guard as on approval: the card shows only the values that will really be saved.
  const recipe = dropNutritionForFilledIngredients(parsed, options);
  const estimates = estimatesByName(recipe);
  const byName = new Map(options.map((ingredient) => [nameKey(ingredient.name), ingredient]));

  const lines: PreviewLine[] = [];
  const counted: QuantityLine[] = [];
  const newIngredients = new Map<string, CatalogIngredient>();
  const estimatesOfCatalogIngredients = new Map<string, NutritionValues>();
  for (const line of recipe.ingredients) {
    const name = lineName(line);
    const key = nameKey(name);
    const match = byName.get(key);
    const estimate = estimates.get(key);
    lines.push({
      name: match?.name ?? name,
      quantity: line.quantity,
      unit: line.unit,
      isNew: match === undefined,
      ...(estimate === undefined ? {} : { estimate }),
    });
    if (match) {
      counted.push({ ingredientId: match.id, quantity: line.quantity, unit: line.unit });
      if (estimate !== undefined) {
        estimatesOfCatalogIngredients.set(match.id, estimate);
      }
    } else if (estimate !== undefined) {
      // A temporary entry, so the estimate counts in the macros; it has no conversions of its own.
      const id = `new:${key}`;
      newIngredients.set(id, { id, name, nutritionPer100g: estimate, conversions: {} });
      counted.push({ ingredientId: id, quantity: line.quantity, unit: line.unit });
    }
  }

  const catalog = await loadIngredientCatalog(
    ctx.supabase,
    counted.filter((line) => !newIngredients.has(line.ingredientId)).map((line) => line.ingredientId),
  );
  for (const [id, ingredient] of newIngredients) {
    catalog.ingredients.set(id, ingredient);
  }
  // A catalog ingredient without values gets the estimate too (one with values never carries one, see the guard).
  for (const [id, estimate] of estimatesOfCatalogIngredients) {
    const loaded = catalog.ingredients.get(id);
    if (loaded !== undefined) {
      loaded.nutritionPer100g = estimate;
    }
  }
  return renderRecipePreview({
    name: recipe.name,
    servings: recipe.servings,
    steps: recipe.steps,
    lines,
    nutrition: summarizeRecipe(counted, recipe.servings, catalog),
    duplicateName,
  });
}

/**
 * The message on the approved draft's card. A recipe whose macros are incomplete says so instead of
 * quoting a misleadingly low kcal; ingredients whose values were saved from a web search are named as approximate.
 */
export function recipeSavedMessage(
  name: string,
  summary: RecipeNutritionSummary | null,
  estimatedIngredients: string[] = [],
): string {
  const saved = `Dodano przepis „${name}”`;
  let message: string;
  if (summary === null) {
    message = `${saved}.`;
  } else if (!summary.complete) {
    message = `${saved}. Makro jest niepełne — nie wszystkie składniki mają wartości odżywcze w katalogu.`;
  } else {
    message = `${saved} (${formatMacros(summary.perServing).kcal} kcal na porcję).`;
  }
  if (estimatedIngredients.length === 0) {
    return message;
  }
  return `${message} Makro składników: ${estimatedIngredients.join(", ")} to wartości przybliżone z wyszukiwania w sieci — sprawdź je na stronie przepisu.`;
}

/** The names of the ingredients `recipe` saves values for, in the catalog's wording where the catalog has them. */
function estimatedNames(recipe: RecipeInput, options: IngredientOption[]): string[] {
  const byName = new Map(options.map((ingredient) => [nameKey(ingredient.name), ingredient.name]));
  const names = new Map<string, string>();
  for (const line of recipe.ingredients) {
    if (line.nutrition !== undefined && line.newName !== undefined) {
      const key = nameKey(line.newName);
      names.set(key, byName.get(key) ?? line.newName);
    }
  }
  return [...names.values()];
}

async function executeAddRecipe(ctx: AssistantActionContext, input: AddRecipeInput): Promise<{ message: string }> {
  let recipe = parseRecipe(input);
  let options: IngredientOption[] = [];
  if (recipe.ingredients.some((line) => line.nutrition !== undefined)) {
    // Someone may have filled the values in since the draft was made; an estimate must not overwrite them.
    try {
      options = await listIngredientOptions(ctx.supabase);
    } catch (error) {
      // Without the read the guard cannot run, so nothing is saved; the member sees a Polish message on the draft.
      log.error("Reading the ingredient catalog before saving the assistant's recipe failed", { error });
      throw new Error("Nie udało się zapisać przepisu. Spróbuj ponownie.", { cause: error });
    }
    recipe = dropNutritionForFilledIngredients(recipe, options);
  }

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
  return { message: recipeSavedMessage(recipe.name, summary, estimatedNames(recipe, options)) };
}

export const addRecipeAction: AssistantAction<AddRecipeInput> = {
  name: "add_recipe",
  description:
    "Proponuje dodanie przepisu do biblioteki użytkownika; przepis zapisze się dopiero po zatwierdzeniu szkicu. " +
    "Wywołaj to narzędzie tylko wtedy, gdy znasz nazwę przepisu, liczbę porcji oraz ilość z jednostką każdego składnika. " +
    "Jeśli czegoś brakuje, zapytaj użytkownika — nie zgaduj i nie wymyślaj ilości. " +
    "Nazwy składników najpierw sprawdź narzędziem find_ingredients i użyj nazw z katalogu dosłownie. " +
    "Wartości odżywcze na 100 g (pole nutrition linii) podawaj wyłącznie z wyniku narzędzia calculate_ingredient_macros, dla składnika spoza katalogu albo z katalogu bez wartości; " +
    "bez nich składnik spoza katalogu zapisze się bez wartości odżywczych.",
  inputSchema: addRecipeInputSchema,
  summarize: summarizeAddRecipe,
  // The card says which ingredients are new, which have approximate values and what is left out of the macros; the model's reply must agree with it.
  summaryForModel: true,
  execute: executeAddRecipe,
};
