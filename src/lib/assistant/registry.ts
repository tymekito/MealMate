import { findActionIn, type AssistantAction, type AssistantReadTool } from "@/lib/assistant/actions";
import { addRecipeAction } from "@/lib/assistant/add-recipe";
import { addMealToPlanAction } from "@/lib/assistant/add-meal-to-plan";
import { calculateIngredientMacrosTool } from "@/lib/assistant/calculate-ingredient-macros";
import { createShoppingListAction } from "@/lib/assistant/create-shopping-list";
import { findIngredientsTool } from "@/lib/assistant/find-ingredients";
import { readRecipePageTool } from "@/lib/assistant/read-recipe-page";

/**
 * Every chat command available to the assistant. Add an action here to expose it as a tool;
 * endpoints and UI need no changes.
 */
export const assistantActions: AssistantAction[] = [addRecipeAction, createShoppingListAction, addMealToPlanAction];

/**
 * Every tool that only reads data for the model (the result goes back to it, no draft). Add one here
 * to expose it; endpoints and UI need no changes.
 */
export const assistantReadTools: AssistantReadTool[] = [
  readRecipePageTool,
  findIngredientsTool,
  calculateIngredientMacrosTool,
];

export function findAction(name: string): AssistantAction | undefined {
  return findActionIn(assistantActions, name);
}
