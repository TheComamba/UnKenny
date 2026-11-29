import { collectChatMessages } from "./collecting-chat-messages.js";
import { getModelCapabilities } from "./models.js";
import {
  buildAnthropicMessagesRequest,
  parseAnthropicMessagesResponse,
} from "./providers/anthropic-messages.js";
import {
  buildOpenAiChatRequest,
  parseOpenAiChatResponse,
} from "./providers/openai-chat.js";
import { llmParametersAndDefaults } from "./settings.js";

const REQUEST_TIMEOUT_MS = 60_000;
const DEFAULT_RETRY_DELAY_MS = 1_000;
const MAX_RETRY_DELAY_MS = 10_000;

const PROVIDER_NAMES = {
  openai: "OpenAI",
  google: "Google Gemini",
  anthropic: "Anthropic",
  custom: "Custom endpoint",
};

const ADAPTERS = {
  openai: [buildOpenAiChatRequest, parseOpenAiChatResponse],
  google: [buildOpenAiChatRequest, parseOpenAiChatResponse],
  custom: [buildOpenAiChatRequest, parseOpenAiChatResponse],
  anthropic: [buildAnthropicMessagesRequest, parseAnthropicMessagesResponse],
};

async function getGenerationParameter(actor, parameterName) {
  if (!actor) {
    return;
  }
  let value = await actor.getFlag("unkenny", parameterName);
  if (value == null) {
    value = game.settings.get("unkenny", parameterName);
  }
  if (value == null) {
    value = llmParametersAndDefaults()[parameterName];
    const warningMessage = game.i18n.format("unkenny.llm.noValue", {
      parameterName: parameterName,
      value: value,
    });
    ui.notifications.warn(warningMessage);
  }
  if (value == null) {
    const errorMessage = game.i18n.format("unkenny.llm.noDefaultValue", {
      parameterName: parameterName,
    });
    ui.notifications.error(errorMessage);
    return;
  }
  return value;
}

async function getGenerationParameters(actor) {
  if (!actor) {
    return;
  }
  let params = {};
  params.actorName = actor.name;
  for (let key in llmParametersAndDefaults()) {
    const param = await getGenerationParameter(actor, key);
    if (param == null) {
      return null;
    }
    params[key] = param;
  }
  return params;
}

async function generateResponse(actor, input, parameters) {
  const messages = await collectChatMessages(actor, input);
  return getResponseFromLlm(parameters, messages);
}

/* -------------------------------------------- */
/*  HTTP                                        */
/* -------------------------------------------- */

function reportRequestError(providerName, status, message) {
  const errorMessage = status
    ? game.i18n.format("unkenny.llm.requestFailed", {
        provider: providerName,
        status,
        message,
      })
    : game.i18n.format("unkenny.llm.connectionFailed", {
        provider: providerName,
        message,
      });
  ui.notifications.error(errorMessage);
}

function providerErrorMessage(json) {
  // OpenAI and Anthropic answer `{error: {message}}`, Gemini sometimes `[{error: {message}}]`.
  const error = Array.isArray(json) ? json[0]?.error : json?.error;
  return typeof error?.message === "string" ? error.message : undefined;
}

function retryDelay(response) {
  const seconds = Number(response.headers.get("retry-after"));
  if (response.headers.has("retry-after") && Number.isFinite(seconds)) {
    return Math.min(Math.max(seconds, 0) * 1000, MAX_RETRY_DELAY_MS);
  }
  return DEFAULT_RETRY_DELAY_MS;
}

/** POSTs the request and returns the parsed JSON body, or undefined after reporting an error. */
async function postJson(providerName, { url, headers, body }) {
  for (let attempt = 0; ; attempt++) {
    let response;
    try {
      response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      const message =
        error?.name === "TimeoutError"
          ? game.i18n.format("unkenny.llm.timeout", {
              seconds: REQUEST_TIMEOUT_MS / 1000,
            })
          : String(error?.message ?? error);
      reportRequestError(providerName, null, message);
      return;
    }

    const retryable = response.status === 429 || response.status >= 500;
    if (retryable && attempt === 0) {
      await response.body?.cancel();
      await new Promise((resolve) => setTimeout(resolve, retryDelay(response)));
      continue;
    }

    const text = await response.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }
    if (!response.ok) {
      const message =
        providerErrorMessage(json) ??
        (text.trim().slice(0, 200) || response.statusText);
      reportRequestError(providerName, response.status, message);
      return;
    }
    if (json === undefined) {
      reportRequestError(
        providerName,
        response.status,
        game.i18n.localize("unkenny.llm.invalidJson"),
      );
      return;
    }
    return json;
  }
}

/* -------------------------------------------- */
/*  Reply                                       */
/* -------------------------------------------- */

/** The reply is shown as HTML on every client, so markup the model writes must not be interpreted. */
function escapeHtml(text) {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Sends the conversation to the model named in `parameters.model`.
 * @returns {Promise<string|undefined>} The HTML-escaped reply ("" if the model wrote nothing), or undefined
 *   after an error was reported.
 */
async function getResponseFromLlm(parameters, messages) {
  const model = getModelCapabilities(parameters?.model);
  if (!model) {
    return;
  }
  const providerName = PROVIDER_NAMES[model.provider];
  if (model.provider !== "custom" && !parameters.apiKey) {
    const errorMessage = game.i18n.format("unkenny.llm.noApiKey", {
      provider: providerName,
      model: model.label,
    });
    ui.notifications.error(errorMessage);
    return;
  }

  const [buildRequest, parseResponse] = ADAPTERS[model.provider];
  const request = buildRequest({ model, parameters, messages });
  if (!request) {
    ui.notifications.error(game.i18n.localize("unkenny.llm.noUrl"));
    return;
  }

  const json = await postJson(providerName, request);
  if (json === undefined) {
    return;
  }
  const reply = parseResponse(json);
  if (reply.refusal) {
    const errorMessage = game.i18n.format("unkenny.llm.refusal", {
      model: model.label,
    });
    ui.notifications.error(errorMessage);
    return;
  }
  if (reply.truncated) {
    const key = reply.text.trim()
      ? "unkenny.llm.truncated"
      : "unkenny.llm.truncatedEmpty";
    ui.notifications.warn(
      game.i18n.format(key, {
        model: model.label,
        maxNewTokens: parameters.maxNewTokens,
      }),
    );
  }
  return escapeHtml(reply.text);
}

export {
  escapeHtml,
  generateResponse,
  getGenerationParameter,
  getGenerationParameters,
  getResponseFromLlm,
};
