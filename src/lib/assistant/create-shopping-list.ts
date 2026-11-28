import { z } from "zod";
import { DraftRejectedError, type AssistantAction, type AssistantActionContext } from "@/lib/assistant/actions";
import { todayInAppTimeZone } from "@/lib/services/daily-targets";
import { relativeDayLabel, shiftDate } from "@/lib/services/meal-plan";
import {
  LIST_WINDOW_DAYS,
  checkedProgress,
  formatShoppingItem,
  formatShortDate,
  mealsCountLabel,
  shoppingInputSchema,
} from "@/lib/services/shopping-list";
import {
  NoPlannedMealsError,
  buildShoppingDraft,
  createShoppingList,
  getCurrentShoppingList,
} from "@/lib/services/shopping-list-repository";
import type { PlanEntry, ShoppingList, ShoppingListDraft } from "@/types";

/*
 * The chat command "create a shopping list for the chosen days". The model turns the member's words
 * into dates; the member sees a draft with the days, the number of items and a warning that the
 * current list will be replaced, and approves it; only then `execute` builds the list through
 * `createShoppingList`, the same path as the `/shopping/new` form.
 */

/*
 * The schema the model sees: a list of dates and nothing else. It holds no limits, since strict
 * tools may reject those keywords; the rules (valid dates, 1-14 days) live in `shoppingInputSchema`,
 * which the refinement below applies and `z.toJSONSchema` leaves out. The window (today to today + 13)
 * is checked when the draft is proposed, not here: this schema also runs on approval, and a draft
 * approved after midnight must not fail because "today" moved.
 */
const modelListSchema = z.object({
  dates: z
    .array(z.string())
    .describe(
      "Dni, dla których powstanie lista, w formacie RRRR-MM-DD: od dzisiaj do dzisiaj + 13 dni, najwyżej 14 dni.",
    ),
});

/** What the model may send: days that pass every rule of the shopping list form. */
export const createShoppingListInputSchema = modelListSchema.superRefine((input, ctx) => {
  const parsed = shoppingInputSchema.safeParse({ dates: input.dates });
  if (parsed.success) {
    return;
  }
  for (const issue of parsed.error.issues) {
    ctx.addIssue({ code: "custom", message: issue.message, path: issue.path });
  }
});

export type CreateShoppingListInput = z.infer<typeof createShoppingListInputSchema>;

/** The unique, ascending days of a validated input (what the list is built from). */
function normalizeDates(input: CreateShoppingListInput): string[] {
  return shoppingInputSchema.parse({ dates: input.dates }).dates;
}

/**
 * Why `dates` cannot be the list's days: the first one outside the days the `/shopping/new` form
 * offers (today to today + 13). `null` when all fit. Pure.
 */
export function listWindowError(dates: readonly string[], today: string): string | null {
  const last = shiftDate(today, LIST_WINDOW_DAYS - 1);
  const outside = dates.find((date) => date < today || date > last);
  if (outside === undefined) {
    return null;
  }
  return `Lista może obejmować tylko dni od ${today} do ${last}, a ${outside} jest poza tym zakresem.`;
}

/** "1 dzień", "2 dni"; a list covers at most 14 days, so no further forms are needed. */
function daysLabel(n: number): string {
  return n === 1 ? "1 dzień" : `${String(n)} dni`;
}

/** "1 pozycja", "2 pozycje", "5 pozycji", "22 pozycje". */
export function itemsLabel(n: number): string {
  const lastDigit = n % 10;
  const lastTwoDigits = n % 100;
  let noun = "pozycji";
  if (n === 1) {
    noun = "pozycja";
  } else if (lastDigit >= 2 && lastDigit <= 4 && (lastTwoDigits < 12 || lastTwoDigits > 14)) {
    noun = "pozycje";
  }
  return `${String(n)} ${noun}`;
}

/** What the draft shows about the list that would be created. */
export interface ShoppingPreview {
  today: string;
  /** Every requested day, ascending, with the meals planned on it. */
  days: { date: string; meals: number }[];
  itemCount: number;
  /** Items with a quantity that has no grams (no conversion, unknown ingredient). */
  incompleteItems: number;
  /** Meals whose recipe was deleted: they cannot contribute to the list. */
  deletedRecipeMeals: number;
  /**
   * Progress of the list this one would replace; `null` when the member has none, `"unknown"` when
   * it could not be read (the warning is then shown without numbers).
   */
  current: { checked: number; total: number } | "unknown" | null;
}

/** Resolves the built list, the plan entries and the current list into what the draft shows. Pure. */
export function buildShoppingPreview(
  dates: readonly string[],
  today: string,
  draft: ShoppingListDraft,
  entries: readonly PlanEntry[],
  current: ShoppingList | "unknown" | null,
): ShoppingPreview {
  return {
    today,
    days: dates.map((date) => ({ date, meals: entries.filter((entry) => entry.date === date).length })),
    itemCount: draft.items.length,
    incompleteItems: draft.items.filter((item) => formatShoppingItem(item).hasGap).length,
    deletedRecipeMeals: draft.gaps.length,
    current: current === null || current === "unknown" ? current : checkedProgress(current.items),
  };
}

/**
 * The draft card's text: the days with their meals (days without any are marked as skipped), how many
 * items the list will have, what is missing from it, and a warning that the current list is replaced. Pure.
 */
export function renderShoppingPreview(preview: ShoppingPreview): string {
  const sections: string[] = [`Utworzyć listę zakupów na ${daysLabel(preview.days.length)}?`];

  sections.push(
    preview.days
      .map(({ date, meals }) => {
        const relative = relativeDayLabel(date, preview.today);
        const label = relative === null ? formatShortDate(date) : `${relative}, ${formatShortDate(date)}`;
        return `- ${label} — ${mealsCountLabel(meals)}${meals === 0 ? " (pominięty)" : ""}`;
      })
      .join("\n"),
  );

  const summary = [`Na liście: ${itemsLabel(preview.itemCount)}.`];
  if (preview.deletedRecipeMeals > 0) {
    summary.push(`Pominięte posiłki z usuniętych przepisów: ${String(preview.deletedRecipeMeals)}.`);
  }
  if (preview.incompleteItems > 0) {
    summary.push(`Pozycje z brakami (bez przelicznika lub nieznany składnik): ${String(preview.incompleteItems)}.`);
  }
  sections.push(summary.join("\n"));

  if (preview.current === "unknown") {
    sections.push("Uwaga: zastąpi Twoją obecną listę.");
  } else if (preview.current !== null) {
    const { checked, total } = preview.current;
    sections.push(`Uwaga: zastąpi Twoją obecną listę (${String(checked)} z ${String(total)} pozycji odhaczone).`);
  }

  return sections.join("\n\n");
}

/**
 * The list the new one would replace, only for the draft's warning: an unreadable list (for example a
 * corrupt stored row) must not stop the member from creating a new one, so it becomes `"unknown"`.
 */
async function readCurrentList(ctx: AssistantActionContext): Promise<ShoppingList | "unknown" | null> {
  try {
    return await getCurrentShoppingList(ctx.supabase);
  } catch (error) {
    // eslint-disable-next-line no-console -- server-side log; the draft warns without the list's progress
    console.error("Reading the current shopping list for a draft failed", error);
    return "unknown";
  }
}

/** Reads the plan and the current list for `dates` and renders the draft text. */
async function summarizeCreateShoppingList(
  input: CreateShoppingListInput,
  ctx: AssistantActionContext,
): Promise<string> {
  const dates = normalizeDates(input);
  const today = todayInAppTimeZone();

  const windowError = listWindowError(dates, today);
  if (windowError !== null) {
    throw new DraftRejectedError(windowError);
  }

  const [{ draft, entries }, current] = await Promise.all([
    buildShoppingDraft(ctx.supabase, dates),
    readCurrentList(ctx),
  ]);
  if (entries.length === 0) {
    throw new DraftRejectedError("W wybranych dniach nie ma zaplanowanych posiłków.");
  }
  // Every meal's recipe was deleted: approving would replace the member's list with an empty one.
  if (draft.items.length === 0) {
    throw new DraftRejectedError(
      "Posiłki w wybranych dniach pochodzą z usuniętych przepisów — nie ma z czego zrobić listy.",
    );
  }

  return renderShoppingPreview(buildShoppingPreview(dates, today, draft, entries, current));
}

/**
 * The message on the approved draft's card. A list with incomplete items says so, so the member
 * knows to look at the markings.
 */
export function shoppingListCreatedMessage(draft: ShoppingListDraft): string {
  const created = `Utworzono listę zakupów: ${itemsLabel(draft.items.length)} na ${daysLabel(draft.dates.length)}. Znajdziesz ją na stronie Zakupy.`;
  const incomplete = draft.gaps.length > 0 || draft.items.some((item) => formatShoppingItem(item).hasGap);
  return incomplete ? `${created} Część pozycji jest niepełna — sprawdź oznaczenia na liście.` : created;
}

async function executeCreateShoppingList(
  ctx: AssistantActionContext,
  input: CreateShoppingListInput,
): Promise<{ message: string }> {
  const dates = normalizeDates(input);

  try {
    const { draft } = await createShoppingList(ctx.supabase, dates);
    return { message: shoppingListCreatedMessage(draft) };
  } catch (error) {
    if (error instanceof NoPlannedMealsError) {
      throw new Error("W wybranych dniach nie ma już zaplanowanych posiłków.", { cause: error });
    }
    // eslint-disable-next-line no-console -- server-side log; the member sees a Polish message on the draft
    console.error("Creating the assistant's shopping list failed", error);
    throw new Error("Nie udało się utworzyć listy zakupów. Spróbuj ponownie.", { cause: error });
  }
}

export const createShoppingListAction: AssistantAction<CreateShoppingListInput> = {
  name: "create_shopping_list",
  description:
    "Proponuje utworzenie listy zakupów z posiłków zaplanowanych na podane dni; lista powstanie dopiero po zatwierdzeniu szkicu i zastąpi obecną listę użytkownika. " +
    "Wywołaj to narzędzie tylko wtedy, gdy wiesz, o jakie dni chodzi. " +
    "Jeśli nie wiesz, zapytaj użytkownika — nie zgaduj dni.",
  inputSchema: createShoppingListInputSchema,
  summarize: summarizeCreateShoppingList,
  execute: executeCreateShoppingList,
};
