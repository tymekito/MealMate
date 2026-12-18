import type Anthropic from "@anthropic-ai/sdk";

/** Global AI spend limit per calendar month (UTC), across all users. */
export const MONTHLY_BUDGET_USD = 9;

/** USD per 1M tokens for Claude Haiku 5.5, whichever gateway serves it. */
const PRICE_PER_MTOK = {
  input: 0.1,
  output: 0.5,
  cacheCreation: 0.125,
  cacheRead: 0.01,
} as const;

/** USD per web search request made by a server tool, whichever gateway runs it. */
export const WEB_SEARCH_USD = 0.01;

export type BillableUsage = Pick<Anthropic.Usage, "input_tokens" | "output_tokens"> &
  Partial<Pick<Anthropic.Usage, "cache_creation_input_tokens" | "cache_read_input_tokens">> & {
    server_tool_use?: { web_search_requests?: number } | null;
  };

/** Cost of one model call in USD; missing cache fields and missing web search counts are 0. */
export function costUsd(usage: BillableUsage): number {
  const microUsd =
    usage.input_tokens * PRICE_PER_MTOK.input +
    usage.output_tokens * PRICE_PER_MTOK.output +
    (usage.cache_creation_input_tokens ?? 0) * PRICE_PER_MTOK.cacheCreation +
    (usage.cache_read_input_tokens ?? 0) * PRICE_PER_MTOK.cacheRead;
  const searchUsd = (usage.server_tool_use?.web_search_requests ?? 0) * WEB_SEARCH_USD;
  return microUsd / 1_000_000 + searchUsd;
}

export function isBudgetExhausted(monthCostUsd: number): boolean {
  return monthCostUsd >= MONTHLY_BUDGET_USD;
}
