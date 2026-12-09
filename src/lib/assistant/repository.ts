import type Anthropic from "@anthropic-ai/sdk";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/db/database.types";
import type { CreateDraftInput } from "@/lib/assistant/chat";
import { toDraftDTO, type DraftStore } from "@/lib/assistant/drafts";
import { costUsd } from "@/lib/assistant/pricing";
import { dbError } from "@/lib/data-access-error";
import type { AssistantDraftDTO } from "@/types";

/**
 * Supabase-backed operations for the assistant, run on the member's session: RLS limits every query
 * to the member's own rows, and `user_id` defaults to `auth.uid()` on insert. All methods throw on
 * Supabase errors; presenting them is up to the caller.
 */
export function createAssistantRepository(supabase: SupabaseClient<Database>) {
  const drafts: DraftStore = {
    async transition(id, from, update) {
      const { data, error } = await supabase
        .from("assistant_drafts")
        .update(update)
        .eq("id", id)
        .eq("status", from)
        .select()
        .maybeSingle();
      if (error) {
        throw dbError("Failed to update assistant draft", error);
      }
      return data;
    },

    async exists(id) {
      const { data, error } = await supabase.from("assistant_drafts").select("id").eq("id", id).maybeSingle();
      if (error) {
        throw dbError("Failed to load assistant draft", error);
      }
      return data !== null;
    },

    async expireStale(before, update) {
      const { data, error } = await supabase
        .from("assistant_drafts")
        .update(update)
        .eq("status", "applying")
        .lt("updated_at", before)
        .select();
      if (error) {
        throw dbError("Failed to expire stale assistant drafts", error);
      }
      return data;
    },
  };

  return {
    drafts,

    async createDraft(input: CreateDraftInput): Promise<AssistantDraftDTO> {
      const { data, error } = await supabase
        .from("assistant_drafts")
        // The payload comes from a parsed JSON tool input, so it is JSON-serialisable.
        .insert({ action: input.action, payload: input.payload as NonNullable<Json>, summary: input.summary })
        .select()
        .single();
      if (error) {
        throw dbError("Failed to create assistant draft", error);
      }
      return toDraftDTO(data);
    },

    async recordUsage(model: string, usage: Anthropic.Usage): Promise<void> {
      const { error } = await supabase.from("ai_usage").insert({
        model,
        input_tokens: usage.input_tokens,
        output_tokens: usage.output_tokens,
        cache_creation_input_tokens: usage.cache_creation_input_tokens ?? 0,
        cache_read_input_tokens: usage.cache_read_input_tokens ?? 0,
        cost_usd: costUsd(usage),
      });
      if (error) {
        throw dbError("Failed to record AI usage", error);
      }
    },

    /** Total AI cost of the current month across all users (the global limit's input). */
    async costThisMonth(): Promise<number> {
      const { data, error } = await supabase.rpc("ai_cost_this_month");
      if (error) {
        throw dbError("Failed to load this month's AI cost", error);
      }
      return data;
    },

    async listPendingDrafts(): Promise<AssistantDraftDTO[]> {
      const { data, error } = await supabase
        .from("assistant_drafts")
        .select()
        .eq("status", "pending")
        .order("created_at", { ascending: false });
      if (error) {
        throw dbError("Failed to list pending assistant drafts", error);
      }
      return data.map(toDraftDTO);
    },
  };
}

export type AssistantRepository = ReturnType<typeof createAssistantRepository>;
