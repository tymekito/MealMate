import type { APIRoute } from "astro";
import { z } from "zod";
import {
  attachRecipePhoto,
  readRecipeForm,
  unknownIngredientResponse,
  validationErrorResponse,
} from "@/lib/services/recipe-request";
import {
  RecipeNotFoundError,
  UnknownIngredientError,
  deleteRecipe,
  getRecipePhotoPath,
  removeRecipePhotos,
  saveRecipe,
  setRecipePhotoPath,
} from "@/lib/services/recipes-repository";
import { createClient } from "@/lib/supabase";

export const prerender = false;

function notFound(): Response {
  return Response.json({ error: "not_found" }, { status: 404 });
}

/**
 * Updates the member's recipe from a multipart form (`payload` JSON, optional `photo`, optional
 * `removePhoto=1`; a new photo wins over `removePhoto`). The old photo file is removed only after
 * the recipe points at the new one (or no longer points at any). Another member's recipe is a 404.
 */
export const PUT: APIRoute = async (context) => {
  const user = context.locals.user;
  if (!user) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }

  const id = z.uuid().safeParse(context.params.id);
  if (!id.success) {
    return notFound();
  }
  const recipeId = id.data;

  const supabase = createClient(context.request.headers, context.cookies);
  if (!supabase) {
    return Response.json({ error: "not_configured" }, { status: 503 });
  }

  const form = await readRecipeForm(context.request);
  if (!form.ok) {
    return validationErrorResponse(form.issues);
  }

  let oldPhotoPath: string | null;
  try {
    const existing = await getRecipePhotoPath(supabase, recipeId);
    if (existing === null) {
      return notFound();
    }
    oldPhotoPath = existing.photoPath;
    await saveRecipe(supabase, recipeId, form.input);
  } catch (error) {
    if (error instanceof RecipeNotFoundError) {
      return notFound();
    }
    if (error instanceof UnknownIngredientError) {
      return unknownIngredientResponse(error);
    }
    // eslint-disable-next-line no-console -- server-side log; the member gets a generic error
    console.error("Updating a recipe failed", error);
    return Response.json({ error: "save_failed" }, { status: 500 });
  }

  if (form.photo !== null) {
    const path = await attachRecipePhoto(supabase, { userId: user.id, recipeId, photo: form.photo });
    if (path === null) {
      return Response.json({ id: recipeId, warning: "photo_upload_failed" });
    }
    if (oldPhotoPath !== null) {
      await removeRecipePhotos(supabase, [oldPhotoPath]);
    }
  } else if (form.removePhoto && oldPhotoPath !== null) {
    try {
      await setRecipePhotoPath(supabase, recipeId, null);
    } catch (error) {
      // eslint-disable-next-line no-console -- server-side log; the recipe is saved, the photo stays
      console.error("Clearing the recipe photo path failed", error);
      return Response.json({ error: "save_failed" }, { status: 500 });
    }
    await removeRecipePhotos(supabase, [oldPhotoPath]);
  }

  return Response.json({ id: recipeId });
};

/** Permanently deletes the member's recipe with its lines, then its photo file (best effort). */
export const DELETE: APIRoute = async (context) => {
  if (!context.locals.user) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }

  const id = z.uuid().safeParse(context.params.id);
  if (!id.success) {
    return notFound();
  }

  const supabase = createClient(context.request.headers, context.cookies);
  if (!supabase) {
    return Response.json({ error: "not_configured" }, { status: 503 });
  }

  let result: Awaited<ReturnType<typeof deleteRecipe>>;
  try {
    result = await deleteRecipe(supabase, id.data);
  } catch (error) {
    // eslint-disable-next-line no-console -- server-side log; the member gets a generic error
    console.error("Deleting a recipe failed", error);
    return Response.json({ error: "delete_failed" }, { status: 500 });
  }
  if (!result.deleted) {
    return notFound();
  }

  if (result.photoPath !== null) {
    await removeRecipePhotos(supabase, [result.photoPath]);
  }
  return new Response(null, { status: 204 });
};
