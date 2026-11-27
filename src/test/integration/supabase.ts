import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { inject } from "vitest";
import type { Database } from "@/db/database.types";

/** Fixed, strong password for throwaway integration-test users (local Supabase only). */
const TEST_PASSWORD = "Integration-Test-Passw0rd!";

/** A suffix unique per call and per run, so names and emails never collide with earlier runs' rows. */
function uniqueSuffix(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/** `prefix` plus a run-unique suffix, e.g. for recipe names. */
export function uniqueName(prefix: string): string {
  return `${prefix} ${uniqueSuffix()}`;
}

/** A signed-in test user: an RLS-scoped client plus the user's id. */
export interface TestUser {
  supabase: SupabaseClient<Database>;
  userId: string;
}

/**
 * Signs up a fresh user on the local Supabase and returns an RLS-scoped client the repositories accept.
 * Up to two users per test file (two sign-ups; sign-ups are rate limited to 30 per 5 min per IP):
 * one is the norm, two (see `createUserPair`) only for cross-user isolation tests. Share the clients
 * within the file.
 */
export async function createSignedInClient(): Promise<TestUser> {
  const { url, anonKey } = inject("supabase");
  const supabase = createClient<Database>(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const email = `it-${uniqueSuffix()}@mailinator.com`;
  const { data, error } = await supabase.auth.signUp({ email, password: TEST_PASSWORD });
  if (error) {
    throw new Error(`Test user sign-up failed: ${error.message}`);
  }
  if (!data.session || !data.user) {
    throw new Error("Test user sign-up returned no session; local Supabase must have email confirmations disabled.");
  }

  return { supabase, userId: data.user.id };
}

/**
 * Two independent signed-in users (two sign-ups), for tests where B tries to touch A's data.
 * Each has its own session; neither can see the other's rows unless a policy is wrong.
 */
export async function createUserPair(): Promise<{ a: TestUser; b: TestUser }> {
  const a = await createSignedInClient();
  const b = await createSignedInClient();
  return { a, b };
}

/**
 * An unauthenticated client: the anon key, no sign-in, no session. Connects to the same local
 * Supabase as `createSignedInClient` (`inject("supabase")`), so the localhost-only guard applies.
 */
export function createAnonClient(): SupabaseClient<Database> {
  const { url, anonKey } = inject("supabase");
  return createClient<Database>(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** Resolves the database ids of seed ingredients by exact name; throws if any is missing. */
export async function seedIngredientIds(
  supabase: SupabaseClient<Database>,
  names: string[],
): Promise<Record<string, string>> {
  const { data, error } = await supabase.from("ingredients").select("id, name").in("name", names);
  if (error) {
    throw new Error(`Failed to look up seed ingredients: ${error.message}`);
  }

  const ids: Record<string, string> = {};
  for (const row of data) {
    ids[row.name] = row.id;
  }
  const missing = names.filter((name) => !(name in ids));
  if (missing.length > 0) {
    throw new Error(`Seed ingredients not found: ${missing.join(", ")}. Run \`npx supabase db reset\`.`);
  }
  return ids;
}
