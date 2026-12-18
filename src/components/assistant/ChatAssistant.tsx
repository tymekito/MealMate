import React, { useEffect, useRef, useState } from "react";
import { Check, CircleAlert, MessageSquarePlus, SendHorizontal } from "lucide-react";
import { DraftCard } from "@/components/assistant/DraftCard";
import { Button } from "@/components/ui/button";
import { CHAT_ERROR_MESSAGES, useAssistantChat } from "@/components/hooks/useAssistantChat";
import { cn } from "@/lib/utils";

const MAX_MESSAGE_LENGTH = 2000;

function Bubble({ role, text, dimmed }: { role: "user" | "assistant"; text: string; dimmed?: boolean }) {
  return (
    <div className={cn("flex", role === "user" ? "justify-end" : "justify-start")}>
      <p
        className={cn(
          "max-w-[85%] rounded-2xl px-4 py-2 text-base break-words whitespace-pre-wrap",
          role === "user" ? "rounded-br-sm bg-purple-600 text-white" : "rounded-bl-sm bg-white/10 text-blue-50",
          dimmed && "opacity-60",
        )}
      >
        {text}
      </p>
    </div>
  );
}

export default function ChatAssistant() {
  const { messages, unanswered, error, sending, drafts, draftsError, notice, send, newConversation, approve, reject } =
    useAssistantChat();
  const [input, setInput] = useState("");
  const endRef = useRef<HTMLDivElement>(null);

  const itemCount = messages.length + drafts.length;
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [itemCount, unanswered, sending, error, notice]);

  async function submit() {
    const text = input;
    if (text.trim() === "" || sending) {
      return;
    }
    setInput("");
    const answered = await send(text);
    if (!answered) {
      // Give the member their unanswered message back, unless they already started typing a new one.
      setInput((current) => (current === "" ? text : current));
    }
  }

  function handleSubmit(e: React.SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    void submit();
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submit();
    }
  }

  const empty = messages.length === 0 && unanswered === null && drafts.length === 0 && notice === null;

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col text-white">
      <header className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-white/10 bg-[#0a0e1a]/90 px-4 py-3 backdrop-blur">
        <div className="flex items-center gap-3">
          <a href="/dashboard" className="text-sm text-purple-300 hover:text-purple-100 hover:underline">
            ← Dashboard
          </a>
          <h1 className="text-lg font-semibold">Asystent</h1>
        </div>
        <Button
          type="button"
          variant="outline"
          disabled={sending || (messages.length === 0 && unanswered === null && error === null)}
          onClick={newConversation}
          className="h-11 rounded-lg border-white/20 bg-white/10 text-white hover:bg-white/20 hover:text-white"
        >
          <MessageSquarePlus className="size-5" />
          Nowa rozmowa
        </Button>
      </header>

      <main className="flex flex-1 flex-col gap-3 px-4 py-4">
        {empty && (
          <p className="mt-8 text-center text-blue-100/60">
            Napisz, w czym pomóc. Zmiany w Twoich danych asystent tylko proponuje — zapisują się dopiero po Twoim
            zatwierdzeniu.
          </p>
        )}

        {messages.map((message, index) => (
          <Bubble key={index} role={message.role} text={message.text} />
        ))}
        {unanswered !== null && <Bubble role="user" text={unanswered} dimmed={!sending} />}

        {sending && (
          <p className="flex items-center gap-2 text-sm text-blue-100/70" role="status">
            <span className="size-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />
            Asystent pisze…
          </p>
        )}

        {error && (
          <p
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-900/30 px-3 py-2 text-sm text-red-300"
          >
            <CircleAlert className="mt-0.5 size-4 shrink-0" />
            {CHAT_ERROR_MESSAGES[error]}
          </p>
        )}

        {notice && (
          <p
            role="status"
            className="flex items-start gap-2 rounded-lg border border-emerald-400/30 bg-emerald-900/20 px-3 py-2 text-sm text-emerald-200"
          >
            <Check className="mt-0.5 size-4 shrink-0" />
            {notice}
          </p>
        )}

        {(drafts.length > 0 || draftsError) && (
          <section aria-label="Szkice" className="mt-2 flex flex-col gap-3">
            <h2 className="text-sm font-medium text-blue-100/70">Szkice zmian</h2>
            {draftsError && <p className="text-sm text-red-300">Nie udało się wczytać oczekujących szkiców.</p>}
            {drafts.map((item) => (
              <DraftCard
                key={item.draft.id}
                item={item}
                onApprove={(id) => {
                  void approve(id);
                }}
                onReject={(id) => {
                  void reject(id);
                }}
              />
            ))}
          </section>
        )}

        <div ref={endRef} />
      </main>

      <form
        onSubmit={handleSubmit}
        className="sticky bottom-0 flex items-end gap-2 border-t border-white/10 bg-[#0a0e1a]/95 px-4 py-3 backdrop-blur"
      >
        <label htmlFor="assistant-message" className="sr-only">
          Wiadomość do asystenta
        </label>
        <textarea
          id="assistant-message"
          value={input}
          onChange={(e) => {
            setInput(e.target.value);
          }}
          onKeyDown={handleKeyDown}
          rows={1}
          maxLength={MAX_MESSAGE_LENGTH}
          placeholder="Napisz wiadomość…"
          className="[field-sizing:content] max-h-40 min-h-12 flex-1 resize-none rounded-xl border border-white/20 bg-white/10 px-3 py-3 text-base text-white placeholder-white/40 focus:ring-2 focus:ring-purple-400 focus:outline-none"
        />
        <Button
          type="submit"
          aria-label="Wyślij"
          disabled={sending || input.trim() === ""}
          className="size-12 shrink-0 rounded-xl bg-purple-600 text-white hover:bg-purple-500"
        >
          <SendHorizontal className="size-5" />
        </Button>
      </form>
    </div>
  );
}
