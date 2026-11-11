import type { APIRoute } from "astro";
import { createAssistantRepository } from "@/lib/assistant/repository";
import { createClient } from "@/lib/supabase";

export const prerender = false;

/** The member's pending drafts, newest first. */
export const GET: APIRoute = async (context) => {
  if (!context.locals.user) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }

  const supabase = createClient(context.request.headers, context.cookies);
  if (!supabase) {
    return Response.json({ error: "not_configured" }, { status: 503 });
  }

  return Response.json(await createAssistantRepository(supabase).listPendingDrafts());
};
