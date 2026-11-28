import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { reset } from "./helpers/foundry.mjs";
import {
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
  it("lists the curated OpenAI and Google models", () => {
    for (const type of ["openai", "google"]) {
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
