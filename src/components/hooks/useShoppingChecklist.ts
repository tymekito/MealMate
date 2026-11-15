import { useRef, useState } from "react";
import { checkedProgress } from "@/lib/services/shopping-list";

export type ShoppingItemStatus = "idle" | "saving" | "error";

export interface ShoppingItemState {
  checked: boolean;
  status: ShoppingItemStatus;
}

/**
 * Ticking off shopping list items: a tap flips the item at once and saves it in the background;
 * a failed save puts the item back and marks it `error`. An item with a save in flight ignores
 * further taps, so two conflicting saves can never race. `progress` counts the current state.
 */
export function useShoppingChecklist(items: readonly { id: string; checked: boolean }[]) {
  const [states, setStates] = useState<Record<string, ShoppingItemState>>(() =>
    Object.fromEntries(items.map((item) => [item.id, { checked: item.checked, status: "idle" }])),
  );
  // Taps that land before React re-renders still see the in-flight save.
  const saving = useRef(new Set<string>());

  function update(id: string, state: ShoppingItemState) {
    setStates((current) => ({ ...current, [id]: state }));
  }

  async function toggle(id: string) {
    const current = Object.hasOwn(states, id) ? states[id] : undefined;
    if (current === undefined || current.status === "saving" || saving.current.has(id)) {
      return;
    }
    const checked = !current.checked;
    saving.current.add(id);
    update(id, { checked, status: "saving" });

    try {
      const response = await fetch(`/api/shopping-list/items/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ checked }),
      });
      update(id, response.ok ? { checked, status: "idle" } : { checked: !checked, status: "error" });
    } catch {
      update(id, { checked: !checked, status: "error" });
    } finally {
      saving.current.delete(id);
    }
  }

  return {
    states,
    toggle,
    progress: checkedProgress(Object.values(states)),
  };
}
