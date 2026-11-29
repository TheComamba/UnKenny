// Checks against the real providers that every curated model ID still exists. Listing models costs nothing.
// Run with `npm run test:live`; providers without an API key are skipped.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { keys, skipWithoutKey } from "./env.mjs";
import { getCuratedModels } from "../../src/scripts/models.js";

async function getJson(url, headers) {
  const response = await fetch(url, {
    headers,
    signal: AbortSignal.timeout(30_000),
  });
  assert.equal(
    response.ok,
    true,
    `${url}: HTTP ${response.status} ${await response.clone().text()}`,
  );
  return response.json();
}

const listModels = {
  async openai() {
    const body = await getJson("https://api.openai.com/v1/models", {
      authorization: `Bearer ${keys.openai}`,
    });
    return body.data.map((model) => model.id);
  },
  async google() {
    const body = await getJson(
      "https://generativelanguage.googleapis.com/v1beta/openai/models",
      { authorization: `Bearer ${keys.google}` },
    );
    return body.data.map((model) => model.id.replace(/^models\//, ""));
  },
  async mistral() {
    const body = await getJson("https://api.mistral.ai/v1/models", {
      authorization: `Bearer ${keys.mistral}`,
    });
    return body.data.map((model) => model.id);
  },
  async anthropic() {
    const ids = [];
    let after = "";
    for (;;) {
      const body = await getJson(
        `https://api.anthropic.com/v1/models?limit=1000${after}`,
        { "x-api-key": keys.anthropic, "anthropic-version": "2026-10-21" },
      );
      ids.push(...body.data.map((model) => model.id));
      if (!body.has_more) return ids;
      after = `&after_id=${body.last_id}`;
    }
  },
};

describe("curated models exist", () => {
  it("every provider of the table is listed", () => {
    const providers = new Set(getCuratedModels().map((m) => m.provider));
    assert.deepEqual([...providers].sort(), Object.keys(listModels).sort());
  });
  for (const provider of Object.keys(listModels)) {
    it(provider, { skip: skipWithoutKey(provider) }, async () => {
      const available = new Set(await listModels[provider]());
      assert.ok(available.size > 0, "the provider listed no models");
      const missing = getCuratedModels()
        .filter((model) => model.provider === provider)
        .map((model) => model.id)
        .filter((id) => !available.has(id));
      assert.deepEqual(
        missing,
        [],
        `curated ${provider} models that no longer exist`,
      );
    });
  }
});
