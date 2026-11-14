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
