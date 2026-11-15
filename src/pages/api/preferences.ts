import type { APIRoute } from "astro";
import { dailyTargetInputSchema, todayInAppTimeZone } from "@/lib/services/daily-targets";
import { saveTargetFromToday } from "@/lib/services/daily-targets-repository";
import { createClient } from "@/lib/supabase";

export const prerender = false;

function settingsError(message: string): string {
  return `/settings?error=${encodeURIComponent(message)}`;
}

/** Saves the member's daily target as in effect from today, then returns to the settings page. */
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
    return context.redirect(settingsError("Nieprawidłowe dane formularza."));
  }
  const parsed = dailyTargetInputSchema.safeParse({
    kcalTarget: form.get("kcalTarget") ?? undefined,
    mealsPerDay: form.get("mealsPerDay") ?? undefined,
  });
  if (!parsed.success) {
    return context.redirect(settingsError(parsed.error.issues[0]?.message ?? "Nieprawidłowe dane."));
  }

  try {
    await saveTargetFromToday(supabase, parsed.data, todayInAppTimeZone());
  } catch {
    return context.redirect(settingsError("Nie udało się zapisać celu"));
  }

  return context.redirect("/settings?saved=1");
};
