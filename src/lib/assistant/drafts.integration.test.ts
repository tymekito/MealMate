import type Anthropic from "@anthropic-ai/sdk";
import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { Database, Tables } from "@/db/database.types";
import type { AssistantAction, AssistantActionContext, AssistantActionResult } from "@/lib/assistant/actions";
import { runAssistantTurn } from "@/lib/assistant/chat";
import { approveDraft, rejectDraft, type ApproveDraftDeps } from "@/lib/assistant/drafts";
import { createAssistantRepository } from "@/lib/assistant/repository";
import { getRecipe, saveRecipe } from "@/lib/services/recipes-repository";
import { createUserPair, seedIngredientIds, uniqueName } from "@/test/integration/supabase";

/*
 * The draft / approval state machine against the real `assistant_drafts` table (Risk #5): the model
 * only ever proposes, nothing is written until the member approves, an approved draft runs exactly
 * once, and what is saved is what the draft card showed. The assistant registry is empty in
 * production, so the tests inject a test-only action, `create_test_recipe`, whose `execute` saves a
 * real recipe: "the database changed" is then directly observable as a recipe with the payload's
 * unique name, read back through the owner's own client. Nothing in the database is mocked or
 * in-memory; the only scripted part is the model (`createMessage`, as in chat.test.ts). Drafts are
 * created by the real `runAssistantTurn` -> `createAssistantRepository(client).createDraft`, decided
 * by the real `approveDraft` / `rejectDraft` over `createAssistantRepository(client).drafts`.
 * `recordUsage` is a stub: `ai_usage` is not under test here.
 *
 * Expected outcomes come from the contracts documented in drafts.ts / chat.ts / actions.ts and the
 * policies in supabase/migrations/20261111200000_assistant_drafts_and_usage.sql, never from a run:
 *   - a model tool call becomes a `pending` draft and nothing else; invalid input, an unknown tool
 *     name or a truncated (`max_tokens`) call become an `is_error` tool result and no draft row;
 *   - `approveDraft` claims `pending -> applying` with a conditional update, so exactly one of any
 *     number of concurrent approvals runs the action; the rest get `not_pending`; the final state
 *     is `applied` (with `result_message`) or `failed` (with `error`), and a failure is never retried;
 *   - rows are visible and writable only to their owner (own-row select/insert/update policies), so
 *     B's approve/reject of A's draft is `not_found`, and B's REST select/update of it match 0 rows.
 *
 * The characterization block pins what the code does today, not what the PRD requires; each case
 * is a gap or a missing limit found while reading the code (research.md §3, Gaps A to C) and its
 * rename or removal is the follow-up (test-plan §6.6):
 *   - the owner can edit `payload`, `status` through PostgREST (the update policy checks only
 *     `user_id`), so a tampered but schema-valid payload is executed while the stored summary is
 *     stale; an invalid one fails the draft; `applied -> pending` re-arms a draft for a second run;
 *   - a draft left in `applying` (a crash between claim and final update) is never recovered;
 *   - the raw model payload is stored as sent (extra keys included) while the summary is built
 *     from the parsed data; there is no size limit on payload or summary.
 *
 * Confirmed on the first live run (written from the contracts above, then run to observe the parts
 * the research only read statically; no assertion was loosened to make it pass):
 *   - every expectation held as written; the statically-read parts behaved as the research
 *     described: the owner's REST update of `payload` / `status` / `summary` succeeds (1 row), B's
 *     REST select and update of A's draft succeed with 0 rows (never an error), and B's
 *     `approveDraft` / `rejectDraft` on A's draft are `not_found` (the row is invisible to B).
 *   - the five concurrent approvals produce one `ok` and four `not_pending`, one `execute` call and
 *     one recipe (the conditional update is atomic in PostgREST/Postgres, no double execution).
 *   - a draft forced to `applying` stays there: `approveDraft` returns `not_pending` and nothing
 *     runs; an `applied -> pending` reset by the owner re-arms the draft (second recipe).
 *   - a 20 kB payload and summary are stored and approved without any error (no size cap).
 *
 * Each `it` creates its own recipes (run-unique names), drafts and action spies, so tests do not
 * depend on each other. One file = two sign-ups (A and B).
 */

interface TestUser {
  supabase: SupabaseClient<Database>;
  userId: string;
}

type DraftRow = Tables<"assistant_drafts">;

interface TestRecipeInput {
  name: string;
  servings: number;
}

type ExecuteImpl = (ctx: AssistantActionContext, input: TestRecipeInput) => Promise<AssistantActionResult>;

const MODEL = "test-gateway/claude-haiku";
const ACTION_NAME = "create_test_recipe";

const usage: Anthropic.Usage = {
  cache_creation: null,
  cache_creation_input_tokens: null,
  cache_read_input_tokens: null,
  inference_geo: null,
  input_tokens: 100,
  output_tokens: 20,
  output_tokens_details: null,
  server_tool_use: null,
  service_tier: "standard",
  speed: null,
};

let EGG: string;

// --- Scripted model ---

function response(stopReason: Anthropic.StopReason, content: Anthropic.ContentBlock[]): Anthropic.Message {
  return {
    id: "msg_test",
    type: "message",
    role: "assistant",
    model: MODEL,
    container: null,
    diagnostics: null,
    stop_details: null,
    stop_reason: stopReason,
    stop_sequence: null,
    content,
    usage,
  };
}

function toolUse(name: string, input: unknown): Anthropic.ToolUseBlock {
  return { type: "tool_use", id: "tu_1", name, input, caller: { type: "direct" } };
}

const endTurn = response("end_turn", [{ type: "text", text: "Gotowe.", citations: null }]);

/** The model proposes one tool call, then ends its turn; the real repository stores whatever draft results. */
async function proposeViaModel(
  user: TestUser,
  actions: AssistantAction[],
  call: Anthropic.ToolUseBlock,
  stopReason: Anthropic.StopReason = "tool_use",
) {
  const repository = createAssistantRepository(user.supabase);
  const scripted = [response(stopReason, [call]), endTurn];
  let next = 0;
  const createMessage = vi.fn((_params: Anthropic.MessageCreateParamsNonStreaming) => {
    const message = scripted[Math.min(next, scripted.length - 1)];
    next += 1;
    return Promise.resolve(message);
  });
  const result = await runAssistantTurn(
    {
      createMessage,
      createDraft: (input) => repository.createDraft(input),
      recordUsage: vi.fn((_model: string, _usage: Anthropic.Usage) => Promise.resolve()),
      actions,
      context: { supabase: user.supabase, userId: user.userId },
      model: MODEL,
    },
    [{ role: "user", content: "Dodaj przepis" }],
  );
  return result;
}

/** The single draft a turn created; fails the test when the model call did not produce exactly one. */
async function proposeOneDraft(user: TestUser, actions: AssistantAction[], input: unknown) {
  const result = await proposeViaModel(user, actions, toolUse(ACTION_NAME, input));
  expect(result.drafts).toHaveLength(1);
  const [draft] = result.drafts;
  return draft;
}

// --- Test-only action ---

/**
 * `create_test_recipe`: strict schema, a summary that shows name and servings, and an `execute` that
 * saves a real recipe as the approving member. `execute` is a spy so tests can count executions;
 * `run` overrides what it does (e.g. throws).
 */
function makeRecipeAction(run?: ExecuteImpl) {
  const execute = vi.fn<ExecuteImpl>(
    run ??
      (async (ctx, input) => {
        await saveRecipe(ctx.supabase, null, {
          name: input.name,
          servings: input.servings,
          steps: "",
          ingredients: [{ ingredientId: EGG, quantity: 1, unit: "piece" }],
        });
        return { message: `Zapisano przepis ${input.name}.` };
      }),
  );
  const action: AssistantAction<TestRecipeInput> = {
    name: ACTION_NAME,
    description: "Test-only: saves a recipe.",
    inputSchema: z.strictObject({ name: z.string().min(1).max(120), servings: z.number().int().min(1).max(50) }),
    summarize: (input) => `Zapisz przepis „${input.name}” na ${input.servings} porcji`,
    execute,
  };
  return { actions: [action] as AssistantAction[], execute };
}

function approvalDeps(user: TestUser, actions: AssistantAction[]): ApproveDraftDeps {
  return {
    store: createAssistantRepository(user.supabase).drafts,
    actions,
    context: { supabase: user.supabase, userId: user.userId },
  };
}

// --- Observing the database (through the owner's own client) ---

async function recipesNamed(user: TestUser, name: string) {
  const { data, error } = await user.supabase.from("recipes").select("id, name, servings").eq("name", name);
  if (error) {
    throw new Error(`Recipe lookup failed: ${error.message}`);
  }
  return data;
}

async function draftRow(user: TestUser, id: string): Promise<DraftRow> {
  const { data, error } = await user.supabase.from("assistant_drafts").select().eq("id", id).single();
  if (error) {
    throw new Error(`Draft ${id} not readable: ${error.message}`);
  }
  return data;
}

async function draftCount(user: TestUser): Promise<number> {
  const { count, error } = await user.supabase.from("assistant_drafts").select("id", { count: "exact", head: true });
  if (error) {
    throw new Error(`Draft count failed: ${error.message}`);
  }
  return count ?? 0;
}

/** What the owner can do to its own draft row through PostgREST (no column limit on the update policy). */
async function ownerUpdatesDraft(user: TestUser, id: string, patch: Partial<DraftRow>): Promise<void> {
  const { data, error } = await user.supabase.from("assistant_drafts").update(patch).eq("id", id).select();
  expect(error).toBeNull();
  expect(data).toHaveLength(1);
}

describe("assistant draft lifecycle against the database", () => {
  let a: TestUser;
  let b: TestUser;

  beforeAll(async () => {
    ({ a, b } = await createUserPair());
    EGG = (await seedIngredientIds(a.supabase, ["jajko"])).jajko;
  });

  describe("no write without approval", () => {
    it("a model tool call leaves a pending draft and no recipe; reject keeps it that way", async () => {
      const name = uniqueName("Draft pending");
      const { actions, execute } = makeRecipeAction();

      const draft = await proposeOneDraft(a, actions, { name, servings: 3 });

      // Proposed, not applied: a pending draft, an untouched recipe table, no execution.
      expect(draft.status).toBe("pending");
      expect((await draftRow(a, draft.id)).status).toBe("pending");
      expect(await recipesNamed(a, name)).toEqual([]);
      expect(execute).not.toHaveBeenCalled();
      const pending = await createAssistantRepository(a.supabase).listPendingDrafts();
      expect(pending.map((row) => row.id)).toContain(draft.id);

      const rejected = await rejectDraft({ store: approvalDeps(a, actions).store }, draft.id);

      expect(rejected).toMatchObject({ ok: true, draft: { id: draft.id, status: "rejected" } });
      const stored = await draftRow(a, draft.id);
      expect(stored.status).toBe("rejected");
      expect(stored.decided_at).not.toBeNull();
      expect(await recipesNamed(a, name)).toEqual([]);
      expect(execute).not.toHaveBeenCalled();
      // A rejected draft is no longer pending and cannot be approved afterwards.
      const afterReject = await createAssistantRepository(a.supabase).listPendingDrafts();
      expect(afterReject.map((row) => row.id)).not.toContain(draft.id);
      expect(await approveDraft(approvalDeps(a, actions), draft.id)).toEqual({ ok: false, reason: "not_pending" });
      expect(await recipesNamed(a, name)).toEqual([]);
      expect(execute).not.toHaveBeenCalled();
    });

    it("reject after approve is not_pending and leaves the applied draft and its recipe alone", async () => {
      const name = uniqueName("Draft reject-late");
      const { actions } = makeRecipeAction();
      const draft = await proposeOneDraft(a, actions, { name, servings: 2 });
      const deps = approvalDeps(a, actions);
      expect(await approveDraft(deps, draft.id)).toMatchObject({ ok: true, draft: { status: "applied" } });

      const result = await rejectDraft({ store: deps.store }, draft.id);

      expect(result).toEqual({ ok: false, reason: "not_pending" });
      expect((await draftRow(a, draft.id)).status).toBe("applied");
      expect(await recipesNamed(a, name)).toHaveLength(1);
    });
  });

  describe("saved = shown", () => {
    it("approval saves exactly one recipe whose name and servings match the stored payload and the summary", async () => {
      const name = uniqueName("Draft shown");
      const servings = 4;
      const { actions, execute } = makeRecipeAction();
      const draft = await proposeOneDraft(a, actions, { name, servings });
      // Before approval: nothing written.
      expect(await recipesNamed(a, name)).toEqual([]);

      const result = await approveDraft(approvalDeps(a, actions), draft.id);

      expect(result).toMatchObject({ ok: true, draft: { id: draft.id, status: "applied", error: null } });
      expect(execute).toHaveBeenCalledTimes(1);
      const stored = await draftRow(a, draft.id);
      expect(stored.status).toBe("applied");
      expect(stored.result_message).toBe(`Zapisano przepis ${name}.`);
      expect(stored.error).toBeNull();
      expect(stored.decided_at).not.toBeNull();

      const recipes = await recipesNamed(a, name);
      expect(recipes).toHaveLength(1);
      // The recipe equals the stored payload ...
      expect(stored.payload).toEqual({ name, servings });
      expect(recipes[0]).toMatchObject({ name, servings });
      // ... and the values the draft card showed (the stored summary) are those same values.
      expect(stored.summary).toContain(name);
      expect(stored.summary).toContain(`${servings} porcji`);
      const recipe = await getRecipe(a.supabase, recipes[0].id);
      expect(recipe).toMatchObject({ name, servings });
      expect(recipe?.ingredients).toHaveLength(1);
    });
  });

  describe("once", () => {
    it("a sequential second approval is not_pending and still leaves one recipe", async () => {
      const name = uniqueName("Draft twice");
      const { actions, execute } = makeRecipeAction();
      const draft = await proposeOneDraft(a, actions, { name, servings: 2 });
      const deps = approvalDeps(a, actions);

      const first = await approveDraft(deps, draft.id);
      const second = await approveDraft(deps, draft.id);

      expect(first).toMatchObject({ ok: true, draft: { status: "applied" } });
      expect(second).toEqual({ ok: false, reason: "not_pending" });
      expect(execute).toHaveBeenCalledTimes(1);
      expect(await recipesNamed(a, name)).toHaveLength(1);
      expect((await draftRow(a, draft.id)).status).toBe("applied");
    });

    it("five concurrent approvals: exactly one wins, four get not_pending, one recipe", async () => {
      const name = uniqueName("Draft race");
      const { actions, execute } = makeRecipeAction();
      const draft = await proposeOneDraft(a, actions, { name, servings: 2 });
      const deps = approvalDeps(a, actions);

      const results = await Promise.all(Array.from({ length: 5 }, () => approveDraft(deps, draft.id)));

      expect(results.filter((result) => result.ok)).toHaveLength(1);
      expect(results.filter((result) => !result.ok && result.reason === "not_pending")).toHaveLength(4);
      expect(execute).toHaveBeenCalledTimes(1);
      expect(await recipesNamed(a, name)).toHaveLength(1);
      expect((await draftRow(a, draft.id)).status).toBe("applied");
    });
  });

  describe("model inputs that are not the perfect draft", () => {
    it.each([
      {
        label: "input that fails the schema (servings is not a number)",
        call: (name: string) => toolUse(ACTION_NAME, { name, servings: "dużo" }),
        stopReason: "tool_use" as const,
      },
      {
        label: "input with an extra key (strict schema)",
        call: (name: string) => toolUse(ACTION_NAME, { name, servings: 2, extra: true }),
        stopReason: "tool_use" as const,
      },
      {
        label: "an unknown tool name",
        call: (name: string) => toolUse("delete_everything", { name, servings: 2 }),
        stopReason: "tool_use" as const,
      },
      {
        label: "a truncated call (stop_reason max_tokens) with otherwise valid input",
        call: (name: string) => toolUse(ACTION_NAME, { name, servings: 2 }),
        stopReason: "max_tokens" as const,
      },
    ])("$label creates no draft row and no recipe", async ({ call, stopReason }) => {
      const name = uniqueName("Draft rejected-input");
      const { actions, execute } = makeRecipeAction();
      const draftsBefore = await draftCount(a);
      const pendingBefore = await createAssistantRepository(a.supabase).listPendingDrafts();

      const result = await proposeViaModel(a, actions, call(name), stopReason);

      expect(result.drafts).toEqual([]);
      expect(await draftCount(a)).toBe(draftsBefore);
      expect(await createAssistantRepository(a.supabase).listPendingDrafts()).toEqual(pendingBefore);
      expect(await recipesNamed(a, name)).toEqual([]);
      expect(execute).not.toHaveBeenCalled();
      // The model is told, per tool_use, that nothing was created.
      const results = result.appendedMessages.at(1)?.content;
      expect(Array.isArray(results) ? results : []).toEqual([expect.objectContaining({ is_error: true })]);
    });
  });

  describe("failure handling", () => {
    it("an execute that throws marks the draft failed with the error, writes no recipe and is never retried", async () => {
      const name = uniqueName("Draft failing");
      const { actions, execute } = makeRecipeAction(() => Promise.reject(new Error("Baza niedostępna")));
      const draft = await proposeOneDraft(a, actions, { name, servings: 2 });
      const deps = approvalDeps(a, actions);

      const first = await approveDraft(deps, draft.id);

      expect(first).toMatchObject({
        ok: true,
        draft: { status: "failed", error: "Baza niedostępna", resultMessage: null },
      });
      const stored = await draftRow(a, draft.id);
      expect(stored).toMatchObject({ status: "failed", error: "Baza niedostępna", result_message: null });
      expect(stored.decided_at).not.toBeNull();
      expect(await recipesNamed(a, name)).toEqual([]);

      const second = await approveDraft(deps, draft.id);

      expect(second).toEqual({ ok: false, reason: "not_pending" });
      expect(execute).toHaveBeenCalledTimes(1);
      expect(await recipesNamed(a, name)).toEqual([]);
    });
  });

  describe("cross-user", () => {
    it("B cannot approve or reject A's draft, cannot list it, and REST select/update of it touch nothing", async () => {
      const name = uniqueName("Draft foreign");
      const { actions, execute } = makeRecipeAction();
      const draft = await proposeOneDraft(a, actions, { name, servings: 2 });
      const before = await draftRow(a, draft.id);
      const bDeps = approvalDeps(b, actions);

      const approved = await approveDraft(bDeps, draft.id);
      const rejected = await rejectDraft({ store: bDeps.store }, draft.id);

      // Not "not_pending": to B the draft does not exist.
      expect(approved).toEqual({ ok: false, reason: "not_found" });
      expect(rejected).toEqual({ ok: false, reason: "not_found" });
      expect(execute).not.toHaveBeenCalled();
      expect(await recipesNamed(a, name)).toEqual([]);
      expect(await recipesNamed(b, name)).toEqual([]);

      const bPending = await createAssistantRepository(b.supabase).listPendingDrafts();
      expect(bPending.map((row) => row.id)).not.toContain(draft.id);

      const select = await b.supabase.from("assistant_drafts").select().eq("id", draft.id);
      expect(select.error).toBeNull();
      expect(select.data).toEqual([]);
      const update = await b.supabase
        .from("assistant_drafts")
        .update({ status: "applied", payload: { name: "hijacked", servings: 9 }, summary: "hijacked" })
        .eq("id", draft.id)
        .select();
      expect(update.error).toBeNull();
      expect(update.data).toEqual([]);

      // A's draft is exactly as it was, still pending (and A can still decide it).
      expect(await draftRow(a, draft.id)).toEqual(before);
      expect((await createAssistantRepository(a.supabase).listPendingDrafts()).map((row) => row.id)).toContain(
        draft.id,
      );
      expect(await approveDraft(approvalDeps(a, actions), draft.id)).toMatchObject({
        ok: true,
        draft: { status: "applied" },
      });
      expect(await recipesNamed(a, name)).toHaveLength(1);
      expect(await recipesNamed(b, name)).toEqual([]);
    });
  });

  describe("characterization (pins current behaviour, not a requirement; see follow-up in test-plan §6.6)", () => {
    it("loose-schema action: the raw payload keeps an extra key while the summary is built from parsed data", async () => {
      const name = uniqueName("Draft loose");
      const execute = vi.fn<ExecuteImpl>(() => Promise.resolve({ message: "ok" }));
      const loose: AssistantAction<TestRecipeInput> = {
        name: ACTION_NAME,
        description: "Test-only: a loose schema (zod strips unknown keys instead of rejecting them).",
        inputSchema: z.object({ name: z.string().min(1), servings: z.number().int() }),
        summarize: (input) => `Zapisz przepis „${input.name}” na ${input.servings} porcji`,
        execute,
      };
      const actions = [loose] as AssistantAction[];

      const draft = await proposeOneDraft(a, actions, { name, servings: 2, injected: "extra" });

      const stored = await draftRow(a, draft.id);
      expect(stored.payload).toEqual({ name, servings: 2, injected: "extra" });
      expect(stored.summary).toBe(`Zapisz przepis „${name}” na 2 porcji`);
      expect(stored.summary).not.toContain("injected");

      // On approval the action receives the parsed data: the extra key does not reach `execute`.
      await approveDraft(approvalDeps(a, actions), draft.id);
      expect(execute).toHaveBeenCalledTimes(1);
      expect(execute.mock.calls[0]?.[1]).toEqual({ name, servings: 2 });
    });

    it("no size cap: a ~20 kB payload and summary are stored and approved", async () => {
      const text = "x".repeat(20_000);
      const execute = vi.fn((_ctx: AssistantActionContext, input: { text: string }) =>
        Promise.resolve({ message: `Odebrano ${input.text.length} znaków.` }),
      );
      const echo: AssistantAction<{ text: string }> = {
        name: "echo_test",
        description: "Test-only: echoes the length of its text.",
        inputSchema: z.strictObject({ text: z.string() }),
        summarize: (input) => `Echo: ${input.text}`,
        execute,
      };
      const actions = [echo] as AssistantAction[];

      const result = await proposeViaModel(a, actions, toolUse("echo_test", { text }));

      expect(result.drafts).toHaveLength(1);
      const stored = await draftRow(a, result.drafts[0].id);
      expect(stored.payload).toEqual({ text });
      expect(stored.summary).toHaveLength("Echo: ".length + 20_000);

      const approved = await approveDraft(approvalDeps(a, actions), stored.id);
      expect(approved).toMatchObject({
        ok: true,
        draft: { status: "applied", resultMessage: "Odebrano 20000 znaków." },
      });
    });

    it("owner edits the payload to an invalid shape: approval fails the draft, execute is not called, no recipe", async () => {
      const name = uniqueName("Draft tampered-invalid");
      const { actions, execute } = makeRecipeAction();
      const draft = await proposeOneDraft(a, actions, { name, servings: 2 });
      await ownerUpdatesDraft(a, draft.id, { payload: { name, servings: "many" } });

      const result = await approveDraft(approvalDeps(a, actions), draft.id);

      expect(result).toMatchObject({ ok: true, draft: { status: "failed", error: "Dane szkicu są nieprawidłowe." } });
      expect(execute).not.toHaveBeenCalled();
      expect(await recipesNamed(a, name)).toEqual([]);
      expect((await draftRow(a, draft.id)).status).toBe("failed");
    });

    it("owner edits the payload to another valid value: it executes with the tampered payload, the summary is stale", async () => {
      const name = uniqueName("Draft tampered-valid");
      const swapped = uniqueName("Draft swapped");
      const { actions, execute } = makeRecipeAction();
      const draft = await proposeOneDraft(a, actions, { name, servings: 2 });
      await ownerUpdatesDraft(a, draft.id, { payload: { name: swapped, servings: 9 } });

      const result = await approveDraft(approvalDeps(a, actions), draft.id);

      expect(result).toMatchObject({ ok: true, draft: { status: "applied" } });
      expect(execute).toHaveBeenCalledTimes(1);
      // The recipe that exists is the tampered one; the card text still describes the original.
      expect(await recipesNamed(a, name)).toEqual([]);
      expect(await recipesNamed(a, swapped)).toEqual([expect.objectContaining({ name: swapped, servings: 9 })]);
      const stored = await draftRow(a, draft.id);
      expect(stored.summary).toContain(name);
      expect(stored.summary).not.toContain(swapped);
    });

    it("owner resets applied -> pending through REST: the second approval runs the action again", async () => {
      const name = uniqueName("Draft re-armed");
      const { actions, execute } = makeRecipeAction();
      const draft = await proposeOneDraft(a, actions, { name, servings: 2 });
      const deps = approvalDeps(a, actions);
      expect(await approveDraft(deps, draft.id)).toMatchObject({ ok: true, draft: { status: "applied" } });
      expect(await recipesNamed(a, name)).toHaveLength(1);

      await ownerUpdatesDraft(a, draft.id, { status: "pending" });
      const again = await approveDraft(deps, draft.id);

      expect(again).toMatchObject({ ok: true, draft: { status: "applied" } });
      expect(execute).toHaveBeenCalledTimes(2);
      expect(await recipesNamed(a, name)).toHaveLength(2);
    });

    it("a draft left in applying is never recovered: approval returns not_pending and nothing runs", async () => {
      const name = uniqueName("Draft stuck");
      const { actions, execute } = makeRecipeAction();
      const draft = await proposeOneDraft(a, actions, { name, servings: 2 });
      // What a crash between the claim and the final update leaves behind.
      await ownerUpdatesDraft(a, draft.id, { status: "applying" });

      const result = await approveDraft(approvalDeps(a, actions), draft.id);

      expect(result).toEqual({ ok: false, reason: "not_pending" });
      expect((await draftRow(a, draft.id)).status).toBe("applying");
      expect(execute).not.toHaveBeenCalled();
      expect(await recipesNamed(a, name)).toEqual([]);
    });
  });
});
