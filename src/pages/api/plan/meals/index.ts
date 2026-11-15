import type { APIRoute } from "astro";
import { isPlanDate, mealPlanInputSchema, type PlanErrorKey } from "@/lib/services/meal-plan";
import { addMealToPlan, PlanRecipeNotFoundError } from "@/lib/services/meal-plan-repository";
import { createClient } from "@/lib/supabase";

export const prerender = false;

/**
 * Adds one of the member's recipes to the plan of a day, then returns to that day. Errors go back
 * to the day's add page. Only a date that passed `isPlanDate` reaches `Location` (no open
 * redirect); without one the member lands on `/plan`, which redirects to today.
 */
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
    // Not a form body (wrong content type, empty or malformed): nothing to validate.
    return context.redirect("/plan?error=invalid", 303);
  }
  const date = form.get("date");
  if (typeof date !== "string" || !isPlanDate(date)) {
    return context.redirect("/plan?error=invalid", 303);
  }
  const back = `/plan/${date}/add`;
  const failed = (key: PlanErrorKey) => context.redirect(`${back}?error=${key}`, 303);

  const parsed = mealPlanInputSchema.safeParse({
    date,
    recipeId: form.get("recipeId") ?? undefined,
    servings: form.get("servings") ?? undefined,
  });
  if (!parsed.success) {
    const servingsError = parsed.error.issues.some((issue) => issue.path[0] === "servings");
    return failed(servingsError ? "invalid_servings" : "invalid");
  }

  try {
    await addMealToPlan(supabase, parsed.data);
  } catch (error) {
    if (error instanceof PlanRecipeNotFoundError) {
      return failed("recipe_not_found");
    }
    // eslint-disable-next-line no-console -- server-side log; the member gets a generic error
    console.error("Adding a meal to the plan failed", error);
    return failed("save_failed");
  }

  return context.redirect(`/plan/${date}?added=1`, 303);
};
