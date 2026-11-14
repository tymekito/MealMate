import { describe, expect, it } from "vitest";
import { resolveAssistantGateway } from "@/lib/assistant/gateway";

describe("resolveAssistantGateway", () => {
  it("uses OpenRouter with a bearer token when only the OpenRouter key is set", () => {
    expect(resolveAssistantGateway({ openRouterKey: "sk-or-test" })).toEqual({
      name: "openrouter",
      model: "anthropic/claude-haiku-5.5",
      clientOptions: { baseURL: "https://openrouter.ai/api", apiKey: null, authToken: "sk-or-test" },
    });
  });

  it("uses Anthropic directly with an API key when only the Anthropic key is set", () => {
    expect(resolveAssistantGateway({ anthropicKey: "sk-ant-test" })).toEqual({
      name: "anthropic",
      model: "claude-haiku-5-5",
      clientOptions: { baseURL: null, apiKey: "sk-ant-test", authToken: null },
    });
  });

  it("prefers OpenRouter when both keys are set", () => {
    expect(resolveAssistantGateway({ openRouterKey: "sk-or-test", anthropicKey: "sk-ant-test" })?.name).toBe(
      "openrouter",
    );
  });

  it("returns null without a usable key", () => {
    expect(resolveAssistantGateway({})).toBeNull();
    expect(resolveAssistantGateway({ openRouterKey: "", anthropicKey: "" })).toBeNull();
    expect(resolveAssistantGateway({ openRouterKey: "   ", anthropicKey: " \t" })).toBeNull();
  });

  it("falls back to Anthropic when the OpenRouter key is empty", () => {
    expect(resolveAssistantGateway({ openRouterKey: "  ", anthropicKey: "sk-ant-test" })?.name).toBe("anthropic");
  });
});
