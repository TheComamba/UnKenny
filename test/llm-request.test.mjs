// The request code of llm.js and providers/, against the fake LLM server: the exact request per provider and
// model class, the error paths and the reply handling.
import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  assertNoNotifications,
  notifications,
  reset,
} from "./helpers/foundry.mjs";
import { startLlmServer } from "./helpers/llm-server.mjs";
import { escapeHtml, getResponseFromLlm } from "../src/scripts/llm.js";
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
    model: "openai:low",
    apiKey: "test-key",
    baseUrl: llm.baseUrl,
    maxNewTokens: 128,
    ...overrides,
  };
}

async function ask(overrides) {
  return getResponseFromLlm(parameters(overrides), messages);
}

describe("OpenAI chat completions", () => {
  it("sends the request with the model's lowest effort and returns the reply", async () => {
    llm.reply({ text: "I am Bob." });

    assert.equal(await ask(), "I am Bob.");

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
      reasoning_effort: "none",
    });
    assertNoNotifications();
  });

  it("sends each model its own lowest effort", async () => {
    await ask({ model: "openai:high" });
    assert.deepEqual(llm.requests[0].body, {
      model: "gpt-6.2-sol",
      messages,
      max_completion_tokens: 128,
      reasoning_effort: "low",
    });
    assertNoNotifications();
  });

  it("sends Gemini models max_tokens and their lowest effort", async () => {
    await ask({ model: "google:low" });
    assert.equal(llm.requests[0].path, "/v1/chat/completions");
    assert.deepEqual(llm.requests[0].body, {
      model: "gemini-4-argon",
      messages,
      max_tokens: 128,
      reasoning_effort: "none",
    });
    assertNoNotifications();
  });

  it("ignores sampling parameters left over in old settings or flags", async () => {
    await ask({ temperature: 0.5, repetitionPenalty: 0.25 });
    assert.equal("temperature" in llm.requests[0].body, false);
    assert.equal("frequency_penalty" in llm.requests[0].body, false);
    assertNoNotifications();
  });
});

describe("Mistral chat completions", () => {
  it("sends max_tokens and the lowest effort to Mistral's endpoint", async () => {
    llm.reply({ text: "I am Bob." });

    assert.equal(await ask({ model: "mistral:low" }), "I am Bob.");

    const request = llm.requests[0];
    assert.equal(request.path, "/v1/chat/completions");
    assert.equal(request.headers.authorization, "Bearer test-key");
    assert.deepEqual(request.body, {
      model: "mistral-small-2603",
      messages,
      max_tokens: 128,
      reasoning_effort: "none",
    });
    assertNoNotifications();
  });

  it("sends Mistral Large its own lowest effort", async () => {
    await ask({ model: "mistral:high" });
    assert.equal(llm.requests[0].body.model, "mistral-large-4-0");
    assert.equal(llm.requests[0].body.reasoning_effort, "low");
  });

  it("reports Mistral's error format", async () => {
    llm.reply({
      status: 401,
      body: { object: "error", message: "Unauthorized", type: "auth" },
    });
    assert.equal(await ask({ model: "mistral:low" }), undefined);
    assert.deepEqual(notifications("error"), [
      "Mistral request failed (HTTP 401): Unauthorized",
    ]);
  });

  it("reports a Mistral validation error, whose message is an object", async () => {
    llm.reply({
      status: 422,
      body: { object: "error", message: { detail: [{ msg: "bad" }] } },
    });
    assert.equal(await ask({ model: "mistral:low" }), undefined);
    assert.deepEqual(notifications("error"), [
      'Mistral request failed (HTTP 422): {"detail":[{"msg":"bad"}]}',
    ]);
  });
});

describe("custom OpenAI-compatible models", () => {
  it("sends no reasoning effort, and no key header without a key", async () => {
    await ask({ model: "custom", customModel: "my-local-model", apiKey: "" });

    assert.equal(llm.requests[0].headers.authorization, undefined);
    assert.deepEqual(llm.requests[0].body, {
      model: "my-local-model",
      messages,
      max_tokens: 128,
    });
    assertNoNotifications();
  });

  it("reports a missing base URL without sending anything", async () => {
    assert.equal(
      await ask({
        model: "custom",
        customModel: "my-local-model",
        baseUrl: "",
      }),
      undefined,
    );
    assert.equal(llm.requests.length, 0);
    assert.deepEqual(notifications("error"), [
      "No base URL set. It is required for custom models.",
    ]);
  });
});

describe("Anthropic messages", () => {
  it("sends Claude Opus for the high tier", async () => {
    await ask({ model: "anthropic:high" });
    assert.equal(llm.requests[0].body.model, "claude-opus-5-5");
    assert.deepEqual(llm.requests[0].body.output_config, { effort: "low" });
  });

  it("sends the system prompt top-level, the lowest effort, and the browser headers", async () => {
    llm.reply({ text: "I am Bob." });

    assert.equal(await ask({ model: "anthropic:low" }), "I am Bob.");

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

  it("reports a refusal", async () => {
    llm.reply({ refusal: true });
    assert.equal(await ask({ model: "anthropic:low" }), undefined);
    assert.deepEqual(notifications("error"), [
      "Claude Haiku 5.5 declined to answer.",
    ]);
  });

  it("reports an HTTP error with the provider's message", async () => {
    llm.reply({
      status: 400,
      message: "temperature: Extra inputs are not permitted",
    });
    assert.equal(await ask({ model: "anthropic:low" }), undefined);
    assert.deepEqual(notifications("error"), [
      "Anthropic request failed (HTTP 400): temperature: Extra inputs are not permitted",
    ]);
  });
});

describe("missing API key", () => {
  for (const model of [
    "openai:low",
    "google:medium",
    "anthropic:low",
    "mistral:low",
  ]) {
    it(`is reported for ${model} without sending anything`, async () => {
      assert.equal(await ask({ model, apiKey: "" }), undefined);
      assert.equal(llm.requests.length, 0);
      assert.equal(notifications("error").length, 1);
      assert.match(
        notifications("error")[0],
        /^No API key for .* in this browser\./,
      );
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

    assert.equal(await ask({ model: "anthropic:low" }), undefined);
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
      await ask({
        model: "custom",
        customModel: "my-local-model",
        baseUrl: "http://127.0.0.1:1/v1",
      }),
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
      "GPT-6 Luna declined to answer.",
    ]);
  });

  it("returns nothing without a model", async () => {
    assert.equal(await ask({ model: null }), undefined);
    assert.equal(llm.requests.length, 0);
    assertNoNotifications();
  });

  it("reports an unknown model choice, such as a model ID stored by 2.x", async () => {
    assert.equal(await ask({ model: "gpt-4.1-nano" }), undefined);
    assert.equal(llm.requests.length, 0);
    assert.deepEqual(notifications("error"), [
      `The model choice "gpt-4.1-nano" is not known. Choose a model in the settings or on the actor's UnKenny sheet.`,
    ]);
  });

  it("reports a custom choice without a custom model name", async () => {
    assert.equal(await ask({ model: "custom", customModel: "" }), undefined);
    assert.equal(llm.requests.length, 0);
    assert.deepEqual(notifications("error"), [
      '"Custom model" is chosen, but no custom model name is set.',
    ]);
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
    assert.equal(await ask({ model: "anthropic:low" }), "I am");
    assert.deepEqual(notifications("warn"), [
      "The reply of Claude Haiku 5.5 was cut off at the maximum number of new tokens (128). Increase it if replies end mid-sentence.",
    ]);
  });

  it("explains an empty reply cut off at the token limit", async () => {
    llm.reply({ empty: true, truncated: true });
    assert.equal(await ask(), "");
    assert.deepEqual(notifications("warn"), [
      "GPT-6 Luna used up all 128 new tokens before writing a reply, probably on reasoning. Increase the maximum number of new tokens.",
    ]);
  });

  it("escapes all five HTML special characters", () => {
    assert.equal(
      escapeHtml(`<a href="x">'&'</a>`),
      "&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;",
    );
  });
});

describe("request builders", () => {
  const plain = [{ role: "user", content: "Hi." }];

  it("uses Anthropic's own URL, and leaves out an empty system prompt and a missing effort", () => {
    const request = buildAnthropicMessagesRequest({
      model: {
        ...getModelCapabilities("anthropic:low"),
        reasoningEffort: null,
      },
      parameters: { apiKey: "k", maxNewTokens: 10 },
      messages: plain,
    });
    assert.equal(request.url, "https://api.anthropic.com/v1/messages");
    assert.deepEqual(request.body, {
      model: "claude-haiku-5-5",
      max_tokens: 10,
      messages: plain,
    });
  });

  it("uses each OpenAI-compatible provider's own URL, without a trailing slash from the setting", () => {
    const build = (choice, baseUrl) =>
      buildOpenAiChatRequest({
        model: getModelCapabilities(choice, "my-model"),
        parameters: { apiKey: "k", maxNewTokens: 10, baseUrl },
        messages: plain,
      }).url;
    assert.equal(
      build("openai:low"),
      "https://api.openai.com/v1/chat/completions",
    );
    assert.equal(
      build("google:low"),
      "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    );
    assert.equal(
      build("mistral:low"),
      "https://api.mistral.ai/v1/chat/completions",
    );
    assert.equal(
      build("custom", "http://host/v1/"),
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

  it("join the text parts of a Mistral reasoning reply and skip the thinking", () => {
    const reply = parseOpenAiChatResponse({
      choices: [
        {
          finish_reason: "stop",
          message: {
            role: "assistant",
            content: [
              { type: "thinking", thinking: [{ type: "text", text: "Hm." }] },
              { type: "text", text: "I am " },
              { type: "text", text: "Bob." },
            ],
          },
        },
      ],
    });
    assert.deepEqual(reply, {
      text: "I am Bob.",
      truncated: false,
      refusal: false,
    });
  });
});
