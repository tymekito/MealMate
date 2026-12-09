import type { APIRoute } from "astro";
import { log } from "@/lib/log";
import { isPlanDate, type PlanErrorKey } from "@/lib/services/meal-plan";
import { removeMealFromPlan } from "@/lib/services/meal-plan-repository";
import { createClient } from "@/lib/supabase";

export const prerender = false;

/**
 * The day to return to. Only a date that passed `isPlanDate` reaches `Location` (no open redirect);
 * anything else falls back to `/plan`, which redirects to today.
 */
function planDayPath(date: FormDataEntryValue | null): string {
  return typeof date === "string" && isPlanDate(date) ? `/plan/${date}` : "/plan";
}

/** Removes a meal from the member's plan (any day, also past ones), then returns to that day. */
export const POST: APIRoute = async (context) => {
  if (!context.locals.user) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }

  const supabase = createClient(context.request.headers, context.cookies);
  if (!supabase) {
    return Response.json({ error: "not_configured" }, { status: 503 });
  }

  let form: FormData;
  try {
    form = await context.request.formData();
  } catch {
    // Not a form body (wrong content type, empty or malformed): no day to return to.
    return context.redirect("/plan?error=remove_failed", 303);
  }
  const back = planDayPath(form.get("date"));
  const failed = (key: PlanErrorKey) => context.redirect(`${back}?error=${key}`, 303);

  let removed: boolean;
  try {
    // A malformed id cannot match a row: `removeMealFromPlan` returns false for it.
    removed = await removeMealFromPlan(supabase, context.params.id ?? "");
  } catch (error) {
    // The member gets a generic error.
    log.error("Removing a meal from the plan failed", { mealId: context.params.id, error });
    return failed("remove_failed");
  }
  if (!removed) {
    return failed("not_found");
  }

  return context.redirect(`${back}?removed=1`, 303);
};
