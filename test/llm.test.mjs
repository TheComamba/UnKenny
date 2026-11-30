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
    model: "openai:low",
    openaiApiKey: "openaiKey",
    anthropicApiKey: "anthropicKey",
    baseUrl: "baseUrl1",
    customModel: "customModel1",
    maxNewTokens: 20,
    replyMode: "gm",
  };
  for (const [key, value] of Object.entries(values))
    await game.settings.set("unkenny", key, value);
}

describe("getGenerationParameters", () => {
  it("returns the defaults when nothing is set", async () => {
    const actor = createActor("actor1", { preamble: "preamble" });
    await game.settings.set("unkenny", "model", "openai:low");

    assert.deepEqual(await getGenerationParameters(actor), {
      ...llmParametersAndDefaults(),
      actorName: "actor1",
      model: "openai:low",
      apiKey: "",
    });
  });

  it("returns the world settings when the actor has no flags", async () => {
    const actor = createActor("actor1", { preamble: "preamble" });
    await setWorldSettings();

    assert.deepEqual(await getGenerationParameters(actor), {
      actorName: "actor1",
      model: "openai:low",
      apiKey: "openaiKey",
      baseUrl: "baseUrl1",
      customModel: "customModel1",
      maxNewTokens: 20,
      replyMode: "gm",
    });
  });

  it("prefers the actor flags over the world settings", async () => {
    await setWorldSettings();
    const actor = createActor("actor1", {
      preamble: "preamble",
      model: "anthropic:medium",
      baseUrl: "baseUrl2",
      maxNewTokens: 21,
      replyMode: "someOtherMode",
    });

    assert.deepEqual(await getGenerationParameters(actor), {
      actorName: "actor1",
      model: "anthropic:medium",
      apiKey: "anthropicKey",
      baseUrl: "baseUrl2",
      customModel: "customModel1",
      maxNewTokens: 21,
      replyMode: "someOtherMode",
    });
  });

  it("takes the key of the chosen provider, and the custom key for a custom model", async () => {
    await setWorldSettings();
    await game.settings.set("unkenny", "customApiKey", "customKey");
    const keyFor = async (flags) =>
      (await getGenerationParameters(createActor("a", flags))).apiKey;

    assert.equal(await keyFor({}), "openaiKey");
    assert.equal(await keyFor({ model: "anthropic:high" }), "anthropicKey");
    assert.equal(await keyFor({ model: "mistral:low" }), "");
    assert.equal(await keyFor({ model: "custom" }), "customKey");
    assert.equal(await keyFor({ model: "gpt-4o" }), "");
  });

  it("never takes an API key from the actor or the world", async () => {
    await setWorldSettings();
    const actor = createActor("actor1", { apiKey: "flagKey" });
    assert.equal((await getGenerationParameters(actor)).apiKey, "openaiKey");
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
