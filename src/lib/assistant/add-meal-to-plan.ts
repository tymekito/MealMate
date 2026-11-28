import { z } from "zod";
import { DraftRejectedError, type AssistantAction, type AssistantActionContext } from "@/lib/assistant/actions";
import { pickTargetForDate, todayInAppTimeZone } from "@/lib/services/daily-targets";
import { listTargets } from "@/lib/services/daily-targets-repository";
import { loadIngredientCatalog } from "@/lib/services/ingredient-catalog";
import {
  mealPlanInputSchema,
  relativeDayLabel,
  servingsLabel,
  summarizeDay,
  summarizePlanMeal,
} from "@/lib/services/meal-plan";
import {
  PlanRecipeNotFoundError,
  addMealsToPlan,
  loadPlanEntries,
  loadRecipesForPlan,
  type PlannedRecipe,
} from "@/lib/services/meal-plan-repository";
import { matchRecipeName, type RecipeRef } from "@/lib/services/recipe-match";
import { listRecipeNames } from "@/lib/services/recipes-repository";
import { formatShortDate, mealsCountLabel } from "@/lib/services/shopping-list";
import type { DailyTarget, IngredientCatalog, PlanEntry } from "@/types";

/*
 * The chat command "add meals to the plan". The model names the recipes it heard (by the member's
 * words, it knows no ids) and the days; the member sees a draft with each meal and the day's total
 * against the target, and approves it; only then `execute` writes the meals through `addMealsToPlan`,
 * the same table as the plan form. A name that matches no recipe or several recipes never becomes a
 * draft: the assistant is told which, and asks the member.
 */

/** Most meals one command may add: a week of three meals a day. */
export const MAX_MEALS = 21;

/** Servings when the member names none; the plan form's default. */
export const DEFAULT_SERVINGS = 1;

/** Most recipe names listed to the model when a phrase fits several. */
const MAX_CANDIDATES_LISTED = 8;

/*
 * The schema the model sees. It holds no limits (min / max / length / format): strict tools may
 * reject those keywords, so the rules live in the refinement below, which applies the plan form's own
 * field schemas. Servings are optional: the model leaves them out when the member names none.
 */
const modelMealSchema = z.object({
  recipe: z
    .string()
    .describe(
      "Nazwa przepisu z biblioteki użytkownika, w mianowniku i tak, jak jest w bibliotece, np. „owsianka”, „kurczak w curry” (nie „owsiankę”).",
    ),
  date: z.string().describe("Dzień posiłku w formacie RRRR-MM-DD."),
  servings: z
    .number()
    .optional()
    .describe("Liczba porcji od 0,5 do 20, co 0,5. Pomiń, jeśli użytkownik jej nie podał (domyślnie 1)."),
});

const modelPlanSchema = z.object({
  meals: z
    .array(modelMealSchema)
    .describe(`Posiłki do dodania do planu: co najmniej jeden, najwyżej ${String(MAX_MEALS)}.`),
});

/** What the model may send: meals that pass the plan form's rules for the day and the servings. */
export const addMealToPlanInputSchema = modelPlanSchema.superRefine((input, ctx) => {
  if (input.meals.length === 0) {
    ctx.addIssue({ code: "custom", message: "Podaj co najmniej jeden posiłek.", path: ["meals"] });
  }
  if (input.meals.length > MAX_MEALS) {
    ctx.addIssue({
      code: "custom",
      message: `Można dodać najwyżej ${String(MAX_MEALS)} posiłków naraz.`,
      path: ["meals"],
    });
  }

  input.meals.forEach((meal, index) => {
    if (meal.recipe.trim() === "") {
      ctx.addIssue({ code: "custom", message: "Podaj nazwę przepisu.", path: ["meals", index, "recipe"] });
    }
    // One message per field: the form's servings check reports the same text for range and for step.
    const date = mealPlanInputSchema.shape.date.safeParse(meal.date);
    if (!date.success) {
      ctx.addIssue({ code: "custom", message: date.error.issues[0].message, path: ["meals", index, "date"] });
    }
    if (meal.servings !== undefined) {
      const servings = mealPlanInputSchema.shape.servings.safeParse(meal.servings);
      if (!servings.success) {
        ctx.addIssue({ code: "custom", message: servings.error.issues[0].message, path: ["meals", index, "servings"] });
      }
    }
  });
});

export type AddMealToPlanInput = z.infer<typeof addMealToPlanInputSchema>;

/** A requested meal with the recipe phrase trimmed and the servings defaulted. */
export interface RequestedMeal {
  phrase: string;
  date: string;
  servings: number;
}

/** The input as the requests the command works on (the stored payload stays as the model sent it). */
export function toRequestedMeals(input: AddMealToPlanInput): RequestedMeal[] {
  return input.meals.map((meal) => ({
    phrase: meal.recipe.trim(),
    date: meal.date,
    servings: meal.servings ?? DEFAULT_SERVINGS,
  }));
}

/** A requested meal whose recipe was found. */
export interface ResolvedMeal {
  recipeId: string;
  recipeName: string;
  date: string;
  servings: number;
}

/** A phrase that does not name exactly one recipe. */
export type MealProblem =
  { kind: "none"; phrase: string } | { kind: "ambiguous"; phrase: string; candidates: RecipeRef[] };

export type MealResolution = { ok: true; meals: ResolvedMeal[] } | { ok: false; problems: MealProblem[] };

/**
 * Matches every requested meal's phrase against the member's recipes. Succeeds only when each phrase
 * names exactly one recipe; otherwise lists the problems, one per distinct phrase in order of first
 * appearance. Pure: the caller loads the recipes.
 */
export function resolveMeals(recipes: readonly RecipeRef[], requested: readonly RequestedMeal[]): MealResolution {
  const problems = new Map<string, MealProblem>();
  const meals: ResolvedMeal[] = [];

  for (const request of requested) {
    const match = matchRecipeName(recipes, request.phrase);
    if (match.kind === "found") {
      meals.push({
        recipeId: match.recipe.id,
        recipeName: match.recipe.name,
        date: request.date,
        servings: request.servings,
      });
    } else if (!problems.has(request.phrase)) {
      problems.set(
        request.phrase,
        match.kind === "none"
          ? { kind: "none", phrase: request.phrase }
          : { kind: "ambiguous", phrase: request.phrase, candidates: match.candidates },
      );
    }
  }

  return problems.size === 0 ? { ok: true, meals } : { ok: false, problems: [...problems.values()] };
}

function candidateNames(candidates: readonly RecipeRef[]): string {
  const listed = candidates.slice(0, MAX_CANDIDATES_LISTED).map((candidate) => candidate.name);
  const more = candidates.length - listed.length;
  return more > 0 ? `${listed.join(", ")} (i ${String(more)} innych)` : listed.join(", ");
}

/** What the model is told about a problem: the cause and what to do, so it can ask the member. */
export function problemForModel(problem: MealProblem): string {
  if (problem.kind === "none") {
    return `Nie ma przepisu pasującego do „${problem.phrase}”.`;
  }
  return `„${problem.phrase}” pasuje do kilku przepisów: ${candidateNames(problem.candidates)}. Zapytaj użytkownika, o który chodzi.`;
}

/** What the member sees on a draft that failed because the library changed since the proposal. */
export function problemForMember(problem: MealProblem): string {
  return problem.kind === "none"
    ? `Nie ma już przepisu „${problem.phrase}”.`
    : `„${problem.phrase}” pasuje teraz do kilku przepisów.`;
}

/** One meal of the draft: what it will add and its kcal for the servings. */
export interface MealPreviewLine {
  date: string;
  recipeName: string;
  servings: number;
  kcal: number;
  /** Some ingredient of the recipe could not be counted: the kcal are a lower bound. */
  complete: boolean;
}

/** A day the command adds to, with its total after adding against the target in effect. */
export interface DayPreview {
  date: string;
  totalKcal: number;
  /** `null` when the member has no target for that day yet. */
  targetKcal: number | null;
  overKcal: number;
  /** Every meal of the day (the planned ones and the new ones) was counted fully. */
  complete: boolean;
}

/** A recipe the day already has in its plan. */
export interface DuplicatePreview {
  date: string;
  recipeName: string;
}

export interface MealPlanPreview {
  today: string;
  /** In day order, and within a day in the order given. */
  meals: MealPreviewLine[];
  days: DayPreview[];
  duplicates: DuplicatePreview[];
}

export interface MealPlanPreviewInput {
  today: string;
  meals: readonly ResolvedMeal[];
  recipes: ReadonlyMap<string, PlannedRecipe>;
  /** The member's plan entries on the affected days, as they are now. */
  entries: readonly PlanEntry[];
  targets: DailyTarget[];
  catalog: IngredientCatalog;
}

/**
 * What the draft shows: each new meal counted like a planned one (the same `summarizePlanMeal`), and
 * each affected day's total with the new meals added, against the target in effect that day. Pure.
 * Throws when a resolved recipe is missing from `recipes` (deleted between the lookups).
 */
export function buildMealPlanPreview(input: MealPlanPreviewInput): MealPlanPreview {
  const newEntries = input.meals.map((meal, index): PlanEntry => {
    const recipe = input.recipes.get(meal.recipeId);
    if (recipe === undefined) {
      throw new DraftRejectedError(`Przepis „${meal.recipeName}” zniknął z biblioteki. Spróbuj jeszcze raz.`);
    }
    return {
      id: `new-${String(index)}`,
      date: meal.date,
      servings: meal.servings,
      recipeId: meal.recipeId,
      name: recipe.name,
      recipe: { servings: recipe.servings, lines: recipe.lines },
    };
  });

  const meals: MealPreviewLine[] = newEntries
    .map((entry) => {
      const meal = summarizePlanMeal(entry, input.catalog);
      return {
        date: entry.date,
        recipeName: entry.name,
        servings: entry.servings,
        kcal: Math.round(meal.nutrition?.kcal ?? 0),
        complete: meal.status === "ok",
      };
    })
    .map((line, index) => ({ line, index }))
    .sort((a, b) => a.line.date.localeCompare(b.line.date) || a.index - b.index)
    .map(({ line }) => line);

  const dates = [...new Set(newEntries.map((entry) => entry.date))].sort();
  const days = dates.map((date): DayPreview => {
    const planned = input.entries.filter((entry) => entry.date === date);
    const added = newEntries.filter((entry) => entry.date === date);
    const day = summarizeDay(
      date,
      [...planned, ...added].map((entry) => summarizePlanMeal(entry, input.catalog)),
      pickTargetForDate(input.targets, date),
    );
    return {
      date,
      totalKcal: Math.round(day.totals.kcal),
      targetKcal: day.kcal?.targetKcal ?? null,
      overKcal: day.kcal?.overKcal ?? 0,
      complete: day.complete,
    };
  });

  const duplicates: DuplicatePreview[] = [];
  for (const entry of newEntries) {
    const already = input.entries.some((planned) => planned.date === entry.date && planned.recipeId === entry.recipeId);
    if (already && !duplicates.some((d) => d.date === entry.date && d.recipeName === entry.name)) {
      duplicates.push({ date: entry.date, recipeName: entry.name });
    }
  }

  return { today: input.today, meals, days, duplicates };
}

function dayLabel(date: string, today: string): string {
  const relative = relativeDayLabel(date, today);
  return relative === null ? formatShortDate(date) : `${relative}, ${formatShortDate(date)}`;
}

/**
 * The draft card's text: the meals (day, recipe, servings, kcal), each affected day's total after
 * adding against its target, and a warning for each recipe the day already has. Pure.
 */
export function renderMealPlanPreview(preview: MealPlanPreview): string {
  const sections: string[] = [
    [
      `Dodać do planu ${mealsCountLabel(preview.meals.length)}?`,
      ...preview.meals.map(
        (meal) =>
          `- ${dayLabel(meal.date, preview.today)}: ${meal.recipeName} — ${servingsLabel(meal.servings)}, ${String(meal.kcal)} kcal${meal.complete ? "" : " (makro niepełne)"}`,
      ),
    ].join("\n"),
  ];

  sections.push(
    preview.days
      .map((day) => {
        const total =
          day.targetKcal === null
            ? `${String(day.totalKcal)} kcal (brak celu)`
            : `${String(day.totalKcal)} z ${String(day.targetKcal)} kcal${
                day.overKcal > 0 ? ` (o ${String(day.overKcal)} kcal ponad cel)` : ""
              }`;
        return `Po dodaniu — ${dayLabel(day.date, preview.today)}: ${total}${day.complete ? "" : " (suma niepełna)"}`;
      })
      .join("\n"),
  );

  if (preview.duplicates.length > 0) {
    sections.push(
      preview.duplicates
        .map((d) => `Uwaga: „${d.recipeName}” jest już w planie na ${dayLabel(d.date, preview.today)}.`)
        .join("\n"),
    );
  }

  return sections.join("\n\n");
}

/** Loads the member's recipe names and resolves the requested meals against them. */
async function resolveForMember(ctx: AssistantActionContext, requested: readonly RequestedMeal[]) {
  return resolveMeals(await listRecipeNames(ctx.supabase), requested);
}

/** Resolves the recipes, reads what the preview needs in a fixed number of queries, and renders the draft text. */
async function summarizeAddMealToPlan(input: AddMealToPlanInput, ctx: AssistantActionContext): Promise<string> {
  const resolution = await resolveForMember(ctx, toRequestedMeals(input));
  if (!resolution.ok) {
    throw new DraftRejectedError(resolution.problems.map(problemForModel).join("\n"));
  }
  const { meals } = resolution;

  const dates = [...new Set(meals.map((meal) => meal.date))].sort();
  const recipeIds = [...new Set(meals.map((meal) => meal.recipeId))];
  const [recipes, entries, targets] = await Promise.all([
    loadRecipesForPlan(ctx.supabase, recipeIds),
    loadPlanEntries(ctx.supabase, dates),
    listTargets(ctx.supabase),
  ]);
  const catalog = await loadIngredientCatalog(ctx.supabase, [
    ...[...recipes.values()].flatMap((recipe) => recipe.lines.map((line) => line.ingredientId)),
    ...entries.flatMap((entry) => entry.recipe?.lines.map((line) => line.ingredientId) ?? []),
  ]);

  return renderMealPlanPreview(
    buildMealPlanPreview({ today: todayInAppTimeZone(), meals, recipes, entries, targets, catalog }),
  );
}

/** The message on the approved draft's card. */
export function mealsAddedMessage(count: number): string {
  return `Dodano do planu: ${mealsCountLabel(count)}. Zobaczysz je na stronie Plan.`;
}

async function executeAddMealToPlan(
  ctx: AssistantActionContext,
  input: AddMealToPlanInput,
): Promise<{ message: string }> {
  // The proposal's lookup is a snapshot: the names are resolved again, so a changed library cannot
  // put a meal on the wrong recipe.
  const resolution = await resolveForMember(ctx, toRequestedMeals(input));
  if (!resolution.ok) {
    throw new Error(
      `Biblioteka przepisów zmieniła się od propozycji. ${resolution.problems.map(problemForMember).join(" ")} Spróbuj ponownie.`,
    );
  }

  try {
    const inputs = resolution.meals.map((meal) =>
      mealPlanInputSchema.parse({ date: meal.date, recipeId: meal.recipeId, servings: meal.servings }),
    );
    const { ids } = await addMealsToPlan(ctx.supabase, inputs);
    return { message: mealsAddedMessage(ids.length) };
  } catch (error) {
    if (error instanceof PlanRecipeNotFoundError) {
      throw new Error("Nie znaleziono przepisu. Spróbuj ponownie.", { cause: error });
    }
    // eslint-disable-next-line no-console -- server-side log; the member sees a Polish message on the draft
    console.error("Adding the assistant's meals to the plan failed", error);
    throw new Error("Nie udało się dodać posiłków do planu. Spróbuj ponownie.", { cause: error });
  }
}

export const addMealToPlanAction: AssistantAction<AddMealToPlanInput> = {
  name: "add_meal_to_plan",
  description:
    "Proponuje dodanie posiłków (przepisów z biblioteki użytkownika) do planu wskazanych dni; posiłki zapiszą się dopiero po zatwierdzeniu szkicu. " +
    "Wywołaj to narzędzie tylko wtedy, gdy znasz przepis i dzień każdego posiłku. " +
    "Jeśli czegoś brakuje, zapytaj użytkownika — nie zgaduj. Gdy narzędzie odpowie listą pasujących przepisów, zapytaj użytkownika, o który chodzi.",
  inputSchema: addMealToPlanInputSchema,
  summarize: summarizeAddMealToPlan,
  execute: executeAddMealToPlan,
};
