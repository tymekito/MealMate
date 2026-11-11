import type Anthropic from "@anthropic-ai/sdk";

export const ASSISTANT_MODEL = "claude-haiku-5-5";

/** Global AI spend limit per calendar month (UTC), across all users. */
export const MONTHLY_BUDGET_USD = 9;

/** USD per 1M tokens for ASSISTANT_MODEL. */
const PRICE_PER_MTOK = {
  input: 0.1,
  output: 0.5,
  cacheCreation: 0.125,
  cacheRead: 0.01,
} as const;

export type BillableUsage = Pick<Anthropic.Usage, "input_tokens" | "output_tokens"> &
  Partial<Pick<Anthropic.Usage, "cache_creation_input_tokens" | "cache_read_input_tokens">>;

/** Cost of one model call in USD; missing cache fields count as 0. */
export function costUsd(usage: BillableUsage): number {
  const microUsd =
    usage.input_tokens * PRICE_PER_MTOK.input +
    usage.output_tokens * PRICE_PER_MTOK.output +
    (usage.cache_creation_input_tokens ?? 0) * PRICE_PER_MTOK.cacheCreation +
    (usage.cache_read_input_tokens ?? 0) * PRICE_PER_MTOK.cacheRead;
  return microUsd / 1_000_000;
}

export function isBudgetExhausted(monthCostUsd: number): boolean {
  return monthCostUsd >= MONTHLY_BUDGET_USD;
}
