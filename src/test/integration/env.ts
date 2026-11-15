import { execSync } from "node:child_process";

/** Connection data of the local Supabase the integration tests run against. */
export interface LocalSupabase {
  url: string;
  anonKey: string;
}

const LOCAL_HOSTNAMES = new Set(["localhost", "127.0.0.1"]);

export const START_SUPABASE_HINT =
  "Integration tests need a running local Supabase: run `npx supabase start` (Docker), then `npx supabase db reset` to load the seed.";

/**
 * Throws unless `url` points at this machine (`localhost` / `127.0.0.1`). Pure.
 * The guard that keeps integration tests (which sign up users and write rows) away from any hosted project.
 */
export function assertLocalUrl(url: string): void {
  let hostname: string;
  try {
    hostname = new URL(url).hostname;
  } catch {
    throw new Error(`Integration tests refuse Supabase URL "${url}": it is not a valid URL.`);
  }
  if (!LOCAL_HOSTNAMES.has(hostname)) {
    throw new Error(
      `Integration tests refuse Supabase URL "${url}": only localhost / 127.0.0.1 are allowed, never a hosted project.`,
    );
  }
}

/** Reads `KEY="value"` lines (the `supabase status -o env` format) into a map, without the quotes. Pure. */
export function parseEnvLines(output: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const line of output.split(/\r?\n/)) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (!match) {
      continue;
    }
    const [, key, raw] = match;
    values[key] = raw.replace(/^"(.*)"$/, "$1").replace(/^'(.*)'$/, "$1");
  }
  return values;
}

function readSupabaseStatus(): LocalSupabase | null {
  let output: string;
  try {
    output = execSync("npx supabase status -o env", {
      encoding: "utf8",
      // The CLI writes warnings to stderr; only stdout carries the KEY="value" lines.
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 60_000,
    });
  } catch {
    return null;
  }
  const values = parseEnvLines(output);
  const url = values.API_URL;
  const anonKey = values.ANON_KEY;
  return url && anonKey ? { url, anonKey } : null;
}

/**
 * Resolves the local Supabase for integration tests and refuses anything that is not local.
 *
 * 1. `SUPABASE_TEST_URL` + `SUPABASE_TEST_ANON_KEY`, when both are set;
 * 2. otherwise `API_URL` / `ANON_KEY` from `npx supabase status -o env`;
 * 3. otherwise throws, telling the user to start Supabase.
 *
 * Never reads `SUPABASE_URL` / `SUPABASE_KEY`: those may point at the production project.
 */
export function resolveLocalSupabase(): LocalSupabase {
  const envUrl = process.env.SUPABASE_TEST_URL;
  const envAnonKey = process.env.SUPABASE_TEST_ANON_KEY;

  const resolved = envUrl && envAnonKey ? { url: envUrl, anonKey: envAnonKey } : readSupabaseStatus();
  if (!resolved) {
    throw new Error(`Could not find a local Supabase. ${START_SUPABASE_HINT}`);
  }

  assertLocalUrl(resolved.url);
  return resolved;
}
