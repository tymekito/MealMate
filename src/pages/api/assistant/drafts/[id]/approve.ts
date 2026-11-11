import type { APIRoute } from "astro";
import { z } from "zod";
import { approveDraft } from "@/lib/assistant/drafts";
import { assistantActions } from "@/lib/assistant/registry";
import { createAssistantRepository } from "@/lib/assistant/repository";
import { createClient } from "@/lib/supabase";

export const prerender = false;

export const POST: APIRoute = async (context) => {
  const user = context.locals.user;
  if (!user) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }

  const id = z.uuid().safeParse(context.params.id);
  if (!id.success) {
    return Response.json({ error: "not_found" }, { status: 404 });
  }

  const supabase = createClient(context.request.headers, context.cookies);
  if (!supabase) {
    return Response.json({ error: "not_configured" }, { status: 503 });
  }

  const result = await approveDraft(
    {
      store: createAssistantRepository(supabase).drafts,
      actions: assistantActions,
      context: { supabase, userId: user.id },
    },
    id.data,
  );
  if (!result.ok) {
    return Response.json({ error: result.reason }, { status: result.reason === "not_found" ? 404 : 409 });
  }
  return Response.json(result.draft);
};
