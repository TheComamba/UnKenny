// Anthropic's Messages API: `POST https://api.anthropic.com/v1/messages`, called directly from the browser.
//
// - The system prompt is a top-level field, not a message.
// - `max_tokens` is required.
// - `temperature`, `top_p` and `top_k` are never sent: API version 2026-10-21 rejects them on every model.
// - The reasoning effort (the model's lowest, see models.js) goes into `output_config.effort`.
// - Consecutive messages with the same role are allowed (the API merges them), so the history is sent as is.

const BASE_URL = "https://api.anthropic.com/v1";
const API_VERSION = "2026-10-21";

/** Same contract as `buildOpenAiChatRequest` in openai-chat.js. */
function buildAnthropicMessagesRequest({ model, parameters, messages }) {
  const baseUrl = parameters.baseUrl || BASE_URL;
  const system = messages
    .filter((message) => message.role === "system")
    .map((message) => message.content)
    .join("\n\n");
  const body = {
    model: model.id,
    max_tokens: parameters.maxNewTokens,
    messages: messages
      .filter((message) => message.role !== "system")
      .map(({ role, content }) => ({ role, content })),
  };
  if (system) {
    body.system = system;
  }
  if (model.reasoningEffort) {
    body.output_config = { effort: model.reasoningEffort };
  }
  return {
    url: `${baseUrl.replace(/\/+$/, "")}/messages`,
    headers: {
      "x-api-key": parameters.apiKey,
      "anthropic-version": API_VERSION,
      // Required for requests from a browser (CORS); the key belongs to the GM who entered it.
      "anthropic-dangerous-direct-browser-access": "true",
    },
    body,
  };
}

/** @returns {{text: string, truncated: boolean, refusal: boolean}} */
function parseAnthropicMessagesResponse(json) {
  const blocks = Array.isArray(json?.content) ? json.content : [];
  return {
    text: blocks
      .filter((block) => block.type === "text")
      .map((block) => block.text)
      .join(""),
    truncated: json?.stop_reason === "max_tokens",
    refusal: json?.stop_reason === "refusal",
  };
}

export {
  API_VERSION,
  buildAnthropicMessagesRequest,
  parseAnthropicMessagesResponse,
};
