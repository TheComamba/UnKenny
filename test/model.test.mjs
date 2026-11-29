import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { reset } from "./helpers/foundry.mjs";
import {
  CUSTOM_CHOICE,
  TIERS,
  getCuratedModels,
  getModelCapabilities,
  getModelToTextMap,
} from "../src/scripts/models.js";
import { registerGameParameters } from "../src/scripts/settings.js";

const PROVIDERS = ["anthropic", "openai", "google", "mistral"];

beforeEach(() => {
  reset();
  registerGameParameters();
});

describe("getCuratedModels", () => {
  it("has one model per provider and tier", () => {
    const choices = getCuratedModels().map((model) => model.choice);
    assert.deepEqual(
      choices,
      PROVIDERS.flatMap((p) => TIERS.map((t) => `${p}:${t}`)),
    );
    assert.deepEqual(TIERS, ["low", "medium", "high"]);
  });

  it("describes every curated model completely", () => {
    const ids = new Set();
    for (const model of getCuratedModels()) {
      assert.equal(model.choice, `${model.provider}:${model.tier}`);
      assert.match(model.id, /^[\w.-]+$/);
      ids.add(model.id);
      assert.equal(typeof model.label, "string");
      assert.equal(typeof model.providerName, "string");
      assert.ok(["anthropic", "openai"].includes(model.adapter));
      assert.match(model.tokenParam, /^max_(completion_)?tokens$/);
      assert.equal(typeof model.reasoningEffort, "string", model.choice);
    }
    assert.equal(ids.size, getCuratedModels().length, "IDs are unique");
  });

  it("covers Claude Haiku, Sonnet and Opus", () => {
    assert.deepEqual(
      TIERS.map((tier) => getModelCapabilities(`anthropic:${tier}`).id),
      ["claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5"],
    );
  });

  it("lets a model override its provider's reasoning effort", () => {
    assert.equal(getModelCapabilities("mistral:low").reasoningEffort, "none");
    assert.equal(getModelCapabilities("mistral:high").reasoningEffort, "low");
  });
});

describe("getModelCapabilities", () => {
  it("resolves a provider and tier", () => {
    assert.deepEqual(getModelCapabilities("openai:low"), {
      choice: "openai:low",
      provider: "openai",
      providerName: "OpenAI",
      adapter: "openai",
      tier: "low",
      id: "gpt-6-luna",
      label: "GPT-6 Luna",
      tokenParam: "max_completion_tokens",
      reasoningEffort: "none",
    });
  });

  it("gives the custom model the name from the parameters and no reasoning effort", () => {
    assert.deepEqual(getModelCapabilities(CUSTOM_CHOICE, "my-model"), {
      choice: "custom",
      provider: "custom",
      providerName: "Custom endpoint",
      adapter: "openai",
      tier: null,
      id: "my-model",
      label: "my-model",
      tokenParam: "max_tokens",
      reasoningEffort: null,
    });
  });

  it("returns null without a choice, for an unknown one and for a custom choice without a name", () => {
    for (const choice of [
      "",
      null,
      undefined,
      "gpt-4.1-nano",
      "openai",
      "openai:huge",
      "unknown:low",
      "constructor:low",
    ]) {
      assert.equal(getModelCapabilities(choice, "my-model"), null, choice);
    }
    assert.equal(getModelCapabilities(CUSTOM_CHOICE, ""), null);
  });
});

describe("getModelToTextMap", () => {
  it("offers every provider and tier, then the custom model", () => {
    const map = getModelToTextMap();
    assert.deepEqual(Object.keys(map), [
      ...getCuratedModels().map((model) => model.choice),
      CUSTOM_CHOICE,
    ]);
    assert.equal(map["anthropic:high"], "Anthropic: High (Claude Opus 5.5)");
  });
});
