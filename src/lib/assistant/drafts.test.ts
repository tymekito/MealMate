import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { AssistantAction, AssistantActionContext } from "@/lib/assistant/actions";
import {
  approveDraft,
  expireStaleApplying,
  rejectDraft,
  STALE_APPLYING_ERROR,
  STALE_APPLYING_MS,
  type DraftRow,
  type DraftStore,
} from "@/lib/assistant/drafts";

interface AddItemInput {
  name: string;
  quantity: number;
}

function draftRow(overrides: Partial<DraftRow> = {}): DraftRow {
  return {
    id: "draft-1",
    user_id: "user-1",
    action: "add_shopping_item",
    payload: { name: "mleko", quantity: 2 },
    summary: "Dodaj mleko × 2",
    status: "pending",
    result_message: null,
    error: null,
    created_at: "2026-11-11T12:00:00Z",
    updated_at: "2026-11-11T12:00:00Z",
    decided_at: null,
    ...overrides,
  };
}

/** In-memory store with the same conditional-update semantics as the SQL `update … where status = $from`. */
function memoryStore(rows: DraftRow[]): DraftStore {
  const byId = new Map(rows.map((row) => [row.id, { ...row }]));
  return {
    transition(id, from, update) {
      const row = byId.get(id);
      if (row?.status !== from) {
        return Promise.resolve(null);
      }
      const updated = { ...row, ...update };
      byId.set(id, updated);
      return Promise.resolve({ ...updated });
    },
    exists(id) {
      return Promise.resolve(byId.has(id));
    },
    // Same semantics as `update … where status = 'applying' and updated_at < $before`.
    expireStale(before, update) {
      const expired: DraftRow[] = [];
      for (const [id, row] of byId) {
        if (row.status === "applying" && Date.parse(row.updated_at) < Date.parse(before)) {
          const updated = { ...row, ...update };
          byId.set(id, updated);
          expired.push({ ...updated });
        }
      }
      return Promise.resolve(expired);
    },
  };
}

function setup(rows: DraftRow[], execute?: (input: AddItemInput) => Promise<{ message: string }>) {
  const executeMock = vi.fn((_ctx: AssistantActionContext, input: AddItemInput) =>
    execute ? execute(input) : Promise.resolve({ message: `Dodano ${input.name}.` }),
  );
  const addItem: AssistantAction<AddItemInput> = {
    name: "add_shopping_item",
    description: "Dodaje produkt do listy zakupów.",
    inputSchema: z.strictObject({ name: z.string().min(1), quantity: z.number().positive() }),
    summarize: (input) => `Dodaj ${input.name} × ${input.quantity}`,
    execute: executeMock,
  };
  const store = memoryStore(rows);
  // Actions in these tests never touch the database.
  const context = { supabase: {}, userId: "user-1" } as unknown as AssistantActionContext;
  return { deps: { store, actions: [addItem] as AssistantAction[], context }, store, execute: executeMock };
}

describe("approveDraft", () => {
  it("executes a pending draft once and marks it applied with the action's message", async () => {
    const { deps, execute } = setup([draftRow()]);

    const result = await approveDraft(deps, "draft-1");

    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute).toHaveBeenCalledWith(deps.context, { name: "mleko", quantity: 2 });
    expect(result).toMatchObject({
      ok: true,
      draft: { id: "draft-1", status: "applied", resultMessage: "Dodano mleko.", error: null },
    });
  });

  it("returns not_pending on a second approval without executing again", async () => {
    const { deps, execute } = setup([draftRow()]);

    await approveDraft(deps, "draft-1");
    const second = await approveDraft(deps, "draft-1");

    expect(second).toEqual({ ok: false, reason: "not_pending" });
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("marks the draft failed with the error message when execute throws", async () => {
    const { deps } = setup([draftRow()], () => Promise.reject(new Error("Brak listy zakupów")));

    const result = await approveDraft(deps, "draft-1");

    expect(result).toMatchObject({
      ok: true,
      draft: { status: "failed", error: "Brak listy zakupów", resultMessage: null },
    });
  });

  it("marks the draft failed without executing when the payload does not match the schema", async () => {
    const { deps, execute } = setup([draftRow({ payload: { name: "mleko", quantity: "dużo" } })]);

    const result = await approveDraft(deps, "draft-1");

    expect(execute).not.toHaveBeenCalled();
    expect(result).toMatchObject({ ok: true, draft: { status: "failed" } });
  });

  it("marks the draft failed without executing when the action is unknown", async () => {
    const { deps, execute } = setup([draftRow({ action: "delete_everything" })]);

    const result = await approveDraft(deps, "draft-1");

    expect(execute).not.toHaveBeenCalled();
    expect(result).toMatchObject({ ok: true, draft: { status: "failed" } });
  });

  it("returns not_found for a missing draft", async () => {
    const { deps, execute } = setup([]);

    expect(await approveDraft(deps, "missing")).toEqual({ ok: false, reason: "not_found" });
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("expireStaleApplying", () => {
  const now = new Date("2026-11-27T12:00:00Z");
  /** `updated_at` this many milliseconds before `now`. */
  const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();

  it("fails only applying drafts older than the threshold, with the message and the decision time", async () => {
    const { store, execute } = setup([
      draftRow({ id: "stale", status: "applying", updated_at: ago(STALE_APPLYING_MS + 1000) }),
      draftRow({ id: "fresh", status: "applying", updated_at: ago(STALE_APPLYING_MS - 1000) }),
    ]);

    const expired = await expireStaleApplying(store, now);

    expect(expired).toEqual([
      expect.objectContaining({ id: "stale", status: "failed", error: STALE_APPLYING_ERROR, resultMessage: null }),
    ]);
    expect(execute).not.toHaveBeenCalled();
    // Stored as failed with the decision time; the fresh one is still applying (a second sweep finds only it).
    expect(await expireStaleApplying(store, now)).toEqual([]);
    expect(await expireStaleApplying(store, new Date(now.getTime() + STALE_APPLYING_MS))).toEqual([
      expect.objectContaining({ id: "fresh", status: "failed" }),
    ]);
  });

  it("stamps decided_at with the sweep time", async () => {
    const { store } = setup([draftRow({ status: "applying", updated_at: ago(STALE_APPLYING_MS + 1000) })]);
    const seen: string[] = [];
    const spying: DraftStore = {
      ...store,
      async expireStale(before, update) {
        seen.push(before, update.decided_at);
        return await store.expireStale(before, update);
      },
    };

    await expireStaleApplying(spying, now);

    expect(seen).toEqual([ago(STALE_APPLYING_MS), now.toISOString()]);
  });

  it("leaves pending and finished drafts untouched, however old", async () => {
    const old = ago(STALE_APPLYING_MS * 10);
    const rows = [
      draftRow({ id: "pending", status: "pending", updated_at: old }),
      draftRow({ id: "applied", status: "applied", result_message: "Dodano.", decided_at: old, updated_at: old }),
      draftRow({ id: "failed", status: "failed", error: "Błąd.", decided_at: old, updated_at: old }),
      draftRow({ id: "rejected", status: "rejected", decided_at: old, updated_at: old }),
    ];
    const { deps, execute } = setup(rows);

    expect(await expireStaleApplying(deps.store, now)).toEqual([]);

    expect(execute).not.toHaveBeenCalled();
    // The pending draft can still be approved: the sweep did not touch it.
    expect(await approveDraft(deps, "pending")).toMatchObject({ ok: true, draft: { status: "applied" } });
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("never runs an action and makes the swept draft unapprovable", async () => {
    const { deps, execute } = setup([draftRow({ status: "applying", updated_at: ago(STALE_APPLYING_MS + 1000) })]);

    await expireStaleApplying(deps.store, now);

    expect(execute).not.toHaveBeenCalled();
    expect(await approveDraft(deps, "draft-1")).toEqual({ ok: false, reason: "not_pending" });
    expect(execute).not.toHaveBeenCalled();
  });

  it("defaults to the current time", async () => {
    const { store } = setup([draftRow({ status: "applying", updated_at: new Date().toISOString() })]);

    expect(await expireStaleApplying(store)).toEqual([]);
  });
});

describe("rejectDraft", () => {
  it("rejects a pending draft", async () => {
    const { store } = setup([draftRow()]);

    const result = await rejectDraft({ store }, "draft-1");

    expect(result).toMatchObject({ ok: true, draft: { id: "draft-1", status: "rejected" } });
  });

  it("returns not_pending for an already approved draft", async () => {
    const { deps, store } = setup([draftRow()]);
    await approveDraft(deps, "draft-1");

    expect(await rejectDraft({ store }, "draft-1")).toEqual({ ok: false, reason: "not_pending" });
  });

  it("returns not_found for a missing draft", async () => {
    const { store } = setup([]);

    expect(await rejectDraft({ store }, "missing")).toEqual({ ok: false, reason: "not_found" });
  });
});
