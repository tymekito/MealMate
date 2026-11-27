import type { APIContext } from "astro";
import type { User } from "@supabase/supabase-js";

/*
 * Helpers for calling an API route handler (`POST`, `PUT`, `DELETE`) in-process, against the real
 * local database. Only the Supabase client factory is replaced, by the signed-in RLS client from
 * `createSignedInClient()`. `@/lib/supabase` imports `astro:env/server`, which Vitest cannot
 * resolve, so every route test file mocks it. `vi.mock` is hoisted above imports, so the client is
 * held in a `vi.hoisted` object that `beforeAll` fills:
 *
 *   const holder = vi.hoisted(() => ({ client: null as SupabaseClient<Database> | null }));
 *   vi.mock("@/lib/supabase", () => ({ createClient: () => holder.client }));
 *   // beforeAll: ({ supabase, userId } = await createSignedInClient()); holder.client = supabase;
 *
 * Up to two users per file (two sign-ups; sign-ups are rate limited to 30 per 5 min): one is the norm,
 * a second only for cross-user isolation tests, which switch `holder.client` and `userId` per call.
 */

const DUMMY_ORIGIN = "http://localhost";

/** Builds the minimal `APIContext` the route handlers use; `userId` undefined means signed out. */
export function routeContext(options: {
  request: Request;
  userId?: string;
  params?: Record<string, string | undefined>;
}): APIContext {
  const { request, userId, params } = options;
  return {
    request,
    locals: { user: userId ? ({ id: userId } as User) : null },
    params: params ?? {},
    // The mocked client never touches cookies.
    cookies: { set: () => undefined, get: () => undefined, delete: () => undefined },
    // Astro's default redirect status is 302.
    redirect: (location: string, status = 302) => new Response(null, { status, headers: { Location: location } }),
  } as unknown as APIContext;
}

/** A native-form `POST`: `application/x-www-form-urlencoded`. */
export function formRequest(path: string, fields: Record<string, string>): Request {
  return new Request(`${DUMMY_ORIGIN}${path}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields).toString(),
  });
}

/** A `multipart/form-data` request (what the recipe island sends); the boundary is set automatically. */
export function multipartRequest(path: string, method: string, fields: Record<string, string | Blob>): Request {
  const body = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    body.append(key, value);
  }
  return new Request(`${DUMMY_ORIGIN}${path}`, { method, body });
}

/** A JSON body: the "not a form" case. */
export function jsonRequest(path: string, method: string, body: unknown): Request {
  return new Request(`${DUMMY_ORIGIN}${path}`, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

/** Status and parsed `Location` of a redirect response (relative URLs resolved against a dummy origin). */
export function redirectTarget(response: Response): {
  status: number;
  pathname: string;
  searchParams: URLSearchParams;
} {
  const location = response.headers.get("Location");
  if (location === null) {
    throw new Error(`Expected a redirect with a Location header, got status ${String(response.status)}`);
  }
  const url = new URL(location, DUMMY_ORIGIN);
  return { status: response.status, pathname: url.pathname, searchParams: url.searchParams };
}
