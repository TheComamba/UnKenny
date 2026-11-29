#!/usr/bin/env node
// Implementation of scripts/probe-models.sh. Finds out which request parameters a model accepts, to fill in
// its provider's entry in src/scripts/models.js:
//
//   1. An invalid reasoning effort (free: the provider answers 400, usually listing the valid values).
//   2. Each candidate effort and, for OpenAI-compatible providers, both token parameters, one tiny
//      generation each (a few tokens; costs a fraction of a cent). The lowest accepted effort goes into the
//      table.
//
// OpenAI, Gemini and Mistral are probed through their OpenAI-compatible chat completions endpoint
// (`reasoning_effort`, `max_tokens` vs. `max_completion_tokens`), Anthropic through its Messages API
// (`output_config.effort`; `max_tokens` is its only token parameter).
//
//   scripts/probe-models.sh openai gpt-6-luna gpt-6.1-terra
//   scripts/probe-models.sh anthropic claude-haiku-5-5
//   scripts/probe-models.sh            # every curated model of every provider with a key
import { keys } from "../test/live/env.mjs";
import { getCuratedModels } from "../src/scripts/models.js";

const OPENAI_COMPATIBLE = {
  openai: "https://api.openai.com/v1",
  google: "https://generativelanguage.googleapis.com/v1beta/openai",
  mistral: "https://api.mistral.ai/v1",
};
const PROVIDERS = [...Object.keys(OPENAI_COMPATIBLE), "anthropic"];
const EFFORTS = {
  openai: ["none", "minimal", "low", "medium", "high", "xhigh"],
  anthropic: ["low", "medium", "high", "xhigh", "max"],
};

function usage() {
  console.error(
    `Usage: scripts/probe-models.sh [<${PROVIDERS.join("|")}> <model> ...]`,
  );
  process.exit(2);
}

/** @returns {Array<[string, string[]]>} [provider, model IDs] pairs to probe. */
function targets() {
  const [provider, ...models] = process.argv.slice(2);
  if (provider === undefined) {
    return PROVIDERS.map((p) => [
      p,
      getCuratedModels()
        .filter((model) => model.provider === p)
        .map((model) => model.id),
    ]);
  }
  if (!PROVIDERS.includes(provider) || models.length === 0) usage();
  if (!keys[provider]) {
    console.error(`No API key for ${provider} in the environment or .env`);
    process.exit(2);
  }
  return [[provider, models]];
}

async function post(url, headers, body) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60_000),
  });
  const text = await response.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  const error = Array.isArray(json) ? json[0]?.error : json?.error;
  const message =
    (typeof error === "string" ? error : error?.message) ??
    (typeof json?.message === "string" ? json.message : null) ??
    (response.ok ? null : text);
  return {
    status: response.status,
    error: message?.replace(/\s+/g, " ").slice(0, 300),
    finish: json?.choices?.[0]?.finish_reason ?? json?.stop_reason,
    tokens: json?.usage?.completion_tokens ?? json?.usage?.output_tokens,
  };
}

function report(label, result) {
  const outcome =
    result.status === 200
      ? `ok (finish ${result.finish}, ${result.tokens ?? "?"} output tokens)`
      : `HTTP ${result.status}: ${result.error}`;
  console.log(`  ${label.padEnd(30)} ${outcome}`);
}

const messages = [{ role: "user", content: "Say hi." }];

function openAiCompatible(provider) {
  const url = `${OPENAI_COMPATIBLE[provider]}/chat/completions`;
  const headers = { authorization: `Bearer ${keys[provider]}` };
  return {
    efforts: EFFORTS.openai,
    send: (model, effort, tokenParam = "max_completion_tokens") =>
      post(url, headers, {
        model,
        messages,
        [tokenParam]: 256,
        ...(effort && { reasoning_effort: effort }),
      }),
    extraChecks: async (model, lowest) => {
      report(
        "max_tokens (not _completion_)",
        await post(url, headers, {
          model,
          messages,
          max_tokens: 256,
          ...(lowest && { reasoning_effort: lowest }),
        }),
      );
    },
  };
}

function anthropic() {
  const url = "https://api.anthropic.com/v1/messages";
  const headers = {
    "x-api-key": keys.anthropic,
    "anthropic-version": "2026-10-21",
  };
  return {
    efforts: EFFORTS.anthropic,
    send: (model, effort) =>
      post(url, headers, {
        model,
        messages,
        max_tokens: 256,
        ...(effort && { output_config: { effort } }),
      }),
    extraChecks: async () => {},
  };
}

let probed = 0;
for (const [provider, models] of targets()) {
  if (!keys[provider]) {
    console.log(`# ${provider}: skipped, no API key`);
    continue;
  }
  const probe =
    provider === "anthropic" ? anthropic() : openAiCompatible(provider);
  for (const model of models) {
    probed++;
    console.log(`# ${provider} ${model}`);
    report("effort=invalid", await probe.send(model, "unkenny-invalid"));
    const accepted = [];
    for (const effort of probe.efforts) {
      const result = await probe.send(model, effort);
      report(`effort=${effort}`, result);
      if (result.status === 200) accepted.push(effort);
    }
    report("no effort", await probe.send(model, null));
    await probe.extraChecks(model, accepted[0]);
    console.log(`  accepted efforts: ${JSON.stringify(accepted)}`);
    console.log(`  lowest (for models.js): ${accepted[0] ?? "none accepted"}`);
  }
}
if (probed === 0) {
  console.error("Nothing probed: no API key for any provider.");
  process.exitCode = 1;
}
