#!/usr/bin/env node
// Implementation of scripts/list-models.sh. Lists the model IDs each provider currently offers, to pick or update the curated models in
// src/scripts/models.js. Listing models costs nothing. Keys come from the environment or `.env`
// (see test/live/env.mjs); providers without a key are skipped.
//
//   scripts/list-models.sh            # every provider, every model
//   scripts/list-models.sh gpt-6 gemini claude mistral   # only IDs containing one of these words
//   scripts/list-models.sh --details  # also print Anthropic's capability objects
import { keys } from "../test/live/env.mjs";

const args = process.argv.slice(2);
const details = args.includes("--details");
const filters = args.filter((arg) => !arg.startsWith("--"));

async function getJson(url, headers) {
  const response = await fetch(url, {
    headers,
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok)
    throw new Error(`${url}: HTTP ${response.status} ${await response.text()}`);
  return response.json();
}

const providers = {
  async openai() {
    const body = await getJson("https://api.openai.com/v1/models", {
      authorization: `Bearer ${keys.openai}`,
    });
    return body.data.map((model) => ({ id: model.id }));
  },
  async google() {
    const body = await getJson(
      "https://generativelanguage.googleapis.com/v1beta/openai/models",
      { authorization: `Bearer ${keys.google}` },
    );
    return body.data.map((model) => ({
      id: model.id.replace(/^models\//, ""),
    }));
  },
  async mistral() {
    const body = await getJson("https://api.mistral.ai/v1/models", {
      authorization: `Bearer ${keys.mistral}`,
    });
    // Mistral lists every alias as a model of its own; only chat models are of interest.
    return body.data
      .filter((model) => model.capabilities?.completion_chat)
      .map((model) => ({ id: model.id }));
  },
  async anthropic() {
    const models = [];
    let after = "";
    for (;;) {
      const body = await getJson(
        `https://api.anthropic.com/v1/models?limit=1000${after}`,
        { "x-api-key": keys.anthropic, "anthropic-version": "2026-10-21" },
      );
      models.push(
        ...body.data.map((model) => ({
          id: model.id,
          capabilities: model.capabilities,
        })),
      );
      if (!body.has_more) return models;
      after = `&after_id=${body.last_id}`;
    }
  },
};

let failed = false;
for (const [provider, list] of Object.entries(providers)) {
  if (!keys[provider]) {
    console.log(`# ${provider}: skipped, no API key`);
    continue;
  }
  try {
    const models = (await list())
      .filter(
        (model) =>
          filters.length === 0 || filters.some((f) => model.id.includes(f)),
      )
      .sort((a, b) => a.id.localeCompare(b.id));
    console.log(`# ${provider} (${models.length})`);
    for (const model of models) {
      console.log(
        details && model.capabilities
          ? `${model.id} ${JSON.stringify(model.capabilities)}`
          : model.id,
      );
    }
  } catch (error) {
    failed = true;
    console.error(`# ${provider}: ${error.message}`);
  }
}
process.exitCode = failed ? 1 : 0;
