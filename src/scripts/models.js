// The curated models and what each one accepts. The request code (llm.js and providers/) and the UI read
// this one table. When a provider retires or adds a model, edit it here; `scripts/list-models.sh` lists the
// current IDs and `scripts/probe-models.sh` finds out which parameters an OpenAI-compatible model accepts.
//
// Fields:
//   provider                  "openai", "google" (Gemini, through its OpenAI-compatible endpoint),
//                             "anthropic" or "custom" (any OpenAI-compatible endpoint).
//   tokenParam                Name of the reply length limit in the request body.
//   supportsTemperature       Whether `temperature` may be sent.
//   supportsFrequencyPenalty  Whether `frequency_penalty` may be sent.
//   samplingOnlyAtEffort      If set, temperature and frequency penalty are only accepted while the
//                             reasoning effort is exactly this value (OpenAI rejects them once reasoning is on).
//   effortLevels              The reasoning-effort values the model accepts, lowest first, in the provider's
//                             own spelling; null for a model without reasoning.
//
// Verified on 2026-11-29 with the two scripts above, except where noted.

const ANTHROPIC = {
  provider: "anthropic",
  tokenParam: "max_tokens",
  // API version 2026-10-21 rejects temperature, top_p and top_k on every model.
  supportsTemperature: false,
  supportsFrequencyPenalty: false,
  samplingOnlyAtEffort: null,
  effortLevels: ["low", "medium", "high", "xhigh", "max"],
};

const OPENAI = {
  provider: "openai",
  tokenParam: "max_completion_tokens",
  supportsTemperature: true,
  supportsFrequencyPenalty: true,
  samplingOnlyAtEffort: "none",
  effortLevels: ["none", "low", "medium", "high", "xhigh"],
};

// The Gemini key used on 2026-11-29 had no quota for these models, so only the request validation could be
// checked: `frequency_penalty` is an unknown field, and the endpoint lists the efforts none, minimal, low,
// medium, high and xhigh. Which of them each model accepts, and whether temperature is accepted, is not
// verified yet; the levels below are the ones every Gemini reasoning model has accepted so far.
const GOOGLE = {
  provider: "google",
  tokenParam: "max_tokens",
  supportsTemperature: true,
  supportsFrequencyPenalty: false,
  samplingOnlyAtEffort: null,
  effortLevels: ["low", "medium", "high"],
};

const MODELS = [
  {
    id: "claude-haiku-5-5",
    label: "Anthropic: Claude Haiku 5.5",
    ...ANTHROPIC,
  },
  {
    id: "claude-sonnet-5-5",
    label: "Anthropic: Claude Sonnet 5.5",
    ...ANTHROPIC,
  },
  { id: "gpt-6-luna", label: "OpenAI: GPT-6 Luna", ...OPENAI },
  { id: "gpt-6.1-terra", label: "OpenAI: GPT-6.1 Terra", ...OPENAI },
  {
    id: "gpt-6.2-sol",
    label: "OpenAI: GPT-6.2 Sol",
    ...OPENAI,
    supportsTemperature: false,
    supportsFrequencyPenalty: false,
    samplingOnlyAtEffort: null,
    effortLevels: ["low", "medium", "high", "xhigh"],
  },
  { id: "gemini-4-argon", label: "Google: Gemini 4 Argon", ...GOOGLE },
  { id: "gemini-4-neon", label: "Google: Gemini 4 Neon", ...GOOGLE },
  { id: "gemini-4-carbon", label: "Google: Gemini 4 Carbon", ...GOOGLE },
];

const MODELS_BY_ID = new Map(MODELS.map((model) => [model.id, model]));

// A custom model can be anything, so every parameter is sent. Reasoning effort is the exception: an endpoint
// without reasoning would reject it, so it is only sent when the user asked for more than the lowest level
// (see llm.js), and then as the provider-neutral value.
function customModelCapabilities(id) {
  return {
    id,
    label: "Custom Model: " + id,
    provider: "custom",
    tokenParam: "max_tokens",
    supportsTemperature: true,
    supportsFrequencyPenalty: true,
    samplingOnlyAtEffort: null,
    effortLevels: null,
  };
}

/** The table entry for a model ID; any ID that is not curated is treated as a custom model. */
function getModelCapabilities(modelId) {
  if (!modelId) {
    return null;
  }
  return MODELS_BY_ID.get(modelId) ?? customModelCapabilities(modelId);
}

function getModelToTextMap() {
  let modelToTextMap = {};
  for (const model of MODELS) {
    modelToTextMap[model.id] = model.label;
  }
  const customModel = game.settings.get("unkenny", "customModel");
  if (!customModel) {
    return modelToTextMap;
  }
  modelToTextMap[customModel] = customModelCapabilities(customModel).label;
  return modelToTextMap;
}

function getModelsByType(modelType) {
  if (modelType === "custom") {
    const customModel = game.settings.get("unkenny", "customModel");
    return customModel ? [customModel] : [];
  }
  return MODELS.filter((model) => model.provider === modelType).map(
    (model) => model.id,
  );
}

function getModelType(model) {
  return getModelCapabilities(model)?.provider ?? "custom";
}

export {
  getModelCapabilities,
  getModelToTextMap,
  getModelType,
  getModelsByType,
};
