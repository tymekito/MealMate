import type Anthropic from "@anthropic-ai/sdk";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { Tables } from "@/db/database.types";
import type { AssistantAction, AssistantActionContext, AssistantActionResult } from "@/lib/assistant/actions";
import { runAssistantTurn } from "@/lib/assistant/chat";
import {
  approveDraft,
  expireStaleApplying,
  rejectDraft,
  STALE_APPLYING_ERROR,
  type ApproveDraftDeps,
} from "@/lib/assistant/drafts";
import { createAssistantRepository } from "@/lib/assistant/repository";
import { todayInAppTimeZone } from "@/lib/services/daily-targets";
import { getRecipe, saveRecipe } from "@/lib/services/recipes-repository";
import { draftRow, recipesNamed } from "@/test/integration/fixtures";
import { createUserPair, seedIngredientIds, uniqueName, type TestUser } from "@/test/integration/supabase";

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
 * policies in supabase/migrations/20261111200000_assistant_drafts_and_usage.sql:
 *   - a model tool call becomes a `pending` draft and nothing else; invalid input, an unknown tool
 *     name or a truncated (`max_tokens`) call become an `is_error` tool result and no draft row;
 *   - `approveDraft` claims `pending -> applying` with a conditional update, so exactly one of any
 *     number of concurrent approvals runs the action; the rest get `not_pending`; the final state
 *     is `applied` (with `result_message`) or `failed` (with `error`), and a failure is never retried;
 *   - rows are visible and writable only to their owner (own-row select/insert/update policies), so
 *     B's approve/reject of A's draft is `not_found`, and B's REST select/update of it match 0 rows.
 *
 * "draft integrity (database guard)" holds the requirements of the `assistant_drafts_guard` trigger
 * (supabase/migrations/20261127220000_assistant_draft_guard.sql), which applies to every client,
 * direct REST included: a draft's `id`, `action`, `payload`, `summary`, `user_id` and `created_at` never
 * change; `applied`, `failed` and `rejected` rows are frozen; the status only moves
 * `pending -> applying | rejected` and `applying -> applied | failed`; `result_message`, `error` and
 * `decided_at` change only together with a terminal status; `updated_at` advances on every change.
 * A refused update is a `42501` error (the message is for developers and is not pinned) and leaves
 * the row exactly as it was.
 *
 * "validated payload" holds the requirement that the stored payload is the schema-parsed value, exactly
 * what `summarize` received and what `execute` later receives: an unknown key of a loose schema never
 * reaches the table.
 *
 * "stale applying recovery" holds the requirement that a draft stuck in `applying` (a crash between the
 * claim and the final update) ends as `failed` with a message and without running the action: the sweep
 * `expireStaleApplying` only touches the caller's own `applying` rows last changed before its cutoff.
 * `updated_at` is set by the trigger and cannot be backdated through REST, so the tests move the clock
 * of the sweep instead: a sweep whose `now` is a day ahead sees the draft as old, one on the real clock
 * does not.
 *
 * The characterization block pins what the code does today, not what the PRD requires; its one case is
 * a missing limit found while reading the code (research.md §3, Gap C) and its rename or removal is the
 * follow-up (test-plan §6.6): there is no size limit on payload or summary.
 *
 * The parts the research only read statically were observed on a live run and are pinned: B's REST
 * select and update of A's draft succeed with 0 rows (never an error); B's `approveDraft` /
 * `rejectDraft` on A's draft are `not_found`; five concurrent approvals give one `ok` and four
 * `not_pending`, one `execute` call and one recipe; a 20 kB payload and summary are stored and approved
 * without any error.
 *
 * Each `it` creates its own recipes (run-unique names), drafts and action spies, so tests do not
 * depend on each other. One file = two sign-ups (A and B).
 */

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
function proposeViaModel(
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
  return runAssistantTurn(
    {
      createMessage,
      createDraft: (input) => repository.createDraft(input),
      recordUsage: vi.fn((_model: string, _usage: Anthropic.Usage) => Promise.resolve()),
      actions,
      readTools: [],
      context: { supabase: user.supabase, userId: user.userId },
      today: todayInAppTimeZone(),
      model: MODEL,
      webSearchTool: () => ({ type: "test_web_search" }) as unknown as Anthropic.ToolUnion,
    },
    [{ role: "user", content: "Dodaj przepis" }],
  );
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

async function draftCount(user: TestUser): Promise<number> {
  const { count, error } = await user.supabase.from("assistant_drafts").select("id", { count: "exact", head: true });
  if (error) {
    throw new Error(`Draft count failed: ${error.message}`);
  }
  return count ?? 0;
}

/** The owner's own update of a draft row through PostgREST, whatever the outcome (the guard trigger decides). */
function ownerTriesUpdate(user: TestUser, id: string, patch: Partial<DraftRow>) {
  return user.supabase.from("assistant_drafts").update(patch).eq("id", id).select();
}

/** A legal update the owner makes through PostgREST: it succeeds and touches exactly one row. */
async function ownerUpdatesDraft(user: TestUser, id: string, patch: Partial<DraftRow>): Promise<void> {
  const { data, error } = await ownerTriesUpdate(user, id, patch);
  expect(error).toBeNull();
  expect(data).toHaveLength(1);
}

/** The guard trigger refused the update with `insufficient_privilege` and a message (not pinned). */
function expectGuardRefused(result: { error: { code: string; message: string } | null }, context: string): void {
  expect(result.error?.code, context).toBe("42501");
  expect(result.error?.message, context).toMatch(/\S/);
}

/** `updated_at` as a timestamp, for "advanced" comparisons (separate requests are more than 1 ms apart). */
function updatedAtMs(row: DraftRow): number {
  return Date.parse(row.updated_at);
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

  describe("draft integrity (database guard)", () => {
    it.each([
      {
        label: "payload edited to another valid value",
        patch: ({ name }: { name: string; bUserId: string }): Partial<DraftRow> => ({
          payload: { name: `${name} swapped`, servings: 9 },
        }),
      },
      {
        label: "payload edited to an invalid shape",
        patch: ({ name }: { name: string; bUserId: string }): Partial<DraftRow> => ({
          payload: { name, servings: "many" },
        }),
      },
      { label: "summary rewritten", patch: (): Partial<DraftRow> => ({ summary: "Zapisz coś zupełnie innego" }) },
      { label: "action changed", patch: (): Partial<DraftRow> => ({ action: "delete_everything" }) },
      {
        label: "draft handed to another user",
        patch: ({ bUserId }: { name: string; bUserId: string }): Partial<DraftRow> => ({ user_id: bUserId }),
      },
      { label: "id replaced", patch: (): Partial<DraftRow> => ({ id: crypto.randomUUID() }) },
      {
        label: "created_at backdated",
        patch: (): Partial<DraftRow> => ({ created_at: "2000-01-01T00:00:00+00:00" }),
      },
    ])("the owner's REST update is refused and the row is unchanged: $label", async ({ patch }) => {
      const name = uniqueName("Draft guard-content");
      const { actions, execute } = makeRecipeAction();
      const draft = await proposeOneDraft(a, actions, { name, servings: 2 });
      const before = await draftRow(a, draft.id);

      const result = await ownerTriesUpdate(a, draft.id, patch({ name, bUserId: b.userId }));

      expectGuardRefused(result, "content update");
      expect(result.data).toBeNull();
      // Full-row snapshot: no column moved, `updated_at` included (a refused update changes nothing).
      expect(await draftRow(a, draft.id)).toEqual(before);
      expect(execute).not.toHaveBeenCalled();
      expect(await recipesNamed(a, name)).toEqual([]);
    });

    it("a legal change combined with a forbidden one is refused as a whole", async () => {
      const name = uniqueName("Draft guard-mixed");
      const { actions } = makeRecipeAction();
      const draft = await proposeOneDraft(a, actions, { name, servings: 2 });
      const before = await draftRow(a, draft.id);

      const result = await ownerTriesUpdate(a, draft.id, {
        status: "rejected",
        decided_at: new Date().toISOString(),
        summary: "rewritten while rejecting",
      });

      expectGuardRefused(result, "reject plus summary edit");
      expect(await draftRow(a, draft.id)).toEqual(before);
    });

    it.each([
      {
        label: "applied",
        finish: async (user: TestUser, name: string) => {
          const { actions, execute } = makeRecipeAction();
          const draft = await proposeOneDraft(user, actions, { name, servings: 2 });
          expect(await approveDraft(approvalDeps(user, actions), draft.id)).toMatchObject({
            ok: true,
            draft: { status: "applied" },
          });
          return { draft, actions, execute, executions: 1, recipes: 1 };
        },
      },
      {
        label: "failed",
        finish: async (user: TestUser, name: string) => {
          const { actions, execute } = makeRecipeAction(() => Promise.reject(new Error("Baza niedostępna")));
          const draft = await proposeOneDraft(user, actions, { name, servings: 2 });
          expect(await approveDraft(approvalDeps(user, actions), draft.id)).toMatchObject({
            ok: true,
            draft: { status: "failed" },
          });
          return { draft, actions, execute, executions: 1, recipes: 0 };
        },
      },
      {
        label: "rejected",
        finish: async (user: TestUser, name: string) => {
          const { actions, execute } = makeRecipeAction();
          const draft = await proposeOneDraft(user, actions, { name, servings: 2 });
          expect(await rejectDraft({ store: approvalDeps(user, actions).store }, draft.id)).toMatchObject({
            ok: true,
            draft: { status: "rejected" },
          });
          return { draft, actions, execute, executions: 0, recipes: 0 };
        },
      },
    ])("a $label draft is frozen: no column can be changed and it cannot go back to pending", async ({ finish }) => {
      const name = uniqueName("Draft guard-frozen");
      const { draft, actions, execute, executions, recipes } = await finish(a, name);
      const before = await draftRow(a, draft.id);
      const patches: Partial<DraftRow>[] = [
        { status: "pending" },
        { status: "applying" },
        { status: "applied" },
        { status: "failed" },
        { status: "rejected" },
        { payload: { name, servings: 7 } },
        { summary: "edited after the decision" },
        { result_message: "edited after the decision" },
        { error: "edited after the decision" },
        { decided_at: new Date().toISOString() },
      ];

      for (const patch of patches) {
        const result = await ownerTriesUpdate(a, draft.id, patch);
        expectGuardRefused(result, JSON.stringify(patch));
        expect(await draftRow(a, draft.id), JSON.stringify(patch)).toEqual(before);
      }

      // Nothing re-armed: a second approval does not run again and the recipes are as they were.
      expect(await approveDraft(approvalDeps(a, actions), draft.id)).toEqual({ ok: false, reason: "not_pending" });
      expect(execute).toHaveBeenCalledTimes(executions);
      expect(await recipesNamed(a, name)).toHaveLength(recipes);
    });

    it("execution cannot be skipped: pending -> applied and pending -> failed through REST are refused", async () => {
      const name = uniqueName("Draft guard-skip");
      const { actions, execute } = makeRecipeAction();
      const draft = await proposeOneDraft(a, actions, { name, servings: 2 });
      const before = await draftRow(a, draft.id);
      const decidedAt = new Date().toISOString();

      const applied = await ownerTriesUpdate(a, draft.id, {
        status: "applied",
        result_message: "Zapisano bez wykonania.",
        decided_at: decidedAt,
      });
      const failed = await ownerTriesUpdate(a, draft.id, {
        status: "failed",
        error: "Wymyślony błąd.",
        decided_at: decidedAt,
      });

      expectGuardRefused(applied, "pending -> applied");
      expectGuardRefused(failed, "pending -> failed");
      expect(await draftRow(a, draft.id)).toEqual(before);
      expect(execute).not.toHaveBeenCalled();
      // The draft is still pending, so the real approval still runs the action.
      expect(await approveDraft(approvalDeps(a, actions), draft.id)).toMatchObject({
        ok: true,
        draft: { status: "applied" },
      });
      expect(execute).toHaveBeenCalledTimes(1);
      expect(await recipesNamed(a, name)).toHaveLength(1);
    });

    it("the result columns change only together with a terminal status", async () => {
      const name = uniqueName("Draft guard-result");
      const { actions } = makeRecipeAction();
      const draft = await proposeOneDraft(a, actions, { name, servings: 2 });
      const pending = await draftRow(a, draft.id);

      // Pending: result columns on their own, or next to the claim, are refused.
      for (const patch of [
        { result_message: "Zapisano." },
        { error: "Błąd." },
        { decided_at: new Date().toISOString() },
        { status: "applying" as const, decided_at: new Date().toISOString() },
      ] satisfies Partial<DraftRow>[]) {
        expectGuardRefused(await ownerTriesUpdate(a, draft.id, patch), JSON.stringify(patch));
        expect(await draftRow(a, draft.id), JSON.stringify(patch)).toEqual(pending);
      }

      // Applying: the same, until the update that finishes the draft.
      await ownerUpdatesDraft(a, draft.id, { status: "applying" });
      const applying = await draftRow(a, draft.id);
      expectGuardRefused(await ownerTriesUpdate(a, draft.id, { result_message: "Zapisano." }), "applying + message");
      expect(await draftRow(a, draft.id)).toEqual(applying);
    });

    it("the status is one-way: applying cannot go back to pending or be rejected", async () => {
      const name = uniqueName("Draft guard-oneway");
      const { actions } = makeRecipeAction();
      const draft = await proposeOneDraft(a, actions, { name, servings: 2 });
      await ownerUpdatesDraft(a, draft.id, { status: "applying" });
      const applying = await draftRow(a, draft.id);

      const back = await ownerTriesUpdate(a, draft.id, { status: "pending" });
      const rejected = await ownerTriesUpdate(a, draft.id, {
        status: "rejected",
        decided_at: new Date().toISOString(),
      });

      expectGuardRefused(back, "applying -> pending");
      expectGuardRefused(rejected, "applying -> rejected");
      expect(await draftRow(a, draft.id)).toEqual(applying);
    });

    it("legal edges still work through REST and `updated_at` advances on each change", async () => {
      const name = uniqueName("Draft guard-legal");
      const { actions, execute } = makeRecipeAction();
      const draft = await proposeOneDraft(a, actions, { name, servings: 2 });
      const created = await draftRow(a, draft.id);

      // pending -> applying -> applied, one update each.
      await ownerUpdatesDraft(a, draft.id, { status: "applying" });
      const applying = await draftRow(a, draft.id);
      await ownerUpdatesDraft(a, draft.id, {
        status: "applied",
        result_message: "Zapisano.",
        decided_at: new Date().toISOString(),
      });
      const applied = await draftRow(a, draft.id);

      expect(applying.status).toBe("applying");
      expect(applied).toMatchObject({ status: "applied", result_message: "Zapisano.", error: null });
      expect(updatedAtMs(applying)).toBeGreaterThan(updatedAtMs(created));
      expect(updatedAtMs(applied)).toBeGreaterThan(updatedAtMs(applying));
      // Content is as proposed.
      expect({ action: applied.action, payload: applied.payload, summary: applied.summary }).toEqual({
        action: created.action,
        payload: created.payload,
        summary: created.summary,
      });
      expect(execute).not.toHaveBeenCalled();

      // pending -> rejected on another draft.
      const other = await proposeOneDraft(a, actions, { name: uniqueName("Draft guard-reject"), servings: 2 });
      const otherCreated = await draftRow(a, other.id);
      await ownerUpdatesDraft(a, other.id, { status: "rejected", decided_at: new Date().toISOString() });
      const rejected = await draftRow(a, other.id);
      expect(rejected.status).toBe("rejected");
      expect(rejected.decided_at).not.toBeNull();
      expect(updatedAtMs(rejected)).toBeGreaterThan(updatedAtMs(otherCreated));
    });

    it("a normal approval still ends applied, and `updated_at` moves past the creation time", async () => {
      const name = uniqueName("Draft guard-approve");
      const { actions, execute } = makeRecipeAction();
      const draft = await proposeOneDraft(a, actions, { name, servings: 3 });
      const created = await draftRow(a, draft.id);

      const result = await approveDraft(approvalDeps(a, actions), draft.id);

      expect(result).toMatchObject({ ok: true, draft: { id: draft.id, status: "applied" } });
      const stored = await draftRow(a, draft.id);
      expect(stored).toMatchObject({ status: "applied", result_message: `Zapisano przepis ${name}.`, error: null });
      expect(stored.decided_at).not.toBeNull();
      expect(updatedAtMs(stored)).toBeGreaterThan(updatedAtMs(created));
      expect(execute).toHaveBeenCalledTimes(1);
      expect(await recipesNamed(a, name)).toHaveLength(1);
    });

    it("after a refused tamper, approval still executes the original payload exactly once", async () => {
      const name = uniqueName("Draft guard-original");
      const swapped = uniqueName("Draft guard-swapped");
      const { actions, execute } = makeRecipeAction();
      const draft = await proposeOneDraft(a, actions, { name, servings: 2 });

      const tamper = await ownerTriesUpdate(a, draft.id, { payload: { name: swapped, servings: 9 } });
      expectGuardRefused(tamper, "payload tamper");
      const result = await approveDraft(approvalDeps(a, actions), draft.id);

      expect(result).toMatchObject({ ok: true, draft: { status: "applied" } });
      expect(execute).toHaveBeenCalledTimes(1);
      expect(execute.mock.calls[0]?.[1]).toEqual({ name, servings: 2 });
      expect(await recipesNamed(a, name)).toEqual([expect.objectContaining({ name, servings: 2 })]);
      expect(await recipesNamed(a, swapped)).toEqual([]);
      expect((await draftRow(a, draft.id)).payload).toEqual({ name, servings: 2 });
    });
  });

  describe("validated payload", () => {
    it("loose-schema action: the extra key is not stored; payload, summary and execute see the same input", async () => {
      const name = uniqueName("Draft loose");
      const execute = vi.fn<ExecuteImpl>(() => Promise.resolve({ message: "ok" }));
      const summarize = vi.fn((input: TestRecipeInput) => `Zapisz przepis „${input.name}” na ${input.servings} porcji`);
      const loose: AssistantAction<TestRecipeInput> = {
        name: ACTION_NAME,
        description: "Test-only: a loose schema (zod strips unknown keys instead of rejecting them).",
        inputSchema: z.object({ name: z.string().min(1), servings: z.number().int() }),
        summarize,
        execute,
      };
      const actions = [loose] as AssistantAction[];
      const parsed = { name, servings: 2 };

      const draft = await proposeOneDraft(a, actions, { ...parsed, injected: "extra" });

      // The stored payload is the parsed data: no extra key, and it is what the summary was built from.
      const stored = await draftRow(a, draft.id);
      expect(stored.payload).toEqual(parsed);
      expect(JSON.stringify(stored.payload)).not.toContain("injected");
      expect(summarize).toHaveBeenCalledTimes(1);
      expect(summarize.mock.calls[0]?.[0]).toEqual(stored.payload);
      expect(stored.summary).toBe(`Zapisz przepis „${name}” na 2 porcji`);

      // On approval the action receives that same value (parsing it again changes nothing).
      expect(await approveDraft(approvalDeps(a, actions), draft.id)).toMatchObject({
        ok: true,
        draft: { status: "applied" },
      });
      expect(execute).toHaveBeenCalledTimes(1);
      expect(execute.mock.calls[0]?.[1]).toEqual(stored.payload);
      expect((await draftRow(a, draft.id)).payload).toEqual(parsed);
    });
  });

  describe("stale applying recovery", () => {
    /** A sweep clock far enough ahead that every `applying` draft counts as stale. */
    const aDayAhead = () => new Date(Date.now() + 24 * 60 * 60 * 1000);

    /** A draft the owner claimed through REST (a legal edge) and never finished: what a crash leaves behind. */
    async function stuckDraft(user: TestUser, name: string) {
      const { actions, execute } = makeRecipeAction();
      const draft = await proposeOneDraft(user, actions, { name, servings: 2 });
      await ownerUpdatesDraft(user, draft.id, { status: "applying" });
      return { draft, actions, execute };
    }

    it("a sweep past the threshold fails the draft with the message; nothing runs and a second approval is not_pending", async () => {
      const name = uniqueName("Draft stuck");
      const { draft, actions, execute } = await stuckDraft(a, name);
      const claimed = await draftRow(a, draft.id);
      expect(claimed.status).toBe("applying");
      const store = approvalDeps(a, actions).store;

      // `updated_at` was set at the claim, so a sweep whose clock is a day ahead sees it as stale.
      const swept = await expireStaleApplying(store, aDayAhead());

      expect(swept.find((item) => item.id === draft.id)).toMatchObject({
        status: "failed",
        error: STALE_APPLYING_ERROR,
        resultMessage: null,
        summary: claimed.summary,
      });
      const stored = await draftRow(a, draft.id);
      expect(stored).toMatchObject({ status: "failed", error: STALE_APPLYING_ERROR, result_message: null });
      expect(stored.decided_at).not.toBeNull();
      // Content untouched; the action never ran and no recipe exists.
      expect({ action: stored.action, payload: stored.payload, summary: stored.summary }).toEqual({
        action: claimed.action,
        payload: claimed.payload,
        summary: claimed.summary,
      });
      expect(execute).not.toHaveBeenCalled();
      expect(await recipesNamed(a, name)).toEqual([]);

      expect(await approveDraft(approvalDeps(a, actions), draft.id)).toEqual({ ok: false, reason: "not_pending" });
      expect(execute).not.toHaveBeenCalled();
      expect(await recipesNamed(a, name)).toEqual([]);
      // The sweep is a one-off: the draft is terminal now, so a repeat finds nothing to fail.
      expect((await expireStaleApplying(store, aDayAhead())).map((item) => item.id)).not.toContain(draft.id);
    });

    it("a fresh applying draft is not touched by a sweep with the real clock", async () => {
      const name = uniqueName("Draft fresh-applying");
      const { draft, actions, execute } = await stuckDraft(a, name);
      const before = await draftRow(a, draft.id);

      const swept = await expireStaleApplying(approvalDeps(a, actions).store);

      expect(swept.map((item) => item.id)).not.toContain(draft.id);
      expect(await draftRow(a, draft.id)).toEqual(before);
      expect(before.status).toBe("applying");
      expect(execute).not.toHaveBeenCalled();
    });

    it("a sweep leaves pending and rejected drafts alone, however far ahead its clock is", async () => {
      const { actions } = makeRecipeAction();
      const store = approvalDeps(a, actions).store;
      const pending = await proposeOneDraft(a, actions, { name: uniqueName("Draft sweep-pending"), servings: 2 });
      const rejected = await proposeOneDraft(a, actions, { name: uniqueName("Draft sweep-rejected"), servings: 2 });
      expect(await rejectDraft({ store }, rejected.id)).toMatchObject({ ok: true });
      const pendingBefore = await draftRow(a, pending.id);
      const rejectedBefore = await draftRow(a, rejected.id);

      const swept = await expireStaleApplying(store, aDayAhead());

      expect(swept.map((item) => item.id)).not.toContain(pending.id);
      expect(swept.map((item) => item.id)).not.toContain(rejected.id);
      expect(await draftRow(a, pending.id)).toEqual(pendingBefore);
      expect(await draftRow(a, rejected.id)).toEqual(rejectedBefore);
    });

    it("B's sweep leaves A's stuck draft alone", async () => {
      const name = uniqueName("Draft stuck-foreign");
      const { draft, actions, execute } = await stuckDraft(a, name);
      const before = await draftRow(a, draft.id);

      const swept = await expireStaleApplying(approvalDeps(b, actions).store, aDayAhead());

      // To B the draft does not exist: nothing of A's is failed, and A's row is exactly as it was.
      expect(swept.map((item) => item.id)).not.toContain(draft.id);
      expect(await draftRow(a, draft.id)).toEqual(before);
      expect(before.status).toBe("applying");
      expect(execute).not.toHaveBeenCalled();
      // Positive control: A's own sweep does recover it.
      const own = await expireStaleApplying(approvalDeps(a, actions).store, aDayAhead());
      expect(own.map((item) => item.id)).toContain(draft.id);
    });
  });

  describe("characterization (pins current behaviour, not a requirement; see follow-up in test-plan §6.6)", () => {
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
  });
});
