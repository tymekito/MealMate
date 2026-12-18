import { describe, expect, it } from "vitest";
import { WEB_SEARCH_USD, costUsd, isBudgetExhausted } from "@/lib/assistant/pricing";

describe("costUsd", () => {
  it("prices 1M input tokens at 0.10 USD", () => {
    expect(costUsd({ input_tokens: 1_000_000, output_tokens: 0 })).toBeCloseTo(0.1);
  });

  it("prices 1M output tokens at 0.50 USD", () => {
    expect(costUsd({ input_tokens: 0, output_tokens: 1_000_000 })).toBeCloseTo(0.5);
  });

  it("counts missing or null cache fields as 0", () => {
    const base = { input_tokens: 2_000, output_tokens: 500 };

    expect(costUsd(base)).toBeCloseTo(0.00045);
    expect(costUsd({ ...base, cache_creation_input_tokens: null, cache_read_input_tokens: null })).toBeCloseTo(0.00045);
  });

  it("prices cache writes at 0.125 USD and cache reads at 0.01 USD per 1M tokens", () => {
    expect(
      costUsd({
        input_tokens: 0,
        output_tokens: 0,
        cache_creation_input_tokens: 1_000_000,
        cache_read_input_tokens: 1_000_000,
      }),
    ).toBeCloseTo(0.135);
  });
});

describe("costUsd with web searches", () => {
  const base = { input_tokens: 2_000, output_tokens: 500 };

  it("prices a web search at 0.01 USD", () => {
    expect(WEB_SEARCH_USD).toBe(0.01);
  });

  it("adds the searches on top of the token cost", () => {
    expect(costUsd({ ...base, server_tool_use: { web_search_requests: 3 } })).toBeCloseTo(0.00045 + 3 * 0.01);
  });

  it("counts a missing or null server_tool_use, or a missing search count, as 0 searches", () => {
    expect(costUsd({ ...base, server_tool_use: null })).toBe(costUsd(base));
    expect(costUsd({ ...base, server_tool_use: {} })).toBe(costUsd(base));
    expect(costUsd({ ...base, server_tool_use: { web_search_requests: 0 } })).toBe(costUsd(base));
  });

  it("leaves the cost of a usage without searches unchanged", () => {
    expect(costUsd(base)).toBeCloseTo(0.00045);
  });
});

describe("isBudgetExhausted", () => {
  it("is false below the monthly budget", () => {
    expect(isBudgetExhausted(8.99)).toBe(false);
  });

  it("is true at the monthly budget", () => {
    expect(isBudgetExhausted(9)).toBe(true);
  });
});
