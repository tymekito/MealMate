import Anthropic from "@anthropic-ai/sdk";
import type { APIRoute } from "astro";
import { ANTHROPIC_API_KEY, OPENROUTER_API_KEY } from "astro:env/server";
import { z } from "zod";
import { runAssistantTurn } from "@/lib/assistant/chat";
import { buildWebSearchTool, resolveAssistantGateway } from "@/lib/assistant/gateway";
import { isBudgetExhausted } from "@/lib/assistant/pricing";
import { assistantActions, assistantReadTools } from "@/lib/assistant/registry";
import { createAssistantRepository } from "@/lib/assistant/repository";
import { todayInAppTimeZone } from "@/lib/services/daily-targets";
import { createClient } from "@/lib/supabase";

export const prerender = false;

const MAX_MESSAGES = 40;
const MAX_USER_TEXT = 2000;

// Earlier turns are passed back to the API as-is (the API itself verifies them), so only their outline is checked.
const historyMessageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.union([z.string(), z.array(z.looseObject({ type: z.string() })).min(1)]),
});

const lastMessageSchema = z.object({
  role: z.literal("user"),
  content: z
    .string()
    .max(MAX_USER_TEXT)
    .refine((text) => text.trim().length > 0),
});

const bodySchema = z.object({
  messages: z
    .array(historyMessageSchema)
    .min(1)
    .max(MAX_MESSAGES)
    .refine((messages) => lastMessageSchema.safeParse(messages.at(-1)).success, {
      message: `The last message must be a user message with 1-${MAX_USER_TEXT} characters of text`,
    }),
});

export const POST: APIRoute = async (context) => {
  if (!context.locals.user) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }

  const supabase = createClient(context.request.headers, context.cookies);
  const gateway = resolveAssistantGateway({ openRouterKey: OPENROUTER_API_KEY, anthropicKey: ANTHROPIC_API_KEY });
  if (!gateway || !supabase) {
    return Response.json({ error: "not_configured" }, { status: 503 });
  }

  const body = bodySchema.safeParse(await context.request.json().catch(() => null));
  if (!body.success) {
    return Response.json({ error: "invalid_request" }, { status: 400 });
  }

  const repository = createAssistantRepository(supabase);
  // Checked once per member message, before any model call.
  if (isBudgetExhausted(await repository.costThisMonth())) {
    return Response.json({ error: "budget_exhausted" }, { status: 429 });
  }

  const anthropic = new Anthropic(gateway.clientOptions);
  try {
    const result = await runAssistantTurn(
      {
        createMessage: (params) => anthropic.messages.create(params),
        createDraft: (input) => repository.createDraft(input),
        recordUsage: (model, usage) => repository.recordUsage(model, usage),
        actions: assistantActions,
        readTools: assistantReadTools,
        context: { supabase, userId: context.locals.user.id },
        today: todayInAppTimeZone(),
        model: gateway.model,
        webSearchTool: (maxUses) => buildWebSearchTool(gateway, maxUses),
      },
      // Shape outline validated above; block contents are validated by the API.
      body.data.messages as Anthropic.MessageParam[],
    );
    return Response.json(result);
  } catch (error) {
    if (error instanceof Anthropic.AnthropicError) {
      return Response.json({ error: "model_error" }, { status: 502 });
    }
    throw error;
  }
};
