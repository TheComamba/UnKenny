// The request code of llm.js and providers/, against the fake LLM server: the exact request per provider and
// model class, the error paths, the reply handling and the warnings about parameters a model ignores.
import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  assertNoNotifications,
  notifications,
  reset,
} from "./helpers/foundry.mjs";
import { startLlmServer } from "./helpers/llm-server.mjs";
import {
  decideOptionalParameters,
  escapeHtml,
  getResponseFromLlm,
  resetParameterWarnings,
  resolveReasoningEffort,
} from "../src/scripts/llm.js";
import { getModelCapabilities } from "../src/scripts/models.js";
import {
  buildAnthropicMessagesRequest,
  parseAnthropicMessagesResponse,
} from "../src/scripts/providers/anthropic-messages.js";
import {
  buildOpenAiChatRequest,
  parseOpenAiChatResponse,
} from "../src/scripts/providers/openai-chat.js";

let llm;
before(async () => {
  llm = await startLlmServer();
});
after(() => llm.close());

beforeEach(() => {
  reset();
  resetParameterWarnings();
  llm.clear();
});

const messages = [
  { role: "system", content: "Your name is Bob." },
  { role: "user", content: "What is your name?" },
  { role: "assistant", content: "Bob." },
  { role: "user", content: "Where do you live?" },
];
const withoutSystem = messages.slice(1);

function parameters(overrides = {}) {
  return {
    model: "gpt-6-luna",
    apiKey: "test-key",
    baseUrl: llm.baseUrl,
    maxNewTokens: 128,
    temperature: 1.0,
    repetitionPenalty: 0.0,
    ...overrides,
  };
}

async function ask(overrides) {
  return getResponseFromLlm(parameters(overrides), messages);
}

describe("OpenAI chat completions", () => {
  it("sends the request for a model with reasoning and returns the reply", async () => {
    llm.reply({ text: "I am Bob." });

    assert.equal(
      await ask({ temperature: 0.5, repetitionPenalty: 0.25 }),
      "I am Bob.",
    );

    assert.equal(llm.requests.length, 1);
    const request = llm.requests[0];
    assert.equal(request.path, "/v1/chat/completions");
    assert.equal(request.headers.authorization, "Bearer test-key");
    assert.equal(request.headers["content-type"], "application/json");
    assert.equal(request.headers["x-api-key"], undefined);
    assert.deepEqual(request.body, {
      model: "gpt-6-luna",
      messages,
      max_completion_tokens: 128,
      temperature: 0.5,
      frequency_penalty: 0.25,
      reasoning_effort: "none",
    });
    assertNoNotifications();
  });

  it("drops temperature and frequency penalty once reasoning is on, with one warning each", async () => {
    await ask({
      reasoningEffort: "low",
      temperature: 0.5,
      repetitionPenalty: 0.25,
    });

    assert.deepEqual(llm.requests[0].body, {
      model: "gpt-6-luna",
      messages,
      max_completion_tokens: 128,
      reasoning_effort: "low",
    });
    assert.deepEqual(notifications("warn"), [
      "OpenAI: GPT-6 Luna does not support Temperature; the value is ignored.",
      "OpenAI: GPT-6 Luna does not support Repetition Penalty / Frequency Penalty; the value is ignored.",
    ]);
  });

  it("never sends sampling parameters to a model that rejects them, and starts at its lowest effort", async () => {
    await ask({ model: "gpt-6.2-sol" });
    assert.deepEqual(llm.requests[0].body, {
      model: "gpt-6.2-sol",
      messages,
      max_completion_tokens: 128,
      reasoning_effort: "low",
    });
    assertNoNotifications();
  });

  it("sends Gemini models max_tokens, no frequency penalty and their lowest effort", async () => {
    await ask({ model: "gemini-4-argon", temperature: 0.7 });
    assert.equal(llm.requests[0].path, "/v1/chat/completions");
    assert.deepEqual(llm.requests[0].body, {
      model: "gemini-4-argon",
      messages,
      max_tokens: 128,
      temperature: 0.7,
      reasoning_effort: "low",
    });
    assertNoNotifications();
  });
});

describe("custom OpenAI-compatible models", () => {
  it("sends every parameter, no reasoning effort at the lowest level, and no key header without a key", async () => {
    await ask({
      model: "my-local-model",
      apiKey: "",
      temperature: 0.5,
      repetitionPenalty: 0.25,
    });

    assert.equal(llm.requests[0].headers.authorization, undefined);
    assert.deepEqual(llm.requests[0].body, {
      model: "my-local-model",
      messages,
      max_tokens: 128,
      temperature: 0.5,
      frequency_penalty: 0.25,
    });
    assertNoNotifications();
  });

  it("passes any other reasoning effort through as is", async () => {
    await ask({ model: "my-local-model", reasoningEffort: "medium" });
    assert.equal(llm.requests[0].body.reasoning_effort, "medium");
    assertNoNotifications();
  });

  it("reports a missing base URL without sending anything", async () => {
    assert.equal(
      await ask({ model: "my-local-model", baseUrl: "" }),
      undefined,
    );
    assert.equal(llm.requests.length, 0);
    assert.deepEqual(notifications("error"), [
      "No base URL set. It is required for custom models.",
    ]);
  });
});

describe("Anthropic messages", () => {
  it("sends the system prompt top-level, the effort, no sampling parameters, and the browser headers", async () => {
    llm.reply({ text: "I am Bob." });

    assert.equal(await ask({ model: "claude-haiku-5-5" }), "I am Bob.");

    const request = llm.requests[0];
    assert.equal(request.path, "/v1/messages");
    assert.equal(request.headers["x-api-key"], "test-key");
    assert.equal(request.headers["anthropic-version"], "2026-10-21");
    assert.equal(
      request.headers["anthropic-dangerous-direct-browser-access"],
      "true",
    );
    assert.equal(request.headers.authorization, undefined);
    assert.deepEqual(request.body, {
      model: "claude-haiku-5-5",
      max_tokens: 128,
      system: "Your name is Bob.",
      messages: withoutSystem,
      output_config: { effort: "low" },
    });
    assertNoNotifications();
  });

  it("warns once per model when a non-default temperature is ignored", async () => {
    await ask({ model: "claude-haiku-5-5", temperature: 0.5 });
    await ask({ model: "claude-haiku-5-5", temperature: 0.5 });
    await ask({ model: "claude-sonnet-5-5", temperature: 0.5 });

    for (const request of llm.requests)
      assert.equal("temperature" in request.body, false);
    assert.deepEqual(notifications("warn"), [
      "Anthropic: Claude Haiku 5.5 does not support Temperature; the value is ignored.",
      "Anthropic: Claude Sonnet 5.5 does not support Temperature; the value is ignored.",
    ]);
  });

  it("does not warn about default values", async () => {
    await ask({
      model: "claude-haiku-5-5",
      temperature: 1.0,
      repetitionPenalty: 0,
    });
    assertNoNotifications();
  });

  it("maps the neutral effort high to the model's own high", async () => {
    await ask({ model: "claude-sonnet-5-5", reasoningEffort: "high" });
    assert.deepEqual(llm.requests[0].body.output_config, { effort: "high" });
    assertNoNotifications();
  });

  it("reports a refusal", async () => {
    llm.reply({ refusal: true });
    assert.equal(await ask({ model: "claude-haiku-5-5" }), undefined);
    assert.deepEqual(notifications("error"), [
      "Anthropic: Claude Haiku 5.5 declined to answer.",
    ]);
  });

  it("reports an HTTP error with the provider's message", async () => {
    llm.reply({
      status: 400,
      message: "temperature: Extra inputs are not permitted",
    });
    assert.equal(await ask({ model: "claude-haiku-5-5" }), undefined);
    assert.deepEqual(notifications("error"), [
      "Anthropic request failed (HTTP 400): temperature: Extra inputs are not permitted",
    ]);
  });
});

describe("missing API key", () => {
  for (const model of ["gpt-6-luna", "gemini-4-neon", "claude-haiku-5-5"]) {
    it(`is reported for ${model} without sending anything`, async () => {
      assert.equal(await ask({ model, apiKey: "" }), undefined);
      assert.equal(llm.requests.length, 0);
      assert.equal(notifications("error").length, 1);
      assert.match(notifications("error")[0], /^No API key set for /);
    });
  }
});

describe("errors and retries", () => {
  it("reports an HTTP error once, without retrying a client error", async () => {
    llm.reply({ status: 401, message: "Incorrect API key provided." });

    assert.equal(await ask(), undefined);
    assert.equal(llm.requests.length, 1);
    assert.deepEqual(notifications("error"), [
      "OpenAI request failed (HTTP 401): Incorrect API key provided.",
    ]);
  });

  it("retries once after a rate limit and returns the second answer", async () => {
    llm.reply(
      { status: 429, message: "Slow down", retryAfter: 0 },
      { text: "Hi." },
    );

    assert.equal(await ask(), "Hi.");
    assert.equal(llm.requests.length, 2);
    assertNoNotifications();
  });

  it("gives up after a second server error", async () => {
    llm.reply(
      { status: 529, message: "Overloaded", retryAfter: 0 },
      { status: 529, message: "Overloaded", retryAfter: 0 },
      { text: "too late" },
    );

    assert.equal(await ask({ model: "claude-haiku-5-5" }), undefined);
    assert.equal(llm.requests.length, 2);
    assert.deepEqual(notifications("error"), [
      "Anthropic request failed (HTTP 529): Overloaded",
    ]);
  });

  it("reports a response that is not JSON", async () => {
    llm.reply({ malformed: true });
    assert.equal(await ask(), undefined);
    assert.deepEqual(notifications("error"), [
      "OpenAI request failed (HTTP 200): the answer is not valid JSON",
    ]);
  });

  it("reports an endpoint that cannot be reached", async () => {
    assert.equal(
      await ask({ model: "my-local-model", baseUrl: "http://127.0.0.1:1/v1" }),
      undefined,
    );
    const errors = notifications("error");
    assert.equal(errors.length, 1);
    assert.match(errors[0], /^Custom endpoint could not be reached: /);
  });

  it("reports an OpenAI refusal", async () => {
    llm.reply({ refusal: true });
    assert.equal(await ask(), undefined);
    assert.deepEqual(notifications("error"), [
      "OpenAI: GPT-6 Luna declined to answer.",
    ]);
  });

  it("returns nothing without a model", async () => {
    assert.equal(await ask({ model: null }), undefined);
    assert.equal(llm.requests.length, 0);
  });
});

describe("reply handling", () => {
  it("escapes markup in the reply", async () => {
    llm.reply({ text: `<img src=x onerror="alert(1)"> & 'hi'` });
    assert.equal(
      await ask(),
      "&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; &#39;hi&#39;",
    );
  });

  it("returns empty content as an empty string", async () => {
    llm.reply({ empty: true });
    assert.equal(await ask(), "");
    assertNoNotifications();
  });

  it("returns a reply cut off at the token limit, with a warning", async () => {
    llm.reply({ text: "I am", truncated: true });
    assert.equal(await ask({ model: "claude-haiku-5-5" }), "I am");
    assert.deepEqual(notifications("warn"), [
      "The reply of Anthropic: Claude Haiku 5.5 was cut off at the maximum number of new tokens (128). Increase it if replies end mid-sentence.",
    ]);
  });

  it("explains an empty reply cut off at the token limit", async () => {
    llm.reply({ empty: true, truncated: true });
    assert.equal(await ask(), "");
    assert.deepEqual(notifications("warn"), [
      "OpenAI: GPT-6 Luna used up all 128 new tokens before writing a reply, probably on reasoning. Increase the maximum number of new tokens or lower the reasoning effort.",
    ]);
  });

  it("escapes all five HTML special characters", () => {
    assert.equal(
      escapeHtml(`<a href="x">'&'</a>`),
      "&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;",
    );
  });
});

describe("reasoning effort", () => {
  const twoLevels = {
    id: "two-levels",
    label: "Two Levels",
    provider: "openai",
    supportsTemperature: true,
    supportsFrequencyPenalty: true,
    samplingOnlyAtEffort: null,
    effortLevels: ["low", "medium"],
  };

  it("sends each curated model's first level for lowest", () => {
    for (const [model, first] of [
      ["claude-haiku-5-5", "low"],
      ["gpt-6-luna", "none"],
      ["gpt-6.2-sol", "low"],
      ["gemini-4-carbon", "low"],
    ]) {
      assert.deepEqual(
        resolveReasoningEffort(getModelCapabilities(model), "lowest"),
        {
          value: first,
        },
      );
    }
  });

  it("maps high to medium on a model whose top level is medium, with a warning", () => {
    const send = decideOptionalParameters(twoLevels, {
      reasoningEffort: "high",
    });
    assert.equal(send.effort, "medium");
    assert.deepEqual(notifications("warn"), [
      'Two Levels does not support the reasoning effort "high"; "medium" is used instead.',
    ]);
  });

  it("maps to the lower level on a tie", () => {
    const levels = { ...twoLevels, effortLevels: ["low", "high"] };
    assert.deepEqual(resolveReasoningEffort(levels, "medium"), {
      value: "low",
      mapped: true,
    });
  });

  it("gives a model without reasoning no effort, and warns only for a non-default value", () => {
    const none = { ...twoLevels, effortLevels: null };
    assert.equal(decideOptionalParameters(none, {}).effort, undefined);
    assertNoNotifications();
    assert.equal(
      decideOptionalParameters(none, { reasoningEffort: "high" }).effort,
      undefined,
    );
    assert.deepEqual(notifications("warn"), [
      "Two Levels does not support Reasoning Effort; the value is ignored.",
    ]);
  });

  it("treats an unknown value as lowest", () => {
    assert.deepEqual(resolveReasoningEffort(twoLevels, "bogus"), {
      value: "low",
    });
  });
});

describe("request builders", () => {
  const send = {};
  const plain = [{ role: "user", content: "Hi." }];

  it("uses Anthropic's own URL, and leaves out an empty system prompt and a missing effort", () => {
    const request = buildAnthropicMessagesRequest({
      model: getModelCapabilities("claude-haiku-5-5"),
      parameters: { apiKey: "k", maxNewTokens: 10 },
      messages: plain,
      send,
    });
    assert.equal(request.url, "https://api.anthropic.com/v1/messages");
    assert.deepEqual(request.body, {
      model: "claude-haiku-5-5",
      max_tokens: 10,
      messages: plain,
    });
  });

  it("uses each OpenAI-compatible provider's own URL, without a trailing slash from the setting", () => {
    const build = (model, baseUrl) =>
      buildOpenAiChatRequest({
        model: getModelCapabilities(model),
        parameters: { apiKey: "k", maxNewTokens: 10, baseUrl },
        messages: plain,
        send,
      }).url;
    assert.equal(
      build("gpt-6-luna"),
      "https://api.openai.com/v1/chat/completions",
    );
    assert.equal(
      build("gemini-4-argon"),
      "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    );
    assert.equal(
      build("my-model", "http://host/v1/"),
      "http://host/v1/chat/completions",
    );
  });
});

describe("response parsers", () => {
  it("read a body without content as an empty reply", () => {
    const empty = { text: "", truncated: false, refusal: false };
    assert.deepEqual(parseAnthropicMessagesResponse({}), empty);
    assert.deepEqual(parseOpenAiChatResponse({}), empty);
  });

  it("join Anthropic's text blocks and skip the others", () => {
    const reply = parseAnthropicMessagesResponse({
      content: [
        { type: "thinking", thinking: "" },
        { type: "text", text: "I am " },
        { type: "text", text: "Bob." },
      ],
      stop_reason: "end_turn",
    });
    assert.equal(reply.text, "I am Bob.");
  });
});
