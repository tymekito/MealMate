import type Anthropic from "@anthropic-ai/sdk";
import { useEffect, useRef, useState } from "react";
import type { AssistantTurnResult } from "@/lib/assistant/chat";
import type { AssistantDraftDTO } from "@/types";

export type ChatErrorCode =
  | "budget_exhausted"
  | "not_configured"
  | "model_error"
  | "refused"
  | "network"
  | "invalid_request"
  | "unauthorized"
  | "unknown";

export const CHAT_ERROR_MESSAGES: Record<ChatErrorCode, string> = {
  budget_exhausted: "Miesięczny limit asystenta został wykorzystany — wróć w przyszłym miesiącu.",
  not_configured: "Asystent nie jest jeszcze skonfigurowany. Spróbuj ponownie później.",
  model_error: "Asystent jest chwilowo niedostępny. Spróbuj ponownie za chwilę.",
  refused: "Asystent nie może odpowiedzieć na tę wiadomość. Spróbuj ująć ją inaczej.",
  network: "Brak połączenia z serwerem. Sprawdź internet i spróbuj ponownie.",
  invalid_request: "Rozmowa jest zbyt długa albo wiadomość jest nieprawidłowa. Zacznij nową rozmowę.",
  unauthorized: "Sesja wygasła. Zaloguj się ponownie.",
  unknown: "Coś poszło nie tak. Spróbuj ponownie.",
};

export interface ChatMessageView {
  role: "user" | "assistant";
  text: string;
}

export interface DraftItem {
  draft: AssistantDraftDTO;
  /** A decision request for this draft is in flight. */
  busy: boolean;
  /** Outcome of the last decision attempt that the draft's status does not show. */
  note: string | null;
  /** The server no longer accepts a decision for this draft (decided elsewhere or gone). */
  locked: boolean;
}

/** Member and assistant text only; thinking, tool calls and tool results stay hidden. */
export function toVisibleMessages(history: Anthropic.MessageParam[]): ChatMessageView[] {
  const views: ChatMessageView[] = [];
  for (const message of history) {
    if (message.role !== "user" && message.role !== "assistant") {
      continue;
    }
    const text =
      typeof message.content === "string"
        ? message.content
        : message.content
            .flatMap((block) => (block.type === "text" ? [block.text] : []))
            .join("\n\n")
            .trim();
    if (text.trim() !== "") {
      views.push({ role: message.role, text });
    }
  }
  return views;
}

/** Replaces drafts already on screen and appends new ones, keeping the oldest first. */
function mergeDrafts(items: DraftItem[], incoming: AssistantDraftDTO[]): DraftItem[] {
  const next = [...items];
  for (const draft of incoming) {
    const index = next.findIndex((item) => item.draft.id === draft.id);
    if (index === -1) {
      next.push({ draft, busy: false, note: null, locked: false });
    } else {
      next[index] = { ...next[index], draft };
    }
  }
  return next;
}

/**
 * Applies the server's answer to a decision request. A draft that was applied or rejected is done, so its
 * card leaves the list and only a short notice remains; a failed draft stays, as the member has to read why.
 */
export function settleDecision(
  items: DraftItem[],
  decided: AssistantDraftDTO,
): { items: DraftItem[]; notice: string | null } {
  if (decided.status === "applied" || decided.status === "rejected") {
    return { items: items.filter((item) => item.draft.id !== decided.id), notice: decisionNotice(decided) };
  }
  return {
    items: items.map((item) => (item.draft.id === decided.id ? { ...item, draft: decided, busy: false } : item)),
    notice: null,
  };
}

/** What replaces the card of a finished draft; null while the card stays (failed, or still undecided). */
export function decisionNotice(decided: AssistantDraftDTO): string | null {
  if (decided.status === "applied") {
    return decided.resultMessage ?? "Zapisano zmiany.";
  }
  return decided.status === "rejected" ? "Szkic odrzucony." : null;
}

const KNOWN_ERRORS = new Set<string>(Object.keys(CHAT_ERROR_MESSAGES));

async function readErrorCode(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
  return typeof body?.error === "string" ? body.error : "unknown";
}

function toChatError(code: string): ChatErrorCode {
  return KNOWN_ERRORS.has(code) ? (code as ChatErrorCode) : "unknown";
}

export function useAssistantChat() {
  const [history, setHistory] = useState<Anthropic.MessageParam[]>([]);
  /** The member's last message while it is being sent, or when it got no answer (it is not in `history`). */
  const [unanswered, setUnanswered] = useState<string | null>(null);
  const [error, setError] = useState<ChatErrorCode | null>(null);
  const [sending, setSending] = useState(false);
  const [drafts, setDrafts] = useState<DraftItem[]>([]);
  const [draftsError, setDraftsError] = useState(false);
  /** Outcome of the last approved or rejected draft, shown in place of its card until the next message. */
  const [notice, setNotice] = useState<string | null>(null);
  const deciding = useRef(new Set<string>());

  useEffect(() => {
    let cancelled = false;
    async function loadDrafts() {
      try {
        const response = await fetch("/api/assistant/drafts");
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }
        const pending = (await response.json()) as AssistantDraftDTO[];
        if (!cancelled) {
          // The endpoint returns the newest first; the conversation reads oldest first.
          setDrafts((items) => mergeDrafts(items, [...pending].reverse()));
        }
      } catch {
        if (!cancelled) {
          setDraftsError(true);
        }
      }
    }
    void loadDrafts();
    return () => {
      cancelled = true;
    };
  }, []);

  /** Sends one member message. Resolves to false when it got no answer, so the caller can restore the input. */
  async function send(text: string): Promise<boolean> {
    const content = text.trim();
    if (sending || content === "") {
      return false;
    }
    const userMessage: Anthropic.MessageParam = { role: "user", content };
    setSending(true);
    setUnanswered(content);
    setError(null);
    setNotice(null);

    try {
      const response = await fetch("/api/assistant/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: [...history, userMessage] }),
      });
      if (!response.ok) {
        setError(toChatError(await readErrorCode(response)));
        return false;
      }

      const result = (await response.json()) as AssistantTurnResult;
      setDrafts((items) => mergeDrafts(items, result.drafts));
      if (result.refused) {
        setError("refused");
      }
      // Without appended messages the member's message stays out of the history, so the next send does not
      // carry an unanswered message (two member messages in a row).
      if (result.appendedMessages.length === 0) {
        return false;
      }
      setHistory((current) => [...current, userMessage, ...result.appendedMessages]);
      setUnanswered(null);
      return true;
    } catch {
      setError("network");
      return false;
    } finally {
      setSending(false);
    }
  }

  /** Clears the conversation; drafts stay, since they live on the server. */
  function newConversation() {
    if (sending) {
      return;
    }
    setHistory([]);
    setUnanswered(null);
    setError(null);
    setNotice(null);
  }

  function updateDraft(id: string, patch: Partial<DraftItem>) {
    setDrafts((items) => items.map((item) => (item.draft.id === id ? { ...item, ...patch } : item)));
  }

  async function decide(id: string, decision: "approve" | "reject") {
    const item = drafts.find((candidate) => candidate.draft.id === id);
    if (!item || item.locked || item.draft.status !== "pending" || deciding.current.has(id)) {
      return;
    }
    deciding.current.add(id);
    updateDraft(id, { busy: true, note: null });

    try {
      const response = await fetch(`/api/assistant/drafts/${encodeURIComponent(id)}/${decision}`, { method: "POST" });
      if (response.ok) {
        const decided = (await response.json()) as AssistantDraftDTO;
        setDrafts((items) => settleDecision(items, decided).items);
        setNotice(decisionNotice(decided));
        return;
      }
      const code = await readErrorCode(response);
      if (code === "not_pending") {
        updateDraft(id, { busy: false, locked: true, note: "Ten szkic został już rozpatrzony." });
      } else if (code === "not_found") {
        updateDraft(id, { busy: false, locked: true, note: "Nie znaleziono tego szkicu." });
      } else {
        updateDraft(id, { busy: false, note: CHAT_ERROR_MESSAGES[toChatError(code)] });
      }
    } catch {
      updateDraft(id, { busy: false, note: CHAT_ERROR_MESSAGES.network });
    } finally {
      deciding.current.delete(id);
    }
  }

  return {
    messages: toVisibleMessages(history),
    unanswered,
    error,
    sending,
    drafts,
    draftsError,
    notice,
    send,
    newConversation,
    approve: (id: string) => decide(id, "approve"),
    reject: (id: string) => decide(id, "reject"),
  };
}
