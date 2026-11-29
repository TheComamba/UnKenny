import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { reset } from "./helpers/foundry.mjs";
import {
  getModelCapabilities,
  getModelToTextMap,
  getModelType,
  getModelsByType,
} from "../src/scripts/models.js";
import { registerGameParameters } from "../src/scripts/settings.js";

beforeEach(() => {
  reset();
  registerGameParameters();
});

describe("getModelToTextMap", () => {
  it("maps model ids to labels", () => {
    const map = getModelToTextMap();
    assert.ok(Object.keys(map).length > 0);
    for (const [key, value] of Object.entries(map)) {
      assert.equal(typeof key, "string");
      assert.equal(typeof value, "string");
    }
  });

  it("includes the custom model from the settings", async () => {
    await game.settings.set("unkenny", "customModel", "my_custom_model");
    assert.equal(
      getModelToTextMap().my_custom_model,
      "Custom Model: my_custom_model",
    );
  });
});

describe("getModelsByType", () => {
  it("lists the curated OpenAI, Google and Anthropic models", () => {
    for (const type of ["openai", "google", "anthropic"]) {
      const models = getModelsByType(type);
      assert.ok(models.length > 0, type);
      for (const model of models) assert.equal(getModelType(model), type);
    }
  });

  it("lists the custom model only when one is set", async () => {
    assert.deepEqual(getModelsByType("custom"), []);
    await game.settings.set("unkenny", "customModel", "my_custom_model");
    assert.deepEqual(getModelsByType("custom"), ["my_custom_model"]);
  });
});

describe("getModelType", () => {
  it("treats unknown models as custom", () => {
    assert.equal(getModelType("something-else"), "custom");
  });
});

describe("getModelCapabilities", () => {
  it("describes every curated model completely", () => {
    for (const type of ["openai", "google", "anthropic"]) {
      for (const id of getModelsByType(type)) {
        const model = getModelCapabilities(id);
        assert.equal(model.id, id);
        assert.equal(model.provider, type);
        assert.equal(typeof model.label, "string");
        assert.match(model.tokenParam, /^max_(completion_)?tokens$/);
        assert.equal(typeof model.supportsTemperature, "boolean");
        assert.equal(typeof model.supportsFrequencyPenalty, "boolean");
        if (model.effortLevels !== null)
          assert.ok(model.effortLevels.length > 0, id);
        if (model.samplingOnlyAtEffort !== null)
          assert.ok(
            model.effortLevels.includes(model.samplingOnlyAtEffort),
            id,
          );
      }
    }
  });

  it("never lets Anthropic models send sampling parameters", () => {
    for (const id of getModelsByType("anthropic")) {
      const model = getModelCapabilities(id);
      assert.equal(model.supportsTemperature, false);
      assert.equal(model.supportsFrequencyPenalty, false);
    }
  });

  it("gives custom models the permissive defaults", () => {
    assert.deepEqual(getModelCapabilities("my-model"), {
      id: "my-model",
      label: "Custom Model: my-model",
      provider: "custom",
      tokenParam: "max_tokens",
      supportsTemperature: true,
      supportsFrequencyPenalty: true,
      samplingOnlyAtEffort: null,
      effortLevels: null,
    });
  });

  it("returns null without a model", () => {
    assert.equal(getModelCapabilities(""), null);
    assert.equal(getModelCapabilities(null), null);
  });
});
