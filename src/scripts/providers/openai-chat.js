// OpenAI's chat completions API: `POST {baseUrl}/chat/completions`. Used for OpenAI, for Google Gemini
// (through Google's OpenAI-compatible endpoint, with the API key as Bearer token) and for custom
// OpenAI-compatible endpoints.

const BASE_URLS = {
  openai: "https://api.openai.com/v1",
  google: "https://generativelanguage.googleapis.com/v1beta/openai",
};

/**
 * @param {object} request
 * @param {object} request.model       The capability table entry (models.js).
 * @param {object} request.parameters  The generation parameters (llm.js).
 * @param {Array}  request.messages    `{role, content}` with roles system, user and assistant.
 * @returns {{url: string, headers: object, body: object} | null} null when no base URL is known.
 */
function buildOpenAiChatRequest({ model, parameters, messages }) {
  const baseUrl = parameters.baseUrl || BASE_URLS[model.provider];
  if (!baseUrl) {
    return null;
  }
  const body = {
    model: model.id,
    messages: messages.map(({ role, content }) => ({ role, content })),
    [model.tokenParam]: parameters.maxNewTokens,
  };
  if (model.reasoningEffort) {
    body.reasoning_effort = model.reasoningEffort;
  }
  const headers = {};
  if (parameters.apiKey) {
    headers.authorization = `Bearer ${parameters.apiKey}`;
  }
  return {
    url: `${baseUrl.replace(/\/+$/, "")}/chat/completions`,
    headers,
    body,
  };
}

/** @returns {{text: string, truncated: boolean, refusal: boolean}} */
function parseOpenAiChatResponse(json) {
  const choice = json?.choices?.[0];
  const message = choice?.message;
  return {
    text: typeof message?.content === "string" ? message.content : "",
    truncated: choice?.finish_reason === "length",
    refusal: !!message?.refusal || choice?.finish_reason === "content_filter",
  };
}

export { buildOpenAiChatRequest, parseOpenAiChatResponse };
