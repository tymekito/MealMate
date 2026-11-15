import type { APIRoute } from "astro";
import { shoppingErrorMessage, shoppingInputSchema, type ShoppingErrorKey } from "@/lib/services/shopping-list";
import { createShoppingList, NoPlannedMealsError } from "@/lib/services/shopping-list-repository";
import { createClient } from "@/lib/supabase";

export const prerender = false;

const NEW_LIST_PAGE = "/shopping/new";

/** The validation errors with their own key; any other failed check is `invalid`. */
const VALIDATION_ERROR_KEYS = ["no_days", "too_many_days"] as const satisfies readonly ShoppingErrorKey[];

/**
 * The `?error=` key for a failed `shoppingInputSchema` check. The schema reports Polish messages
 * only, and `shoppingErrorMessage` returns the same texts for `no_days` and `too_many_days`, so the
 * message identifies the key.
 */
function validationErrorKey(messages: readonly string[]): ShoppingErrorKey {
  return VALIDATION_ERROR_KEYS.find((key) => messages.includes(shoppingErrorMessage(key) ?? "")) ?? "invalid";
}

/**
 * Creates the member's shopping list from the meals planned on the chosen days (in place of their
 * current list), then shows it. Errors go back to the form with a key; every redirect goes to a
 * fixed address, so nothing from the form reaches `Location`.
 */
export const POST: APIRoute = async (context) => {
  if (!context.locals.user) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }

  const supabase = createClient(context.request.headers, context.cookies);
  if (!supabase) {
    return Response.json({ error: "not_configured" }, { status: 503 });
  }

  const failed = (key: ShoppingErrorKey) => context.redirect(`${NEW_LIST_PAGE}?error=${key}`, 303);

  let form: FormData;
  try {
    form = await context.request.formData();
  } catch {
    // Not a form body (wrong content type, empty or malformed): nothing to validate.
    return failed("invalid");
  }

  const parsed = shoppingInputSchema.safeParse({ dates: form.getAll("dates") });
  if (!parsed.success) {
    return failed(validationErrorKey(parsed.error.issues.map((issue) => issue.message)));
  }

  try {
    await createShoppingList(supabase, parsed.data.dates);
  } catch (error) {
    if (error instanceof NoPlannedMealsError) {
      return failed("no_meals");
    }
    // eslint-disable-next-line no-console -- server-side log; the member gets a generic error
    console.error("Creating a shopping list failed", error);
    return failed("save_failed");
  }

  return context.redirect("/shopping?created=1", 303);
};
