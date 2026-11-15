import { useShoppingChecklist } from "@/components/hooks/useShoppingChecklist";
import ShoppingItemRow from "@/components/shopping/ShoppingItemRow";
import type { ShoppingItemView } from "@/types";

interface Props {
  /** Rows already formatted on the server, in display order. */
  items: (ShoppingItemView & { id: string; checked: boolean })[];
}

/**
 * The shopping list's items with the "Kupione X / Y" counter: one tap on a row ticks it off at
 * once and saves it in the background. Rows keep their order and height when ticked.
 */
export default function ShoppingChecklist({ items }: Props) {
  const { states, toggle, progress } = useShoppingChecklist(items);

  return (
    <section aria-labelledby="shopping-items" className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="shopping-items" className="text-foreground text-lg font-semibold">
          Składniki
        </h2>
        <p aria-live="polite" className="text-muted-foreground text-sm tabular-nums">
          Kupione {progress.checked} / {progress.total}
        </p>
      </div>
      <ul className="flex flex-col gap-2">
        {items.map((item) => {
          const state = states[item.id];
          return (
            <li key={item.id}>
              <ShoppingItemRow
                item={item}
                checked={state.checked}
                status={state.status}
                disabled={state.status === "saving"}
                onToggle={() => {
                  void toggle(item.id);
                }}
              />
            </li>
          );
        })}
      </ul>
    </section>
  );
}
