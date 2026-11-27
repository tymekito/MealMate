import { findActionIn, type AssistantAction } from "@/lib/assistant/actions";
import { addRecipeAction } from "@/lib/assistant/add-recipe";
import { createShoppingListAction } from "@/lib/assistant/create-shopping-list";

/**
 * Every chat command available to the assistant. Add an action here to expose it as a tool;
 * endpoints and UI need no changes.
 */
export const assistantActions: AssistantAction[] = [addRecipeAction, createShoppingListAction];

export function findAction(name: string): AssistantAction | undefined {
  return findActionIn(assistantActions, name);
}
