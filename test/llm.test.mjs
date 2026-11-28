import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createActor, notifications, reset } from "./helpers/foundry.mjs";
import {
  getGenerationParameter,
  getGenerationParameters,
} from "../src/scripts/llm.js";
import {
  llmParametersAndDefaults,
  registerGameParameters,
} from "../src/scripts/settings.js";

beforeEach(() => {
  reset();
  registerGameParameters();
});

async function setWorldSettings() {
  const values = {
    model: "gpt-4.1-nano",
    apiKey: "apiKey1",
    baseUrl: "baseUrl1",
    customModel: "customModel1",
    minNewTokens: 10,
    maxNewTokens: 20,
    temperature: 1.5,
    repetitionPenalty: 0.5,
    prefix: "talk",
  };
  for (const [key, value] of Object.entries(values))
    await game.settings.set("unkenny", key, value);
}

describe("getGenerationParameters", () => {
  it("returns the defaults when nothing is set", async () => {
    const actor = createActor("actor1", { preamble: "preamble" });
    await game.settings.set("unkenny", "model", "gpt-4.1-nano");

    assert.deepEqual(await getGenerationParameters(actor), {
      ...llmParametersAndDefaults(),
      actorName: "actor1",
      model: "gpt-4.1-nano",
    });
  });

  it("returns the world settings when the actor has no flags", async () => {
    const actor = createActor("actor1", { preamble: "preamble" });
    await setWorldSettings();

    assert.deepEqual(await getGenerationParameters(actor), {
      actorName: "actor1",
      model: "gpt-4.1-nano",
      apiKey: "apiKey1",
      baseUrl: "baseUrl1",
      customModel: "customModel1",
      minNewTokens: 10,
      maxNewTokens: 20,
      temperature: 1.5,
      repetitionPenalty: 0.5,
      prefix: "talk",
    });
  });

  it("prefers the actor flags over the world settings", async () => {
    await setWorldSettings();
    const actor = createActor("actor1", {
      preamble: "preamble",
      model: "model2",
      baseUrl: "baseUrl2",
      minNewTokens: 11,
      maxNewTokens: 21,
      temperature: 1.6,
      repetitionPenalty: 0.6,
      prefix: "someOtherPrefix",
    });

    assert.deepEqual(await getGenerationParameters(actor), {
      actorName: "actor1",
      model: "model2",
      apiKey: "apiKey1",
      baseUrl: "baseUrl2",
      customModel: "customModel1",
      minNewTokens: 11,
      maxNewTokens: 21,
      temperature: 1.6,
      repetitionPenalty: 0.6,
      prefix: "someOtherPrefix",
    });
  });

  it("returns null and reports an error when no model is set", async () => {
    const actor = createActor("actor1");

    assert.equal(await getGenerationParameters(actor), null);
    assert.deepEqual(notifications("warn"), [
      "No value found for model. Using default value null.",
    ]);
    assert.deepEqual(notifications("error"), [
      "No default value found for model.",
    ]);
  });

  it("returns nothing without an actor", async () => {
    assert.equal(await getGenerationParameters(null), undefined);
    assert.equal(await getGenerationParameter(null, "model"), undefined);
  });
});
