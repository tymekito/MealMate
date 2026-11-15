import { createClient } from "@supabase/supabase-js";
import type { TestProject } from "vitest/node";
import type { Database } from "@/db/database.types";
import { type LocalSupabase, resolveLocalSupabase, START_SUPABASE_HINT } from "./env";

declare module "vitest" {
  export interface ProvidedContext {
    /** Local Supabase connection data, resolved once in global setup; read it in tests with `inject("supabase")`. */
    supabase: LocalSupabase;
  }
}

/** Seed rows every integration scenario relies on; their absence means the database was not reset with the seed. */
const REQUIRED_SEED_INGREDIENTS = ["jajko", "przyprawa domowa"];

const SEED_HINT = "The local seed is missing: run `npx supabase db reset` to load supabase/seed.sql.";

/**
 * Runs once in the main process before any integration test file.
 * Fails fast with an actionable message when Supabase is down or the seed is missing,
 * then hands the connection data to the workers via `provide` (env vars set here do not reliably reach them).
 */
export default async function setup(project: TestProject): Promise<void> {
  const local = resolveLocalSupabase();

  const supabase = createClient<Database>(local.url, local.anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // The catalog is readable only by `authenticated`, so a throwaway user is signed up first.
  const email = `it-setup-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@mailinator.com`;
  let signUp: Awaited<ReturnType<typeof supabase.auth.signUp>>;
  try {
    signUp = await supabase.auth.signUp({ email, password: "Integration-Test-Passw0rd!" });
  } catch (error) {
    throw new Error(`Could not reach local Supabase at ${local.url}. ${START_SUPABASE_HINT}`, { cause: error });
  }
  if (signUp.error || !signUp.data.session) {
    const reason = signUp.error?.message ?? "no session returned (are email confirmations enabled?)";
    throw new Error(
      `Could not sign up a test user on local Supabase at ${local.url}: ${reason}. ${START_SUPABASE_HINT}`,
    );
  }

  const { data, error } = await supabase.from("ingredients").select("name").in("name", REQUIRED_SEED_INGREDIENTS);
  if (error) {
    throw new Error(`Could not read the ingredient catalog: ${error.message}. ${SEED_HINT}`);
  }
  const found = new Set(data.map((row) => row.name));
  const missing = REQUIRED_SEED_INGREDIENTS.filter((name) => !found.has(name));
  if (missing.length > 0) {
    throw new Error(`Seed ingredients not found: ${missing.join(", ")}. ${SEED_HINT}`);
  }

  await supabase.auth.signOut();

  project.provide("supabase", local);
}
