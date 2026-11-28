import { findActionIn, type AssistantAction } from "@/lib/assistant/actions";
import { addRecipeAction } from "@/lib/assistant/add-recipe";
import { addMealToPlanAction } from "@/lib/assistant/add-meal-to-plan";
import { createShoppingListAction } from "@/lib/assistant/create-shopping-list";

/**
 * Every chat command available to the assistant. Add an action here to expose it as a tool;
 * endpoints and UI need no changes.
 */
export const assistantActions: AssistantAction[] = [addRecipeAction, createShoppingListAction, addMealToPlanAction];

export function findAction(name: string): AssistantAction | undefined {
  return findActionIn(assistantActions, name);
}
