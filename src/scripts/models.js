// The curated models and what each one accepts. The request code (llm.js and providers/) and the UI read
// this one table.
//
// Settings and actor flags never store a model ID. They store a choice: a provider and a tier, such as
// "anthropic:low", or "custom" for the model named in the `customModel` setting. When a provider retires or
// adds a model, point the tier at the new ID here; worlds keep their choice, so no migration is needed.
// `scripts/list-models.sh` lists the current IDs and `scripts/probe-models.sh` finds out which parameters a
// model accepts.
//
// UnKenny sends no sampling parameters (temperature, frequency penalty), and always the lowest reasoning
// effort: NPC chat rarely benefits from reasoning, and thinking tokens use up the reply's token budget.
//
// Provider fields:
//   name             Shown in the UI and in error messages.
//   adapter          "anthropic" (Messages API) or "openai" (chat completions, see providers/).
//   tokenParam       Name of the reply length limit in the request body.
//   reasoningEffort  The lowest reasoning effort the models accept, in the provider's own spelling; it is
//                    sent with every request. null sends none. A model can override it.
//   models           One model per tier: {id, label}.
//
// Verified on 2026-11-29 with the two scripts above, except where noted.

const TIERS = ["low", "medium", "high"];

const CUSTOM_CHOICE = "custom";

const PROVIDERS = {
  anthropic: {
    name: "Anthropic",
    adapter: "anthropic",
    tokenParam: "max_tokens",
    // Always sent: the API default (`medium` on Claude Haiku 5.5) is higher.
    reasoningEffort: "low",
    models: {
      low: { id: "claude-haiku-5-5", label: "Claude Haiku 5.5" },
      medium: { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" },
      high: { id: "claude-opus-5-5", label: "Claude Opus 5.5" },
    },
  },
  openai: {
    name: "OpenAI",
    adapter: "openai",
    tokenParam: "max_completion_tokens",
    reasoningEffort: "none",
    models: {
      low: { id: "gpt-6-luna", label: "GPT-6 Luna" },
      medium: { id: "gpt-6.1-terra", label: "GPT-6.1 Terra" },
      high: {
        id: "gpt-6.2-sol",
        label: "GPT-6.2 Sol",
        reasoningEffort: "low",
      },
    },
  },
  // Through Google's OpenAI-compatible endpoint.
  google: {
    name: "Google Gemini",
    adapter: "openai",
    tokenParam: "max_tokens",
    reasoningEffort: "none",
    models: {
      low: { id: "gemini-4-argon", label: "Gemini 4 Argon" },
      medium: { id: "gemini-4-neon", label: "Gemini 4 Neon" },
      high: { id: "gemini-4-carbon", label: "Gemini 4 Carbon" },
    },
  },
  // Through Mistral's chat completions endpoint, which follows OpenAI's. Small and Medium accept only the
  // efforts none and high, Large 4 only low, medium and high.
  mistral: {
    name: "Mistral",
    adapter: "openai",
    tokenParam: "max_tokens",
    reasoningEffort: "none",
    models: {
      low: { id: "mistral-small-2603", label: "Mistral Small 4" },
      medium: { id: "mistral-medium-2604", label: "Mistral Medium 3.5" },
      high: {
        id: "mistral-large-4-0",
        label: "Mistral Large 4",
        reasoningEffort: "low",
      },
    },
  },
};

function modelEntry(provider, tier) {
  const { models, ...defaults } = PROVIDERS[provider];
  const { id, label, ...overrides } = models[tier];
  return {
    choice: `${provider}:${tier}`,
    provider,
    providerName: defaults.name,
    adapter: defaults.adapter,
    tier,
    id,
    label,
    tokenParam: defaults.tokenParam,
    reasoningEffort: defaults.reasoningEffort,
    ...overrides,
  };
}

/** Every curated model, as a capability entry (see `getModelCapabilities`). */
function getCuratedModels() {
  return Object.keys(PROVIDERS).flatMap((provider) =>
    TIERS.map((tier) => modelEntry(provider, tier)),
  );
}

// A custom model can be anything. An endpoint without reasoning would reject `reasoning_effort`, so none is
// sent, and the endpoint uses its own default.
function customModelCapabilities(id) {
  return {
    choice: CUSTOM_CHOICE,
    provider: "custom",
    providerName: "Custom endpoint",
    adapter: "openai",
    tier: null,
    id,
    label: id,
    tokenParam: "max_tokens",
    reasoningEffort: null,
  };
}

/**
 * The capability entry for a stored choice ("anthropic:low", or "custom" with the custom model's ID).
 * @returns {object|null} null when nothing is chosen, the choice is unknown (for example a model ID stored by
 *   UnKenny 2.x), or "custom" has no model name.
 */
function getModelCapabilities(choice, customModel) {
  if (choice === CUSTOM_CHOICE) {
    return customModel ? customModelCapabilities(customModel) : null;
  }
  const [provider, tier] = String(choice ?? "").split(":");
  if (!Object.hasOwn(PROVIDERS, provider) || !TIERS.includes(tier)) {
    return null;
  }
  return modelEntry(provider, tier);
}

/** The name of a curated provider ("openai" → "OpenAI"), or undefined. */
function getProviderName(provider) {
  return Object.hasOwn(PROVIDERS, provider)
    ? PROVIDERS[provider].name
    : undefined;
}

/** The choices for the model setting and the sheet: choice → shown text. */
function getModelToTextMap() {
  const map = {};
  for (const model of getCuratedModels()) {
    const tier = game.i18n.localize(`unkenny.models.tier.${model.tier}`);
    map[model.choice] = `${model.providerName}: ${tier} (${model.label})`;
  }
  map[CUSTOM_CHOICE] = game.i18n.localize("unkenny.models.custom");
  return map;
}

export {
  CUSTOM_CHOICE,
  TIERS,
  getCuratedModels,
  getModelCapabilities,
  getModelToTextMap,
  getProviderName,
};
