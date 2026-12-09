import type { APIRoute } from "astro";
import { dailyTargetInputSchema, todayInAppTimeZone } from "@/lib/services/daily-targets";
import { saveTargetFromToday } from "@/lib/services/daily-targets-repository";
import { log } from "@/lib/log";
import { settingsReturnPath } from "@/lib/return-path";
import { createClient } from "@/lib/supabase";

export const prerender = false;

function settingsError(message: string, next: string): string {
  return `/settings?error=${encodeURIComponent(message)}&next=${encodeURIComponent(next)}`;
}

/** Saves the member's daily target as in effect from today, then returns to the page the form was opened from. */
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
    return context.redirect(settingsError("Nieprawidłowe dane formularza.", settingsReturnPath(undefined)));
  }
  const next = settingsReturnPath(form.get("next"));
  const parsed = dailyTargetInputSchema.safeParse({
    kcalTarget: form.get("kcalTarget") ?? undefined,
    mealsPerDay: form.get("mealsPerDay") ?? undefined,
  });
  if (!parsed.success) {
    return context.redirect(settingsError(parsed.error.issues[0]?.message ?? "Nieprawidłowe dane.", next));
  }

  try {
    await saveTargetFromToday(supabase, parsed.data, todayInAppTimeZone());
  } catch (error) {
    log.error("Failed to save daily target", { error });
    return context.redirect(settingsError("Nie udało się zapisać celu", next));
  }

  return context.redirect(next);
};
