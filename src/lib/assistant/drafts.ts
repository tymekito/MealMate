import type { Tables } from "@/db/database.types";
import { findActionIn, type AssistantAction, type AssistantActionContext } from "@/lib/assistant/actions";
import type { AssistantDraftDTO, AssistantDraftStatus } from "@/types";

export type DraftRow = Tables<"assistant_drafts">;

export type DraftTransition =
  | { status: "applying" }
  | { status: "applied"; result_message: string; decided_at: string }
  | { status: "failed"; error: string; decided_at: string }
  | { status: "rejected"; decided_at: string };

/** Database operations on the current member's drafts. */
export interface DraftStore {
  /**
   * Atomically applies `update` only if the draft is currently in status `from`.
   * Returns the updated row, or null when no draft matched (missing, foreign or in another status).
   */
  transition(id: string, from: AssistantDraftStatus, update: DraftTransition): Promise<DraftRow | null>;
  exists(id: string): Promise<boolean>;
  /**
   * Applies `update` to every draft that is in `applying` and was last changed before `before` (an ISO
   * timestamp, compared with `updated_at`). Returns the updated rows.
   */
  expireStale(before: string, update: Extract<DraftTransition, { status: "failed" }>): Promise<DraftRow[]>;
}

/** An `applying` draft untouched for this long is treated as interrupted (a crash between claim and result). */
export const STALE_APPLYING_MS = 5 * 60 * 1000;

/** Shown on a draft the sweep failed: it is not known whether the action ran, so it is not retried. */
export const STALE_APPLYING_ERROR =
  "Zapis został przerwany, więc nie wiadomo, czy przepis trafił do biblioteki. Sprawdź swoje przepisy i poproś asystenta ponownie.";

export interface ApproveDraftDeps {
  store: DraftStore;
  actions: AssistantAction[];
  context: AssistantActionContext;
}

export interface RejectDraftDeps {
  store: DraftStore;
}

export type DraftDecisionResult =
  { ok: true; draft: AssistantDraftDTO } | { ok: false; reason: "not_found" | "not_pending" };

export function toDraftDTO(row: DraftRow): AssistantDraftDTO {
  return {
    id: row.id,
    action: row.action,
    summary: row.summary,
    status: row.status,
    resultMessage: row.result_message,
    error: row.error,
    createdAt: row.created_at,
  };
}

async function notTransitioned(store: DraftStore, id: string): Promise<DraftDecisionResult> {
  return { ok: false, reason: (await store.exists(id)) ? "not_pending" : "not_found" };
}

async function runAction(deps: ApproveDraftDeps, draft: DraftRow): Promise<DraftTransition> {
  const decidedAt = new Date().toISOString();
  const action = findActionIn(deps.actions, draft.action);
  if (!action) {
    return { status: "failed", error: `Nieznana akcja: ${draft.action}.`, decided_at: decidedAt };
  }
  // The payload is user-writable through RLS, so it is validated again before execution.
  const parsed = action.inputSchema.safeParse(draft.payload);
  if (!parsed.success) {
    return { status: "failed", error: "Dane szkicu są nieprawidłowe.", decided_at: decidedAt };
  }
  try {
    const result = await action.execute(deps.context, parsed.data);
    return { status: "applied", result_message: result.message, decided_at: new Date().toISOString() };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { status: "failed", error: message, decided_at: new Date().toISOString() };
  }
}

/**
 * Executes a pending draft exactly once: the conditional `pending → applying` transition lets only one
 * request through; a repeated approval gets `not_pending`.
 */
export async function approveDraft(deps: ApproveDraftDeps, id: string): Promise<DraftDecisionResult> {
  const claimed = await deps.store.transition(id, "pending", { status: "applying" });
  if (!claimed) {
    return notTransitioned(deps.store, id);
  }

  const outcome = await runAction(deps, claimed);
  const finished = await deps.store.transition(id, "applying", outcome);
  if (!finished) {
    throw new Error(`Draft ${id} left the applying status while its action was running`);
  }
  return { ok: true, draft: toDraftDTO(finished) };
}

/**
 * Fails the member's drafts stuck in `applying` since before `now - STALE_APPLYING_MS`, so they show as a
 * failed card instead of staying invisible. Never runs an action: `execute` is not idempotent, so a retry
 * could save a duplicate. Returns the drafts it just failed.
 */
export async function expireStaleApplying(store: DraftStore, now = new Date()): Promise<AssistantDraftDTO[]> {
  const cutoff = new Date(now.getTime() - STALE_APPLYING_MS).toISOString();
  const expired = await store.expireStale(cutoff, {
    status: "failed",
    error: STALE_APPLYING_ERROR,
    decided_at: now.toISOString(),
  });
  return expired.map(toDraftDTO);
}

export async function rejectDraft(deps: RejectDraftDeps, id: string): Promise<DraftDecisionResult> {
  const rejected = await deps.store.transition(id, "pending", {
    status: "rejected",
    decided_at: new Date().toISOString(),
  });
  if (!rejected) {
    return notTransitioned(deps.store, id);
  }
  return { ok: true, draft: toDraftDTO(rejected) };
}
