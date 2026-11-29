// The curated models and what each one accepts. The request code (llm.js and providers/) and the UI read
// this one table. When a provider retires or adds a model, edit it here; `scripts/list-models.sh` lists the
// current IDs and `scripts/probe-models.sh` finds out which parameters an OpenAI-compatible model accepts.
//
// UnKenny sends no sampling parameters (temperature, frequency penalty), and always the lowest reasoning
// effort: NPC chat rarely benefits from reasoning, and thinking tokens use up the reply's token budget.
//
// Fields:
//   provider         "openai", "google" (Gemini, through its OpenAI-compatible endpoint),
//                    "anthropic" or "custom" (any OpenAI-compatible endpoint).
//   tokenParam       Name of the reply length limit in the request body.
//   reasoningEffort  The lowest reasoning effort the model accepts, in the provider's own spelling; it is
//                    sent with every request. null sends none.
//
// Verified on 2026-11-29 with the two scripts above, except where noted.

const ANTHROPIC = {
  provider: "anthropic",
  tokenParam: "max_tokens",
  // Always sent: the API default (`medium` on Claude Haiku 5.5) is higher.
  reasoningEffort: "low",
};

const OPENAI = {
  provider: "openai",
  tokenParam: "max_completion_tokens",
  reasoningEffort: "none",
};

// The Gemini key used on 2026-11-29 had no quota for these models, so only the request validation could be
// checked: the endpoint lists the efforts none, minimal, low, medium, high and xhigh. Which of them each
// model accepts is not verified yet; "low" is the lowest one every Gemini reasoning model has accepted so far.
const GOOGLE = {
  provider: "google",
  tokenParam: "max_tokens",
  reasoningEffort: "low",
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
    reasoningEffort: "low",
  },
  { id: "gemini-4-argon", label: "Google: Gemini 4 Argon", ...GOOGLE },
  { id: "gemini-4-neon", label: "Google: Gemini 4 Neon", ...GOOGLE },
  { id: "gemini-4-carbon", label: "Google: Gemini 4 Carbon", ...GOOGLE },
];

const MODELS_BY_ID = new Map(MODELS.map((model) => [model.id, model]));

// A custom model can be anything. An endpoint without reasoning would reject `reasoning_effort`, so none is
// sent, and the endpoint uses its own default.
function customModelCapabilities(id) {
  return {
    id,
    label: "Custom Model: " + id,
    provider: "custom",
    tokenParam: "max_tokens",
    reasoningEffort: null,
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
