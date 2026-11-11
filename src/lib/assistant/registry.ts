import { findActionIn, type AssistantAction } from "@/lib/assistant/actions";

/**
 * Every chat command available to the assistant. Add an action here to expose it as a tool;
 * endpoints and UI need no changes.
 */
export const assistantActions: AssistantAction[] = [];

export function findAction(name: string): AssistantAction | undefined {
  return findActionIn(assistantActions, name);
}
