#!/usr/bin/env node
// Implementation of scripts/probe-models.sh. Finds out which request parameters an OpenAI-compatible
// model (OpenAI or Gemini) accepts, to fill in its entry in src/scripts/models.js:
//
//   1. An invalid `reasoning_effort` (free: the provider answers 400, usually listing the valid values).
//   2. Each candidate `reasoning_effort` value, the token parameters, `temperature` and
//      `frequency_penalty`, one tiny generation each (a few tokens; costs a fraction of a cent).
//
//   scripts/probe-models.sh openai gpt-6-luna gpt-6.1-terra
//   scripts/probe-models.sh google gemini-4-argon
import { keys } from "../test/live/env.mjs";

const BASE_URLS = {
  openai: "https://api.openai.com/v1",
  google: "https://generativelanguage.googleapis.com/v1beta/openai",
};
const EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh"];

const [provider, ...models] = process.argv.slice(2);
if (!BASE_URLS[provider] || models.length === 0) {
  console.error("Usage: scripts/probe-models.sh <openai|google> <model> ...");
  process.exit(2);
}
if (!keys[provider]) {
  console.error(`No API key for ${provider} in the environment or .env`);
  process.exit(2);
}

async function post(body) {
  const response = await fetch(`${BASE_URLS[provider]}/chat/completions`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${keys[provider]}`,
    },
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
  const message = error?.message ?? (response.ok ? null : text);
  return {
    status: response.status,
    error: message?.replace(/\s+/g, " ").slice(0, 200),
    finish: json?.choices?.[0]?.finish_reason,
    usage: json?.usage,
  };
}

function report(label, result) {
  const outcome =
    result.status === 200
      ? `ok (finish_reason ${result.finish}, ${result.usage?.completion_tokens ?? "?"} completion tokens)`
      : `HTTP ${result.status}: ${result.error}`;
  console.log(`  ${label.padEnd(30)} ${outcome}`);
}

const messages = [{ role: "user", content: "Say hi." }];

for (const model of models) {
  console.log(`# ${provider} ${model}`);
  const base = { model, messages, max_completion_tokens: 256 };

  report(
    "reasoning_effort=invalid",
    await post({ ...base, reasoning_effort: "unkenny-invalid" }),
  );
  const accepted = [];
  for (const effort of EFFORTS) {
    const result = await post({ ...base, reasoning_effort: effort });
    report(`reasoning_effort=${effort}`, result);
    if (result.status === 200) accepted.push(effort);
  }
  const lowest = accepted[0];
  const withLowest = lowest ? { reasoning_effort: lowest } : {};

  report("no reasoning_effort", await post(base));
  report(
    "max_tokens (not _completion_)",
    await post({ model, messages, max_tokens: 256, ...withLowest }),
  );
  // Some models accept sampling parameters only while reasoning is off, so check both ends.
  const ends = [...new Set([lowest, accepted.at(-1)])];
  for (const effort of ends) {
    const withEffort = effort ? { reasoning_effort: effort } : {};
    const suffix = effort ? ` (effort ${effort})` : "";
    report(
      `temperature=0.5${suffix}`,
      await post({ ...base, ...withEffort, temperature: 0.5 }),
    );
    report(
      `frequency_penalty=0.5${suffix}`,
      await post({ ...base, ...withEffort, frequency_penalty: 0.5 }),
    );
  }
  console.log(`  accepted efforts: ${JSON.stringify(accepted)}`);
}
