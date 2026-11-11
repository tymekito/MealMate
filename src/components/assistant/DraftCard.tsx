import { Check, CircleAlert, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { DraftItem } from "@/components/hooks/useAssistantChat";
import { cn } from "@/lib/utils";
import type { AssistantDraftStatus } from "@/types";

const STATUS_LABELS: Record<AssistantDraftStatus, string> = {
  pending: "Czeka na Twoją decyzję",
  applying: "Zapisywanie…",
  applied: "Zapisano",
  failed: "Nie udało się zapisać",
  rejected: "Odrzucono",
};

const STATUS_STYLES: Record<AssistantDraftStatus, string> = {
  pending: "border-purple-400/40 bg-purple-900/20",
  applying: "border-blue-400/40 bg-blue-900/20",
  applied: "border-emerald-400/40 bg-emerald-900/20",
  failed: "border-red-500/40 bg-red-900/20",
  rejected: "border-white/10 bg-white/5 opacity-80",
};

interface DraftCardProps {
  item: DraftItem;
  onApprove: (id: string) => void;
  onReject: (id: string) => void;
}

export function DraftCard({ item, onApprove, onReject }: DraftCardProps) {
  const { draft, busy, note, locked } = item;
  const status: AssistantDraftStatus = busy ? "applying" : draft.status;
  const decidable = !locked && (draft.status === "pending" || draft.status === "applying");
  const disabled = busy || draft.status !== "pending";

  return (
    <article className={cn("rounded-xl border p-4 text-white", STATUS_STYLES[status])}>
      <p className="text-xs font-medium tracking-wide text-blue-100/60 uppercase">Szkic · {STATUS_LABELS[status]}</p>
      <p className="mt-1 text-base break-words whitespace-pre-wrap">{draft.summary}</p>

      {draft.status === "applied" && draft.resultMessage && (
        <p className="mt-2 flex items-start gap-2 text-sm text-emerald-200">
          <Check className="mt-0.5 size-4 shrink-0" />
          {draft.resultMessage}
        </p>
      )}
      {draft.status === "failed" && draft.error && (
        <p className="mt-2 flex items-start gap-2 text-sm text-red-300">
          <CircleAlert className="mt-0.5 size-4 shrink-0" />
          {draft.error}
        </p>
      )}
      {note && (
        <p className="mt-2 flex items-start gap-2 text-sm text-amber-200">
          <CircleAlert className="mt-0.5 size-4 shrink-0" />
          {note}
        </p>
      )}

      {decidable && (
        <div className="mt-3 flex gap-3">
          <Button
            type="button"
            disabled={disabled}
            onClick={() => {
              onApprove(draft.id);
            }}
            className="h-12 flex-1 rounded-lg bg-purple-600 text-base text-white hover:bg-purple-500"
          >
            <Check className="size-5" />
            Zatwierdź
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={disabled}
            onClick={() => {
              onReject(draft.id);
            }}
            className="h-12 flex-1 rounded-lg border-white/20 bg-white/10 text-base text-white hover:bg-white/20 hover:text-white"
          >
            <X className="size-5" />
            Odrzuć
          </Button>
        </div>
      )}
    </article>
  );
}
