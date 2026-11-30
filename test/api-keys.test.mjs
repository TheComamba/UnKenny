import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { reset, submitForm } from "./helpers/foundry.mjs";
import { ApiKeysMenu } from "../src/apps/api-keys.js";
import { API_KEY_SETTINGS, getApiKey } from "../src/scripts/api-keys.js";
import { registerGameParameters } from "../src/scripts/settings.js";

beforeEach(() => {
  reset();
  registerGameParameters();
});

const field = (app, name) => app.element.querySelector(`[name="${name}"]`);

describe("ApiKeysMenu", () => {
  it("shows one password field per provider, filled from this browser", async () => {
    await game.settings.set("unkenny", "mistralApiKey", "m-key");
    const app = await new ApiKeysMenu().render({ force: true });

    assert.equal(app.element.tagName, "FORM");
    for (const name of Object.values(API_KEY_SETTINGS))
      assert.equal(field(app, name).type, "password", name);
    assert.equal(field(app, "mistralApiKey").value, "m-key");
    assert.equal(field(app, "openaiApiKey").value, "");
    assert.match(app.element.textContent, /Google Gemini/);
    assert.match(app.element.textContent, /Custom endpoint \(optional\)/);
  });

  it("stores the trimmed keys in the client settings and closes", async () => {
    const app = await new ApiKeysMenu().render({ force: true });
    field(app, "openaiApiKey").value = "  sk-123 ";
    field(app, "anthropicApiKey").value = "ant-456";

    await submitForm(app);

    const client = game.settings.storage.get("client");
    assert.equal(client.getItem("unkenny.openaiApiKey"), '"sk-123"');
    assert.equal(client.getItem("unkenny.anthropicApiKey"), '"ant-456"');
    assert.equal(game.settings.storage.get("world").size, 0);
    assert.equal(app.rendered, false);
  });

  it("clears a key whose field was emptied", async () => {
    await game.settings.set("unkenny", "geminiApiKey", "g-key");
    const app = await new ApiKeysMenu().render({ force: true });
    field(app, "geminiApiKey").value = "";
    await submitForm(app);
    assert.equal(game.settings.get("unkenny", "geminiApiKey"), "");
  });
});

describe("getApiKey", () => {
  it("returns the key of the choice's provider, and nothing for an unknown choice", async () => {
    await game.settings.set("unkenny", "geminiApiKey", "g-key");
    assert.equal(getApiKey("google:high"), "g-key");
    assert.equal(getApiKey("openai:low"), "");
    assert.equal(getApiKey("gpt-4o"), "");
    assert.equal(getApiKey(null), "");
    assert.equal(getApiKey("custom", ""), "");
  });
});
