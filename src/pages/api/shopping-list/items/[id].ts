import type { APIRoute } from "astro";
import { z } from "zod";
import { setShoppingItemChecked } from "@/lib/services/shopping-list-repository";
import { createClient } from "@/lib/supabase";

export const prerender = false;

const bodySchema = z.object({ checked: z.boolean() });

/** Ticks one of the member's list items off (or back on). Another member's item is a 404. */
export const PATCH: APIRoute = async (context) => {
  if (!context.locals.user) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }

  const id = z.uuid().safeParse(context.params.id);
  if (!id.success) {
    return Response.json({ error: "not_found" }, { status: 404 });
  }

  const body = bodySchema.safeParse(await context.request.json().catch(() => null));
  if (!body.success) {
    return Response.json({ error: "invalid" }, { status: 400 });
  }

  const supabase = createClient(context.request.headers, context.cookies);
  if (!supabase) {
    return Response.json({ error: "not_configured" }, { status: 503 });
  }

  let updated: boolean;
  try {
    updated = await setShoppingItemChecked(supabase, id.data, body.data.checked);
  } catch (error) {
    // eslint-disable-next-line no-console -- server-side log; the member gets a generic error
    console.error("Ticking off a shopping list item failed", error);
    return Response.json({ error: "save_failed" }, { status: 500 });
  }
  if (!updated) {
    return Response.json({ error: "not_found" }, { status: 404 });
  }

  return Response.json({ id: id.data, checked: body.data.checked });
};
