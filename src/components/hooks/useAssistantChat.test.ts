import { describe, expect, it } from "vitest";
import { settleDecision, type DraftItem } from "@/components/hooks/useAssistantChat";
import type { AssistantDraftDTO } from "@/types";

function draft(id: string, patch: Partial<AssistantDraftDTO> = {}): AssistantDraftDTO {
  return {
    id,
    action: "add_recipe",
    summary: `Szkic ${id}`,
    status: "pending",
    resultMessage: null,
    error: null,
    createdAt: "2026-12-18T10:00:00Z",
    ...patch,
  };
}

function item(id: string, patch: Partial<AssistantDraftDTO> = {}): DraftItem {
  return { draft: draft(id, patch), busy: true, note: null, locked: false };
}

describe("settleDecision", () => {
  it("removes an applied draft from the list and reports its result message", () => {
    const items = [item("a"), item("b")];

    const result = settleDecision(items, draft("a", { status: "applied", resultMessage: "Zapisano przepis „Omlet”." }));

    expect(result.items.map((i) => i.draft.id)).toEqual(["b"]);
    expect(result.notice).toBe("Zapisano przepis „Omlet”.");
  });

  it("falls back to a generic notice when an applied draft has no result message", () => {
    const result = settleDecision([item("a")], draft("a", { status: "applied" }));

    expect(result.items).toEqual([]);
    expect(result.notice).toBe("Zapisano zmiany.");
  });

  it("removes a rejected draft from the list", () => {
    const result = settleDecision([item("a"), item("b")], draft("a", { status: "rejected" }));

    expect(result.items.map((i) => i.draft.id)).toEqual(["b"]);
    expect(result.notice).toBe("Szkic odrzucony.");
  });

  it("keeps a failed draft on screen with its error, as the member has to see it", () => {
    const result = settleDecision([item("a")], draft("a", { status: "failed", error: "Błąd zapisu." }));

    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({ busy: false, draft: { status: "failed", error: "Błąd zapisu." } });
    expect(result.notice).toBeNull();
  });
});
