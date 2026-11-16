import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/db/database.types";
import { photoPathFor, recipeInputSchema, validatePhoto, type RecipeInput } from "@/lib/services/recipes";
import {
  removeRecipePhotos,
  setRecipePhotoPath,
  uploadRecipePhoto,
  type UnknownIngredientError,
} from "@/lib/services/recipes-repository";
import type { RecipeValidationIssue } from "@/types";

/*
 * The request side of the recipe API (`POST /api/recipes`, `PUT /api/recipes/<id>`): reading the
 * multipart body (`payload` JSON, optional `photo`, optional `removePhoto=1`) and attaching a photo
 * to a saved recipe.
 */

/** A photo that passed `validatePhoto`, with the extension it is stored under. */
export interface RecipePhotoUpload {
  file: Blob;
  ext: string;
}

export type RecipeFormResult =
  | { ok: true; input: RecipeInput; photo: RecipePhotoUpload | null; removePhoto: boolean }
  | { ok: false; issues: RecipeValidationIssue[] };

const NOT_MULTIPART = "Nieprawidłowe żądanie: oczekiwano formularza multipart/form-data.";
const MISSING_PAYLOAD = "Brak danych przepisu.";
const INVALID_PAYLOAD = "Nieprawidłowe dane przepisu.";
const INVALID_PHOTO = "Nieprawidłowe zdjęcie.";

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Validates the fields of a recipe form: `payload` against `recipeInputSchema`, `photo` (when sent
 * and not empty) against `validatePhoto`. Reports every problem at once; messages are in Polish.
 */
export function parseRecipeForm(form: FormData): RecipeFormResult {
  const issues: RecipeValidationIssue[] = [];

  let input: RecipeInput | null = null;
  const payload = form.get("payload");
  if (typeof payload !== "string" || payload.trim() === "") {
    issues.push({ path: "payload", message: MISSING_PAYLOAD });
  } else {
    const json = parseJson(payload);
    if (!isPlainObject(json)) {
      issues.push({ path: "payload", message: INVALID_PAYLOAD });
    } else {
      const parsed = recipeInputSchema.safeParse(json);
      if (parsed.success) {
        input = parsed.data;
      } else {
        for (const issue of parsed.error.issues) {
          const path = issue.path.map(String).join(".");
          issues.push({ path: path === "" ? "payload" : path, message: issue.message });
        }
      }
    }
  }

  let photo: RecipePhotoUpload | null = null;
  const photoField = form.get("photo");
  if (typeof photoField === "string") {
    // An empty string is what an untouched text field would send; anything else is not a file.
    if (photoField !== "") {
      issues.push({ path: "photo", message: INVALID_PHOTO });
    }
  } else if (photoField !== null && photoField.size > 0) {
    // A zero-byte file is what an empty file input sends: no photo.
    const check = validatePhoto(photoField);
    if (check.ok) {
      photo = { file: photoField, ext: check.ext };
    } else {
      issues.push({ path: "photo", message: check.message });
    }
  }

  if (input === null || issues.length > 0) {
    return { ok: false, issues };
  }
  return { ok: true, input, photo, removePhoto: form.get("removePhoto") === "1" };
}

/** Reads and validates a recipe form from a `multipart/form-data` request; any other body is a validation error. */
export async function readRecipeForm(request: Request): Promise<RecipeFormResult> {
  const contentType = request.headers.get("content-type")?.toLowerCase() ?? "";
  if (!contentType.startsWith("multipart/form-data")) {
    return { ok: false, issues: [{ path: "payload", message: NOT_MULTIPART }] };
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return { ok: false, issues: [{ path: "payload", message: NOT_MULTIPART }] };
  }
  return parseRecipeForm(form);
}

/** The `400` response for a recipe form that failed validation. */
export function validationErrorResponse(issues: RecipeValidationIssue[]): Response {
  return Response.json({ error: "validation", issues }, { status: 400 });
}

/** The `400` for a line that names an ingredient missing from the catalog, on that line's ingredient field. */
export function unknownIngredientResponse(error: UnknownIngredientError): Response {
  return validationErrorResponse([
    {
      path: error.lineIndex === null ? "ingredients" : `ingredients.${String(error.lineIndex)}.ingredientId`,
      message: "Nie ma takiego składnika w katalogu — wybierz go ponownie.",
    },
  ]);
}

/**
 * Uploads the photo under a new, unique path (`<userId>/<recipeId>/<uuid>.<ext>`) and points the
 * saved recipe at it. Returns the new path, or `null` when the upload or the path update failed
 * (logged; a file uploaded before a failed path update is removed, best effort). The recipe's
 * previous photo is left alone: the caller removes it once the new path is set.
 */
export async function attachRecipePhoto(
  supabase: SupabaseClient<Database>,
  { userId, recipeId, photo }: { userId: string; recipeId: string; photo: RecipePhotoUpload },
): Promise<string | null> {
  const path = photoPathFor(userId, recipeId, crypto.randomUUID(), photo.ext);

  try {
    await uploadRecipePhoto(supabase, path, photo.file);
  } catch (error) {
    // eslint-disable-next-line no-console -- server-side log; the recipe is saved without the photo
    console.error("Recipe photo upload failed", error);
    return null;
  }

  try {
    await setRecipePhotoPath(supabase, recipeId, path);
  } catch (error) {
    // eslint-disable-next-line no-console -- server-side log; the recipe is saved without the photo
    console.error("Setting the recipe photo path failed", error);
    await removeRecipePhotos(supabase, [path]);
    return null;
  }

  return path;
}
