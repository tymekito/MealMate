import type { APIRoute } from "astro";
import {
  attachRecipePhoto,
  readRecipeForm,
  unknownIngredientResponse,
  validationErrorResponse,
} from "@/lib/services/recipe-request";
import { UnknownIngredientError, saveRecipe } from "@/lib/services/recipes-repository";
import { createClient } from "@/lib/supabase";

export const prerender = false;

/**
 * Creates a recipe from a multipart form (`payload` JSON, optional `photo`). The recipe is saved
 * first; the photo is attached afterwards, so a failed upload still leaves the recipe saved and
 * answers `201` with `warning: "photo_upload_failed"`.
 */
export const POST: APIRoute = async (context) => {
  const user = context.locals.user;
  if (!user) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }

  const supabase = createClient(context.request.headers, context.cookies);
  if (!supabase) {
    return Response.json({ error: "not_configured" }, { status: 503 });
  }

  const form = await readRecipeForm(context.request);
  if (!form.ok) {
    return validationErrorResponse(form.issues);
  }

  let id: string;
  try {
    id = await saveRecipe(supabase, null, form.input);
  } catch (error) {
    if (error instanceof UnknownIngredientError) {
      return unknownIngredientResponse(error);
    }
    // eslint-disable-next-line no-console -- server-side log; the member gets a generic error
    console.error("Creating a recipe failed", error);
    return Response.json({ error: "save_failed" }, { status: 500 });
  }

  if (form.photo !== null) {
    const path = await attachRecipePhoto(supabase, { userId: user.id, recipeId: id, photo: form.photo });
    if (path === null) {
      return Response.json({ id, warning: "photo_upload_failed" }, { status: 201 });
    }
  }

  return Response.json({ id }, { status: 201 });
};
