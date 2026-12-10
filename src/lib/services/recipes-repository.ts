import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Tables } from "@/db/database.types";
import { dbError } from "@/lib/data-access-error";
import { log } from "@/lib/log";
import { fetchAllPages } from "@/lib/services/fetch-all-pages";
import { loadIngredientCatalog } from "@/lib/services/ingredient-catalog";
import type { IngredientOption } from "@/lib/services/recipe-form";
import {
  RECIPE_PHOTOS_BUCKET,
  escapeLikePattern,
  summarizeRecipe,
  toRpcLines,
  type RecipeInput,
} from "@/lib/services/recipes";
import type { NutritionValues, QuantityLine, RecipeDetail, RecipeIngredientLine, RecipeListItem } from "@/types";

/** Columns of `recipe_ingredients` the macros need. */
type RecipeLineRow = Pick<Tables<"recipe_ingredients">, "recipe_id" | "ingredient_id" | "quantity" | "unit">;

type SaveRecipeArgs = Database["public"]["Functions"]["save_recipe"]["Args"];

const LIST_COLUMNS = "id, name, servings, photo_path";
const LINE_COLUMNS = "recipe_id, ingredient_id, quantity, unit";
const DETAIL_COLUMNS =
  "id, name, servings, steps, photo_path, updated_at, recipe_ingredients(ingredient_id, quantity, unit, position, ingredients(name))";

/** Signed photo URLs are valid for one hour. */
const SIGNED_URL_TTL_SECONDS = 60 * 60;

/** Postgres `no_data_found`, raised by `save_recipe` when the recipe does not exist or is not the caller's. */
const NOT_FOUND_ERRCODE = "P0002";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The recipe does not exist or belongs to another member; the two cases are deliberately the same. */
export class RecipeNotFoundError extends Error {
  constructor(recipeId: string) {
    super(`Recipe not found: ${recipeId}`);
    this.name = "RecipeNotFoundError";
  }
}

/** Postgres `foreign_key_violation`. */
const FOREIGN_KEY_ERRCODE = "23503";

/** A line names a catalog ingredient that does not exist; `lineIndex` is its row, `null` when unknown. */
export class UnknownIngredientError extends Error {
  readonly lineIndex: number | null;

  constructor(lineIndex: number | null) {
    super("A recipe line names an ingredient that does not exist");
    this.name = "UnknownIngredientError";
    this.lineIndex = lineIndex;
  }
}

function toQuantityLine(row: Pick<RecipeLineRow, "ingredient_id" | "quantity" | "unit">): QuantityLine {
  return { ingredientId: row.ingredient_id, quantity: row.quantity, unit: row.unit };
}

/*
 * Supabase-backed reads and writes of recipes and their photos, run on the member's session: RLS
 * limits every query to the member's own recipes, and `user_id` defaults to `auth.uid()`. Functions
 * throw on Supabase errors (except `removeRecipePhotos`); presenting them is up to the caller.
 */

/**
 * The member's recipes sorted by name, each with its macros. With `query`, only recipes whose name
 * contains it (case-insensitive, `%` and `_` taken literally). A fixed number of queries: recipes,
 * their lines, the catalog.
 */
export async function listRecipes(
  supabase: SupabaseClient<Database>,
  { query }: { query?: string | null } = {},
): Promise<RecipeListItem[]> {
  let request = supabase.from("recipes").select(LIST_COLUMNS);
  const phrase = query?.trim() ?? "";
  if (phrase !== "") {
    request = request.ilike("name", `%${escapeLikePattern(phrase)}%`);
  }
  const recipes = await request.order("name", { ascending: true });
  if (recipes.error) {
    throw dbError("Failed to load recipes", recipes.error);
  }
  if (recipes.data.length === 0) {
    return [];
  }

  const lines = await supabase
    .from("recipe_ingredients")
    .select(LINE_COLUMNS)
    .in(
      "recipe_id",
      recipes.data.map((recipe) => recipe.id),
    )
    .order("position", { ascending: true });
  if (lines.error) {
    throw dbError("Failed to load recipe ingredients", lines.error);
  }

  const catalog = await loadIngredientCatalog(
    supabase,
    lines.data.map((line) => line.ingredient_id),
  );

  const linesByRecipe = new Map<string, QuantityLine[]>();
  for (const row of lines.data) {
    const recipeLines = linesByRecipe.get(row.recipe_id) ?? [];
    recipeLines.push(toQuantityLine(row));
    linesByRecipe.set(row.recipe_id, recipeLines);
  }

  return recipes.data.map((recipe) => ({
    id: recipe.id,
    name: recipe.name,
    servings: recipe.servings,
    photoPath: recipe.photo_path,
    summary: summarizeRecipe(linesByRecipe.get(recipe.id) ?? [], recipe.servings, catalog),
  }));
}

/** One of the member's recipes with its lines in order and its macros; `null` when not found or not theirs. */
export async function getRecipe(supabase: SupabaseClient<Database>, id: string): Promise<RecipeDetail | null> {
  // A malformed id cannot match any row; Postgres would reject it as an error instead.
  if (!UUID_PATTERN.test(id)) {
    return null;
  }

  const { data, error } = await supabase
    .from("recipes")
    .select(DETAIL_COLUMNS)
    .eq("id", id)
    .order("position", { referencedTable: "recipe_ingredients", ascending: true })
    .maybeSingle();
  if (error) {
    throw dbError("Failed to load recipe", error);
  }
  if (data === null) {
    return null;
  }

  const catalog = await loadIngredientCatalog(
    supabase,
    data.recipe_ingredients.map((line) => line.ingredient_id),
  );
  const ingredients: RecipeIngredientLine[] = data.recipe_ingredients.map((line) => ({
    ingredientId: line.ingredient_id,
    ingredientName: line.ingredients.name,
    quantity: line.quantity,
    unit: line.unit,
    position: line.position,
    nutritionPer100g: catalog.ingredients.get(line.ingredient_id)?.nutritionPer100g ?? null,
  }));

  return {
    id: data.id,
    name: data.name,
    servings: data.servings,
    steps: data.steps,
    photoPath: data.photo_path,
    ingredients,
    summary: summarizeRecipe(ingredients, data.servings, catalog),
    updatedAt: data.updated_at,
  };
}

/**
 * Whether the member already has a recipe with this name (case-insensitive, `%` and `_` taken
 * literally). RLS limits the query to the member's own recipes.
 */
export async function recipeNameExists(supabase: SupabaseClient<Database>, name: string): Promise<boolean> {
  const { data, error } = await supabase
    .from("recipes")
    .select("id")
    .ilike("name", escapeLikePattern(name.trim()))
    .limit(1);
  if (error) {
    throw dbError("Failed to check the recipe name", error);
  }
  return data.length > 0;
}

/** The photo path of the member's recipe, `{ photoPath }`; `null` when not found or not theirs. */
export async function getRecipePhotoPath(
  supabase: SupabaseClient<Database>,
  id: string,
): Promise<{ photoPath: string | null } | null> {
  if (!UUID_PATTERN.test(id)) {
    return null;
  }

  const { data, error } = await supabase.from("recipes").select("photo_path").eq("id", id).maybeSingle();
  if (error) {
    throw dbError("Failed to load recipe photo", error);
  }
  return data === null ? null : { photoPath: data.photo_path };
}

/**
 * The index of the first line whose `ingredientId` is not in the catalog, `null` when none is found.
 * The database error does not carry the offending key (PostgREST omits it from `details`), so the
 * catalog is asked instead.
 */
async function findUnknownIngredientLine(
  supabase: SupabaseClient<Database>,
  input: RecipeInput,
): Promise<number | null> {
  const ids = input.ingredients.flatMap((line) => (line.ingredientId === undefined ? [] : [line.ingredientId]));
  if (ids.length === 0) {
    return null;
  }
  const { data, error } = await supabase.from("ingredients").select("id").in("id", ids);
  if (error) {
    return null;
  }
  const known = new Set(data.map((row) => row.id));
  const index = input.ingredients.findIndex((line) => line.ingredientId !== undefined && !known.has(line.ingredientId));
  return index === -1 ? null : index;
}

/**
 * Creates (`recipeId = null`) or updates the member's recipe with all its lines in one transaction,
 * adding new ingredients by name. Returns the recipe id.
 * Throws `RecipeNotFoundError` when updating a recipe that does not exist or is not the member's,
 * and `UnknownIngredientError` when a line names a catalog ingredient that does not exist.
 */
export async function saveRecipe(
  supabase: SupabaseClient<Database>,
  recipeId: string | null,
  input: RecipeInput,
): Promise<string> {
  if (recipeId !== null && !UUID_PATTERN.test(recipeId)) {
    throw new RecipeNotFoundError(recipeId);
  }

  const args = {
    p_recipe_id: recipeId,
    p_name: input.name,
    p_servings: input.servings,
    p_steps: input.steps,
    p_lines: toRpcLines(input),
  } satisfies Omit<SaveRecipeArgs, "p_recipe_id"> & { p_recipe_id: string | null };
  // The SQL parameter p_recipe_id accepts null (create), but generated types do not model nullable function args.
  const { data, error } = await supabase.rpc("save_recipe", args as SaveRecipeArgs);
  if (error) {
    if (recipeId !== null && error.code === NOT_FOUND_ERRCODE) {
      throw new RecipeNotFoundError(recipeId);
    }
    if (error.code === FOREIGN_KEY_ERRCODE && `${error.message} ${error.details}`.includes("ingredient_id")) {
      throw new UnknownIngredientError(await findUnknownIngredientLine(supabase, input));
    }
    throw dbError("Failed to save recipe", error);
  }
  return data;
}

/** Sets (or clears, with `null`) the photo object path of the member's recipe. */
export async function setRecipePhotoPath(
  supabase: SupabaseClient<Database>,
  id: string,
  path: string | null,
): Promise<void> {
  const { error } = await supabase.from("recipes").update({ photo_path: path }).eq("id", id);
  if (error) {
    throw dbError("Failed to set recipe photo", error);
  }
}

/**
 * Deletes the member's recipe (its lines go with it). `deleted: false` when it does not exist or is
 * not theirs. The photo file stays in the bucket: remove `photoPath` with `removeRecipePhotos`.
 */
export async function deleteRecipe(
  supabase: SupabaseClient<Database>,
  id: string,
): Promise<{ deleted: boolean; photoPath: string | null }> {
  if (!UUID_PATTERN.test(id)) {
    return { deleted: false, photoPath: null };
  }

  const { data, error } = await supabase.from("recipes").delete().eq("id", id).select("photo_path").maybeSingle();
  if (error) {
    throw dbError("Failed to delete recipe", error);
  }
  return { deleted: data !== null, photoPath: data?.photo_path ?? null };
}

/** Uploads a photo to `path` in the recipe photos bucket. Never overwrites an existing object. */
export async function uploadRecipePhoto(supabase: SupabaseClient<Database>, path: string, file: Blob): Promise<void> {
  const { error } = await supabase.storage
    .from(RECIPE_PHOTOS_BUCKET)
    .upload(path, file, { contentType: file.type, upsert: false });
  if (error) {
    throw dbError("Failed to upload recipe photo", error);
  }
}

/** Removes photo files, best effort: a failure is logged, never thrown (an orphaned file is harmless). */
export async function removeRecipePhotos(supabase: SupabaseClient<Database>, paths: string[]): Promise<void> {
  if (paths.length === 0) {
    return;
  }
  try {
    const { error } = await supabase.storage.from(RECIPE_PHOTOS_BUCKET).remove(paths);
    if (error) {
      // Removing old photos is best effort.
      log.error("Failed to remove recipe photos", { error });
    }
  } catch (removeError) {
    // Removing old photos is best effort.
    log.error("Failed to remove recipe photos", { error: removeError });
  }
}

/** Signed URLs (valid for one hour) for the given photo paths, keyed by path, in a single request. */
export async function signRecipePhotoUrls(
  supabase: SupabaseClient<Database>,
  paths: string[],
): Promise<Map<string, string>> {
  const unique = [...new Set(paths)];
  const urls = new Map<string, string>();
  if (unique.length === 0) {
    return urls;
  }

  const { data, error } = await supabase.storage
    .from(RECIPE_PHOTOS_BUCKET)
    .createSignedUrls(unique, SIGNED_URL_TTL_SECONDS);
  if (error) {
    throw dbError("Failed to sign recipe photo URLs", error);
  }
  for (const entry of data) {
    if (entry.error === null && entry.path !== null && entry.signedUrl !== null) {
      urls.set(entry.path, entry.signedUrl);
    }
  }
  return urls;
}

/**
 * The member's recipes (id and name only) sorted by name, in one query: what a chat command needs to
 * tell which recipe a phrase means (see `matchRecipeName`) without loading every recipe's lines.
 */
export async function listRecipeNames(supabase: SupabaseClient<Database>): Promise<{ id: string; name: string }[]> {
  const { data, error } = await supabase.from("recipes").select("id, name").order("name", { ascending: true });
  if (error) {
    throw dbError("Failed to load recipe names", error);
  }
  return data;
}

/**
 * All catalog ingredients (id and name) sorted by name, for the recipe form's suggestions, the draft's
 * summary and the chat's ingredient lookup. Read in pages: the shared catalog only grows, and one query
 * would be cut to the API's row cap without an error.
 */
export function listIngredientNames(supabase: SupabaseClient<Database>): Promise<{ id: string; name: string }[]> {
  return fetchAllPages("ingredients", async (from, to) => {
    const { data, error, count } = await supabase
      .from("ingredients")
      .select("id, name", { count: "exact" })
      .order("name", { ascending: true })
      .order("id", { ascending: true })
      .range(from, to);
    if (error) {
      throw dbError("Failed to load ingredient names", error);
    }
    return { rows: data, total: count ?? from + data.length };
  });
}

/**
 * All catalog ingredients sorted by name, with whether their nutrition values (per 100 g) are filled in,
 * for the recipe form's suggestions. Read in pages like `listIngredientNames`. The four values are set
 * together (check constraint `all_or_none`), so the kcal column tells whether they are filled in.
 */
export function listIngredientOptions(supabase: SupabaseClient<Database>): Promise<IngredientOption[]> {
  return fetchAllPages("ingredients", async (from, to) => {
    const { data, error, count } = await supabase
      .from("ingredients")
      .select("id, name, kcal_per_100g", { count: "exact" })
      .order("name", { ascending: true })
      .order("id", { ascending: true })
      .range(from, to);
    if (error) {
      throw dbError("Failed to load ingredient options", error);
    }
    const rows = data.map((row) => ({ id: row.id, name: row.name, hasNutrition: row.kcal_per_100g !== null }));
    return { rows, total: count ?? from + rows.length };
  });
}

/**
 * Sets the four nutrition values (per 100 g) of a catalog ingredient, which any member may do (the
 * catalog is shared; RLS and the column grant allow nothing else). `false` when no such ingredient
 * exists. Values outside the database's limits are rejected by its check constraint as an error;
 * validate with `ingredientNutritionSchema` first.
 */
export async function updateIngredientNutrition(
  supabase: SupabaseClient<Database>,
  id: string,
  values: NutritionValues,
): Promise<boolean> {
  // A malformed id cannot match any row; Postgres would reject it as an error instead.
  if (!UUID_PATTERN.test(id)) {
    return false;
  }

  const { data, error } = await supabase
    .from("ingredients")
    .update({
      kcal_per_100g: values.kcal,
      protein_per_100g: values.protein,
      fat_per_100g: values.fat,
      carbs_per_100g: values.carbs,
    })
    .eq("id", id)
    .select("id");
  if (error) {
    throw dbError("Failed to update ingredient nutrition", error);
  }
  return data.length > 0;
}
