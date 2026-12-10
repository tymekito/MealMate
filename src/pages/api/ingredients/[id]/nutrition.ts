import type { APIRoute } from "astro";
import { z } from "zod";
import { log } from "@/lib/log";
import { ingredientNutritionSchema } from "@/lib/services/ingredient-nutrition";
import { updateIngredientNutrition } from "@/lib/services/recipes-repository";
import { createClient } from "@/lib/supabase";
import type { RecipeValidationIssue } from "@/types";

export const prerender = false;

/**
 * Sets the nutrition values (`kcal`, `protein`, `fat`, `carbs`, per 100 g, JSON numbers) of a catalog
 * ingredient. The catalog is shared, so any signed-in member may do this; the name cannot be changed
 * here (other keys are ignored). Out-of-range values answer `400` with the issues, per field
 * (`kcal`, `protein`, `fat`, `carbs`) or for the three macros together (`nutrition`).
 */
export const PATCH: APIRoute = async (context) => {
  if (!context.locals.user) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }

  const id = z.uuid().safeParse(context.params.id);
  if (!id.success) {
    return Response.json({ error: "not_found" }, { status: 404 });
  }

  const body = ingredientNutritionSchema.safeParse(await context.request.json().catch(() => null));
  if (!body.success) {
    const issues: RecipeValidationIssue[] = body.error.issues.map((issue) => ({
      path: issue.path.length === 0 ? "nutrition" : issue.path.map(String).join("."),
      message: issue.message,
    }));
    return Response.json({ error: "invalid", issues }, { status: 400 });
  }

  const supabase = createClient(context.request.headers, context.cookies);
  if (!supabase) {
    return Response.json({ error: "not_configured" }, { status: 503 });
  }

  let updated: boolean;
  try {
    updated = await updateIngredientNutrition(supabase, id.data, body.data);
  } catch (error) {
    // The member gets a generic error; the values are not logged.
    log.error("Updating ingredient nutrition failed", { ingredientId: id.data, error });
    return Response.json({ error: "save_failed" }, { status: 500 });
  }
  if (!updated) {
    return Response.json({ error: "not_found" }, { status: 404 });
  }

  return Response.json({ id: id.data, ...body.data });
};
