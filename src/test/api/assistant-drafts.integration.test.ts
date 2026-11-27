import type { SupabaseClient } from "@supabase/supabase-js";
import type { APIRoute } from "astro";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { Database, Tables } from "@/db/database.types";
import { createAssistantRepository } from "@/lib/assistant/repository";
import { GET as listDrafts } from "@/pages/api/assistant/drafts";
import { POST as approve } from "@/pages/api/assistant/drafts/[id]/approve";
import { POST as reject } from "@/pages/api/assistant/drafts/[id]/reject";
import { routeContext } from "@/test/integration/route-context";
import { createUserPair, seedIngredientIds, uniqueName } from "@/test/integration/supabase";
import type { AssistantDraftDTO } from "@/types";

/*
 * The draft approve / reject / list routes end to end (Risk #5, route layer): the real handlers
 * (`POST /api/assistant/drafts/<id>/approve`, `.../reject`, `GET /api/assistant/drafts`) -> the real
 * `createAssistantRepository` -> the session client and RLS -> the real conditional-update claim SQL.
 * Two things are replaced, nothing else:
 *   - `@/lib/supabase`: the client holder (`holder.client`), as in every route test (the real module
 *     imports `astro:env/server`, which Vitest cannot resolve). `asUser` switches the client and the
 *     identity per call; "anonymous" keeps a valid session client but passes no `locals.user`, so
 *     only the handler's own check can answer 401.
 *   - `@/lib/assistant/registry`: the production registry is empty, so a successful route-level
 *     approval needs a registry that holds one test-only action, `create_test_recipe`. Its `execute`
 *     calls the real `saveRecipe` as the approving member, so "the action ran" is directly
 *     observable as a recipe with the payload's unique name, read back through the owner's client.
 *     The mock exports what the handlers import (`assistantActions`) and `findAction`. `execute`
 *     records the name it ran for in `holder.executed`, so tests can also count executions.
 * Drafts are created through the real repository as the owner (`createDraft`) with a payload and a
 * summary consistent with the test action; the payload carries a `note` that the summary does not
 * show, so "the response never contains the payload" is observable as the note's absence.
 *
 * Expected outcomes come from the handlers' contract (approve.ts / reject.ts / index.ts), never from
 * a run: no `locals.user` -> `401 {error:"unauthorized"}`; a non-UUID id -> `404 {error:"not_found"}`;
 * a draft that is not the caller's -> `404 {error:"not_found"}` (RLS hides it, so to B it does not
 * exist); a draft that exists but is no longer `pending` -> `409 {error:"not_pending"}`; success ->
 * `200` with the draft DTO (id, action, summary, status, resultMessage, error, createdAt; no
 * `payload`). The list route returns the caller's `pending` drafts only.
 *
 * Confirmed on the first live run (written from the contract above, then run once to observe; all
 * eight tests passed, nothing was tightened or loosened afterwards): the responses matched the
 * contract exactly (401/404/409 bodies, the 200 DTO with exactly the seven DTO keys and no
 * `payload`); B's approve/reject of A's draft and of a random UUID are the same `404`, and A's row
 * is byte-for-byte unchanged afterwards; a second approval or a reject-after-approve executes
 * nothing (`holder.executed` counts one run per approved draft, zero for rejected or foreign ones).
 *
 * Each `it` creates its own drafts and recipe names (`uniqueName`), so tests do not depend on each
 * other or on run order; list assertions are on membership, not on the whole list, because the
 * users' other tests leave their own pending drafts behind. One file = two sign-ups (A and B).
 */

const holder = vi.hoisted(() => ({
  client: null as SupabaseClient<Database> | null,
  /** Seed ingredient id for the test action's recipe; filled in `beforeAll`. */
  eggId: "",
  /** One entry per execution of the test action: the recipe name it ran for. */
  executed: [] as string[],
}));
vi.mock("@/lib/supabase", () => ({ createClient: () => holder.client }));
vi.mock("@/lib/assistant/registry", async () => {
  const { z } = await import("zod");
  const { findActionIn } = await import("@/lib/assistant/actions");
  const { saveRecipe } = await import("@/lib/services/recipes-repository");

  const assistantActions = [
    {
      name: "create_test_recipe",
      description: "Test-only: saves a recipe.",
      inputSchema: z.strictObject({
        name: z.string().min(1).max(120),
        servings: z.number().int().min(1).max(50),
        note: z.string(),
      }),
      summarize: (input: { name: string; servings: number }) =>
        `Zapisz przepis „${input.name}” na ${input.servings} porcji`,
      execute: async (
        ctx: { supabase: SupabaseClient<Database> },
        input: { name: string; servings: number },
      ): Promise<{ message: string }> => {
        holder.executed.push(input.name);
        await saveRecipe(ctx.supabase, null, {
          name: input.name,
          servings: input.servings,
          steps: "",
          ingredients: [{ ingredientId: holder.eggId, quantity: 1, unit: "piece" }],
        });
        return { message: `Zapisano przepis ${input.name}.` };
      },
    },
  ];
  return { assistantActions, findAction: (name: string) => findActionIn(assistantActions, name) };
});

interface TestUser {
  supabase: SupabaseClient<Database>;
  userId: string;
}

type DraftRow = Tables<"assistant_drafts">;

const ACTION_NAME = "create_test_recipe";
const DTO_KEYS = ["action", "createdAt", "error", "id", "resultMessage", "status", "summary"];

describe("assistant draft routes", () => {
  let a: TestUser;
  let b: TestUser;

  beforeAll(async () => {
    ({ a, b } = await createUserPair());
    holder.client = a.supabase;
    holder.eggId = (await seedIngredientIds(a.supabase, ["jajko"])).jajko;
  });

  /** Runs `call` as `user` (client and identity); `null` = anonymous. Restores the default client after. */
  async function asUser<T>(user: TestUser | null, call: (userId: string | undefined) => T | Promise<T>): Promise<T> {
    holder.client = (user ?? a).supabase;
    try {
      return await call(user?.userId);
    } finally {
      holder.client = a.supabase;
    }
  }

  function decide(handler: APIRoute, user: TestUser | null, id: string): Promise<Response> {
    return asUser(user, async (userId) => {
      const request = new Request(`http://localhost/api/assistant/drafts/${id}`, { method: "POST" });
      return await handler(routeContext({ request, userId, params: { id } }));
    });
  }

  function approveAs(user: TestUser | null, id: string): Promise<Response> {
    return decide(approve, user, id);
  }

  function rejectAs(user: TestUser | null, id: string): Promise<Response> {
    return decide(reject, user, id);
  }

  function listAs(user: TestUser | null): Promise<Response> {
    return asUser(user, async (userId) => {
      const request = new Request("http://localhost/api/assistant/drafts");
      return await listDrafts(routeContext({ request, userId }));
    });
  }

  async function bodyOf(response: Response): Promise<unknown> {
    return (await response.json()) as unknown;
  }

  /** A pending draft for `user` with a payload and summary consistent with the test action. */
  async function newDraft(user: TestUser, name: string, note = uniqueName("secret note")) {
    const draft = await createAssistantRepository(user.supabase).createDraft({
      action: ACTION_NAME,
      payload: { name, servings: 2, note },
      summary: `Zapisz przepis „${name}” na 2 porcji`,
    });
    return { draft, note };
  }

  async function draftRow(user: TestUser, id: string): Promise<DraftRow> {
    const { data, error } = await user.supabase.from("assistant_drafts").select().eq("id", id).single();
    if (error) {
      throw new Error(`Draft ${id} not readable: ${error.message}`);
    }
    return data;
  }

  async function recipesNamed(user: TestUser, name: string) {
    const { data, error } = await user.supabase.from("recipes").select("id, name, servings").eq("name", name);
    if (error) {
      throw new Error(`Recipe lookup failed: ${error.message}`);
    }
    return data;
  }

  function executionsFor(name: string): number {
    return holder.executed.filter((executed) => executed === name).length;
  }

  it("without a user, approve, reject and list answer 401 even with a valid session, and change nothing", async () => {
    const name = uniqueName("Route anonymous");
    const { draft } = await newDraft(a, name);
    const before = await draftRow(a, draft.id);

    for (const [label, response] of [
      ["approve", await approveAs(null, draft.id)],
      ["reject", await rejectAs(null, draft.id)],
      ["list", await listAs(null)],
    ] as const) {
      expect(response.status, label).toBe(401);
      expect(await bodyOf(response), label).toEqual({ error: "unauthorized" });
    }

    expect(await draftRow(a, draft.id)).toEqual(before);
    expect(before.status).toBe("pending");
    expect(await recipesNamed(a, name)).toEqual([]);
    expect(executionsFor(name)).toBe(0);
  });

  it("a non-UUID id answers 404 not_found on approve and reject and runs nothing", async () => {
    const executedBefore = holder.executed.length;

    for (const id of ["not-a-uuid", "123", "00000000-0000-0000-0000-00000000000"]) {
      const approved = await approveAs(a, id);
      expect(approved.status, `approve ${id}`).toBe(404);
      expect(await bodyOf(approved), `approve ${id}`).toEqual({ error: "not_found" });

      const rejected = await rejectAs(a, id);
      expect(rejected.status, `reject ${id}`).toBe(404);
      expect(await bodyOf(rejected), `reject ${id}`).toEqual({ error: "not_found" });
    }

    expect(holder.executed).toHaveLength(executedBefore);
  });

  it("B approving or rejecting A's draft gets 404 not_found, like a random id, and A's draft stays pending", async () => {
    const name = uniqueName("Route foreign");
    const { draft } = await newDraft(a, name);
    const before = await draftRow(a, draft.id);
    expect(before.status).toBe("pending");

    const approved = await approveAs(b, draft.id);
    const rejected = await rejectAs(b, draft.id);

    expect(approved.status).toBe(404);
    expect(await bodyOf(approved)).toEqual({ error: "not_found" });
    expect(rejected.status).toBe(404);
    expect(await bodyOf(rejected)).toEqual({ error: "not_found" });
    expect(await draftRow(a, draft.id)).toEqual(before);
    expect(await recipesNamed(a, name)).toEqual([]);
    expect(await recipesNamed(b, name)).toEqual([]);
    expect(executionsFor(name)).toBe(0);

    // No existence oracle: a foreign id and a random UUID are answered identically.
    const missing = await approveAs(b, crypto.randomUUID());
    expect(missing.status).toBe(approved.status);
    expect(await bodyOf(missing)).toEqual({ error: "not_found" });

    // The draft is still A's to decide: the owner can approve it afterwards.
    const owner = await approveAs(a, draft.id);
    expect(owner.status).toBe(200);
    expect(await recipesNamed(a, name)).toHaveLength(1);
    expect(await recipesNamed(b, name)).toEqual([]);
  });

  it("the first approval answers 200 with the applied draft, saves the recipe once, and never returns the payload", async () => {
    const name = uniqueName("Route approve");
    const { draft, note } = await newDraft(a, name);
    expect(await recipesNamed(a, name)).toEqual([]);

    const response = await approveAs(a, draft.id);

    expect(response.status).toBe(200);
    const body = await bodyOf(response);
    expect(body).toEqual({
      id: draft.id,
      action: ACTION_NAME,
      summary: `Zapisz przepis „${name}” na 2 porcji`,
      status: "applied",
      resultMessage: `Zapisano przepis ${name}.`,
      error: null,
      createdAt: expect.any(String) as unknown,
    });
    expect(Object.keys(body as object).sort()).toEqual(DTO_KEYS);
    expect(JSON.stringify(body)).not.toContain(note);

    // The recipe exists (read back through A's own client) and the draft row is applied.
    const recipes = await recipesNamed(a, name);
    expect(recipes).toHaveLength(1);
    expect(recipes[0]).toMatchObject({ name, servings: 2 });
    expect(await recipesNamed(b, name)).toEqual([]);
    const stored = await draftRow(a, draft.id);
    expect(stored.status).toBe("applied");
    expect(stored.result_message).toBe(`Zapisano przepis ${name}.`);
    expect(stored.decided_at).not.toBeNull();
    expect(executionsFor(name)).toBe(1);
  });

  it("a second approval answers 409 not_pending and leaves exactly one recipe", async () => {
    const name = uniqueName("Route twice");
    const { draft } = await newDraft(a, name);

    const first = await approveAs(a, draft.id);
    const second = await approveAs(a, draft.id);

    expect(first.status).toBe(200);
    expect(second.status).toBe(409);
    expect(await bodyOf(second)).toEqual({ error: "not_pending" });
    expect(await recipesNamed(a, name)).toHaveLength(1);
    expect(executionsFor(name)).toBe(1);
    expect((await draftRow(a, draft.id)).status).toBe("applied");
  });

  it("reject answers 200 with the rejected draft and no payload; then approve answers 409 and writes nothing", async () => {
    const name = uniqueName("Route reject-first");
    const { draft, note } = await newDraft(a, name);

    const rejected = await rejectAs(a, draft.id);

    expect(rejected.status).toBe(200);
    const body = await bodyOf(rejected);
    expect(body).toEqual({
      id: draft.id,
      action: ACTION_NAME,
      summary: `Zapisz przepis „${name}” na 2 porcji`,
      status: "rejected",
      resultMessage: null,
      error: null,
      createdAt: expect.any(String) as unknown,
    });
    expect(Object.keys(body as object).sort()).toEqual(DTO_KEYS);
    expect(JSON.stringify(body)).not.toContain(note);
    const stored = await draftRow(a, draft.id);
    expect(stored.status).toBe("rejected");
    expect(stored.decided_at).not.toBeNull();

    const approved = await approveAs(a, draft.id);

    expect(approved.status).toBe(409);
    expect(await bodyOf(approved)).toEqual({ error: "not_pending" });
    expect((await draftRow(a, draft.id)).status).toBe("rejected");
    expect(await recipesNamed(a, name)).toEqual([]);
    expect(executionsFor(name)).toBe(0);
  });

  it("approve, then reject answers 409 not_pending and leaves the applied draft and its recipe alone", async () => {
    const name = uniqueName("Route approve-first");
    const { draft } = await newDraft(a, name);
    const approved = await approveAs(a, draft.id);
    expect(approved.status).toBe(200);
    const before = await draftRow(a, draft.id);

    const rejected = await rejectAs(a, draft.id);

    expect(rejected.status).toBe(409);
    expect(await bodyOf(rejected)).toEqual({ error: "not_pending" });
    expect(await draftRow(a, draft.id)).toEqual(before);
    expect(before.status).toBe("applied");
    expect(await recipesNamed(a, name)).toHaveLength(1);
    expect(executionsFor(name)).toBe(1);
  });

  it("GET /api/assistant/drafts lists the caller's pending drafts only, without payloads", async () => {
    const { draft: aPending, note: aNote } = await newDraft(a, uniqueName("Route list A pending"));
    const { draft: aApplied } = await newDraft(a, uniqueName("Route list A applied"));
    const { draft: aRejected } = await newDraft(a, uniqueName("Route list A rejected"));
    const { draft: bPending, note: bNote } = await newDraft(b, uniqueName("Route list B pending"));
    expect((await approveAs(a, aApplied.id)).status).toBe(200);
    expect((await rejectAs(a, aRejected.id)).status).toBe(200);

    const aResponse = await listAs(a);
    const bResponse = await listAs(b);

    expect(aResponse.status).toBe(200);
    expect(bResponse.status).toBe(200);
    const aList = (await bodyOf(aResponse)) as AssistantDraftDTO[];
    const bList = (await bodyOf(bResponse)) as AssistantDraftDTO[];
    const aIds = aList.map((item) => item.id);
    const bIds = bList.map((item) => item.id);

    // A sees its pending draft, not its decided ones and not B's; B the mirror image.
    expect(aIds).toContain(aPending.id);
    expect(aIds).not.toContain(aApplied.id);
    expect(aIds).not.toContain(aRejected.id);
    expect(aIds).not.toContain(bPending.id);
    expect(bIds).toContain(bPending.id);
    expect(bIds).not.toContain(aPending.id);
    expect(bIds).not.toContain(aApplied.id);
    expect(bIds).not.toContain(aRejected.id);
    expect(aList.every((item) => item.status === "pending")).toBe(true);
    expect(bList.every((item) => item.status === "pending")).toBe(true);
    // Nobody's list overlaps, and the DTO never carries the payload.
    expect(aIds.filter((id) => bIds.includes(id))).toEqual([]);
    for (const item of [...aList, ...bList]) {
      expect(Object.keys(item).sort()).toEqual(DTO_KEYS);
    }
    expect(JSON.stringify(aList)).not.toContain(aNote);
    expect(JSON.stringify(bList)).not.toContain(bNote);
  });
});
