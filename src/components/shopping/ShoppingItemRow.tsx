import { CircleAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { ShoppingItemView } from "@/types";

interface Props {
  item: ShoppingItemView;
  checked: boolean;
  status: "idle" | "saving" | "error";
  disabled: boolean;
  onToggle?: () => void;
}

/**
 * One shopping list row: the whole row (at least `h-11`) is a label around a native checkbox, so
 * one tap anywhere ticks the item off. A ticked row is muted and struck through but keeps its place
 * and height. Presentational: the state comes from props, so the list page can render it as static
 * HTML and an island can drive it.
 */
export default function ShoppingItemRow({ item, checked, status, disabled, onToggle }: Props) {
  return (
    <label
      aria-busy={status === "saving"}
      className={cn(
        "bg-card text-card-foreground flex min-h-11 w-full items-center gap-3 rounded-xl border p-3 backdrop-blur-xl",
        disabled ? "cursor-not-allowed" : "cursor-pointer",
      )}
    >
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        readOnly={onToggle === undefined}
        onChange={onToggle}
        className="accent-primary focus-visible:outline-ring size-5 shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2"
      />
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className={cn("flex flex-col gap-1", checked && "text-muted-foreground line-through")}>
          <span className="font-medium break-words">{item.name}</span>
          <span className={cn("text-sm tabular-nums", !checked && "text-muted-foreground")}>
            {item.measure}
            {item.weight !== null && <> · {item.weight}</>}
          </span>
        </span>
        {status === "error" && (
          <span role="alert" className="text-destructive flex items-start gap-1.5 text-sm">
            <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            Nie udało się zapisać — spróbuj ponownie
          </span>
        )}
      </span>
      {item.hasGap && (
        <Badge variant="outline" className="shrink-0">
          brak przelicznika
        </Badge>
      )}
    </label>
  );
}
