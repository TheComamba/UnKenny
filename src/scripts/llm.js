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

// Provider-neutral reasoning-effort values, as stored in settings and actor flags.
const REASONING_EFFORTS = ["lowest", "low", "medium", "high"];
const DEFAULT_REASONING_EFFORT = "lowest";
// Every effort spelling any provider uses, in increasing order, to find the nearest accepted level.
const EFFORT_SCALE = [
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
];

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

// "model\u0000parameter" pairs the GM was already warned about in this session.
const warnedParameters = new Set();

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
/*  Parameters the model does not accept        */
/* -------------------------------------------- */

function warnOnce(model, parameterKey, message) {
  const key = `${model.id}\u0000${parameterKey}`;
  if (warnedParameters.has(key)) {
    return;
  }
  warnedParameters.add(key);
  ui.notifications.warn(message);
}

function warnParameterIgnored(model, parameterKey, labelKey) {
  warnOnce(
    model,
    parameterKey,
    game.i18n.format("unkenny.llm.parameterIgnored", {
      model: model.label,
      parameter: game.i18n.localize(labelKey),
    }),
  );
}

/** Forget which warnings were shown, as after a reload. */
function resetParameterWarnings() {
  warnedParameters.clear();
}

/**
 * Maps a provider-neutral effort to the value the model accepts.
 * @returns {{value: string|undefined, ignored?: boolean, mapped?: boolean}}
 */
function resolveReasoningEffort(model, requested) {
  if (!REASONING_EFFORTS.includes(requested)) {
    requested = DEFAULT_REASONING_EFFORT;
  }
  if (model.provider === "custom") {
    // An endpoint without reasoning would reject the field, so it is only sent when asked for.
    return {
      value: requested === DEFAULT_REASONING_EFFORT ? undefined : requested,
    };
  }
  const levels = model.effortLevels;
  if (!levels || levels.length === 0) {
    return {
      value: undefined,
      ignored: requested !== DEFAULT_REASONING_EFFORT,
    };
  }
  if (requested === DEFAULT_REASONING_EFFORT) {
    return { value: levels[0] };
  }
  if (levels.includes(requested)) {
    return { value: requested };
  }
  const rank = (level) => EFFORT_SCALE.indexOf(level);
  const target = rank(requested);
  // The nearest accepted level; on a tie the lower one, which is cheaper.
  let nearest = levels[0];
  for (const level of levels) {
    if (Math.abs(rank(level) - target) < Math.abs(rank(nearest) - target)) {
      nearest = level;
    }
  }
  return { value: nearest, mapped: true };
}

/** Decides which optional parameters go into the request, and warns about the ones that are dropped. */
function decideOptionalParameters(model, parameters) {
  const defaults = llmParametersAndDefaults();
  const requestedEffort =
    parameters.reasoningEffort ?? DEFAULT_REASONING_EFFORT;
  const effort = resolveReasoningEffort(model, requestedEffort);
  if (effort.ignored) {
    warnParameterIgnored(
      model,
      "reasoningEffort",
      "unkenny.settings.reasoningEffort",
    );
  } else if (effort.mapped) {
    warnOnce(
      model,
      "reasoningEffort",
      game.i18n.format("unkenny.llm.reasoningEffortMapped", {
        model: model.label,
        requested: requestedEffort,
        used: effort.value,
      }),
    );
  }

  const samplingAllowed =
    !model.samplingOnlyAtEffort || effort.value === model.samplingOnlyAtEffort;
  const sampling = [
    ["temperature", model.supportsTemperature, "unkenny.settings.temperature"],
    [
      "repetitionPenalty",
      model.supportsFrequencyPenalty,
      "unkenny.settings.repetitionPenalty",
    ],
  ];
  const send = { effort: effort.value };
  for (const [key, supported, labelKey] of sampling) {
    const value = parameters[key];
    if (value == null) {
      continue;
    }
    if (supported && samplingAllowed) {
      send[key === "repetitionPenalty" ? "frequencyPenalty" : key] = value;
    } else if (value !== defaults[key]) {
      warnParameterIgnored(model, key, labelKey);
    }
  }
  return send;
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
  const send = decideOptionalParameters(model, parameters);
  const request = buildRequest({ model, parameters, messages, send });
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
  DEFAULT_REASONING_EFFORT,
  REASONING_EFFORTS,
  decideOptionalParameters,
  escapeHtml,
  generateResponse,
  getGenerationParameter,
  getGenerationParameters,
  getResponseFromLlm,
  resetParameterWarnings,
  resolveReasoningEffort,
};
