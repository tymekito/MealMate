import type { APIRoute } from "astro";
import { expireStaleApplying } from "@/lib/assistant/drafts";
import { createAssistantRepository } from "@/lib/assistant/repository";
import { createClient } from "@/lib/supabase";

export const prerender = false;

/**
 * The member's pending drafts, newest first, followed by the drafts this request just failed because
 * they were stuck in `applying` (so a reload shows them as failed cards instead of losing them).
 */
export const GET: APIRoute = async (context) => {
  if (!context.locals.user) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }

  const supabase = createClient(context.request.headers, context.cookies);
  if (!supabase) {
    return Response.json({ error: "not_configured" }, { status: 503 });
  }

  const repository = createAssistantRepository(supabase);
  const expired = await expireStaleApplying(repository.drafts);
  const pending = await repository.listPendingDrafts();
  return Response.json([...pending, ...expired]);
};
