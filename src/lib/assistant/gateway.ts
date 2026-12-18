import type Anthropic from "@anthropic-ai/sdk";

export const OPENROUTER_BASE_URL = "https://openrouter.ai/api";
export const OPENROUTER_MODEL = "anthropic/claude-haiku-5.5";
export const ANTHROPIC_MODEL = "claude-haiku-5-5";

export interface AssistantGateway {
  name: "openrouter" | "anthropic";
  model: string;
  /**
   * All three fields are always set (`null` where unused) so the SDK never falls back to
   * `ANTHROPIC_BASE_URL` / `ANTHROPIC_API_KEY` / `ANTHROPIC_AUTH_TOKEN`. `baseURL: null` = the SDK default.
   */
  clientOptions: {
    baseURL: string | null;
    apiKey: string | null;
    authToken: string | null;
  };
}

export interface AssistantGatewayKeys {
  openRouterKey?: string;
  anthropicKey?: string;
}

function present(key: string | undefined): key is string {
  return key !== undefined && key.trim() !== "";
}

/** Search results the gateway's web search returns per query (OpenRouter). */
const OPENROUTER_WEB_SEARCH_MAX_RESULTS = 3;

/**
 * How the gateway declares a web search server tool in a request's `tools` array; `maxUses` caps the
 * searches in that one request. Lives here so a tool never branches on the gateway name.
 */
export function buildWebSearchTool(gateway: AssistantGateway, maxUses: number): Anthropic.ToolUnion {
  if (gateway.name === "openrouter") {
    // The SDK types do not know `openrouter:web_search`; this is the only place it is cast to `ToolUnion`.
    return {
      type: "openrouter:web_search",
      parameters: { max_results: OPENROUTER_WEB_SEARCH_MAX_RESULTS, max_uses: maxUses },
    } as unknown as Anthropic.ToolUnion;
  }
  return { type: "web_search_20250305", name: "web_search", max_uses: maxUses };
}

/** Picks where and with which model the assistant calls; OpenRouter wins when both keys are set. */
export function resolveAssistantGateway({
  openRouterKey,
  anthropicKey,
}: AssistantGatewayKeys): AssistantGateway | null {
  if (present(openRouterKey)) {
    return {
      name: "openrouter",
      model: OPENROUTER_MODEL,
      clientOptions: { baseURL: OPENROUTER_BASE_URL, apiKey: null, authToken: openRouterKey },
    };
  }
  if (present(anthropicKey)) {
    return {
      name: "anthropic",
      model: ANTHROPIC_MODEL,
      clientOptions: { baseURL: null, apiKey: anthropicKey, authToken: null },
    };
  }
  return null;
}
