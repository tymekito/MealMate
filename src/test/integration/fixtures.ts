import type { Tables } from "@/db/database.types";
import { saveRecipe } from "@/lib/services/recipes-repository";
import { uniqueName, type TestUser } from "@/test/integration/supabase";

/*
 * Seeding and read-back helpers shared by the integration test files that need them. Everything goes
 * through the given user's own RLS-scoped client: there is no service-role client in the suite.
 */

/**
 * Saves a one-line recipe (2 pieces of the seed ingredient `eggId`, servings 2) for `user` under a
 * run-unique name starting with `namePrefix`; returns the recipe id.
 */
export function saveEggRecipe(user: TestUser, eggId: string, namePrefix: string): Promise<string> {
  return saveRecipe(user.supabase, null, {
    name: uniqueName(namePrefix),
    servings: 2,
    steps: "",
    ingredients: [{ ingredientId: eggId, quantity: 2, unit: "piece" }],
  });
}

/** The full `assistant_drafts` row as `user` sees it; throws when it is not readable. */
export async function draftRow(user: TestUser, id: string): Promise<Tables<"assistant_drafts">> {
  const { data, error } = await user.supabase.from("assistant_drafts").select().eq("id", id).single();
  if (error) {
    throw new Error(`Draft ${id} not readable: ${error.message}`);
  }
  return data;
}

/** The recipes named exactly `name` that `user` can see (id, name, servings). */
export async function recipesNamed(user: TestUser, name: string) {
  const { data, error } = await user.supabase.from("recipes").select("id, name, servings").eq("name", name);
  if (error) {
    throw new Error(`Recipe lookup failed: ${error.message}`);
  }
  return data;
}
