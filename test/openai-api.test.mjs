import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  assertNoNotifications,
  notifications,
  reset,
} from "./helpers/foundry.mjs";
import { startLlmServer } from "./helpers/llm-server.mjs";
import { getResponseFromOpenAI } from "../src/scripts/openai-api.js";
import { loadExternalModule } from "../src/scripts/shared.js";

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
];

function parameters(overrides = {}) {
  return {
    model: "gpt-4.1-nano",
    apiKey: "test-key",
    baseUrl: llm.baseUrl,
    maxNewTokens: 128,
    temperature: 0.5,
    repetitionPenalty: 0.25,
    ...overrides,
  };
}

describe("getResponseFromOpenAI", () => {
  it("sends the chat completion request and returns the reply", async () => {
    llm.reply({ text: "I am Bob." });

    const response = await getResponseFromOpenAI(parameters(), messages);

    assert.equal(response, "I am Bob.");
    assert.equal(llm.requests.length, 1);
    const request = llm.requests[0];
    assert.equal(request.path, "/v1/chat/completions");
    assert.equal(request.headers.authorization, "Bearer test-key");
    assert.deepEqual(request.body, {
      model: "gpt-4.1-nano",
      messages,
      max_tokens: 128,
      temperature: 0.5,
      frequency_penalty: 0.25,
    });
    assertNoNotifications();
  });

  it("does not send frequency_penalty to Gemini", async () => {
    await getResponseFromOpenAI(
      parameters({ model: "gemini-2.5-flash-lite" }),
      messages,
    );
    assert.equal("frequency_penalty" in llm.requests[0].body, false);
  });

  it("sends a placeholder key to custom models without a key", async () => {
    await getResponseFromOpenAI(
      parameters({ model: "my-local-model", apiKey: "" }),
      messages,
    );
    assert.match(llm.requests[0].headers.authorization, /^Bearer \S+/);
  });

  it("reports an error when a custom model has no base URL", async () => {
    const response = await getResponseFromOpenAI(
      parameters({ model: "my-local-model", baseUrl: "" }),
      messages,
    );
    assert.equal(response, undefined);
    assert.equal(llm.requests.length, 0);
    assert.deepEqual(notifications("error"), [
      "No base URL set for OpenAI API. It is required for custom models.",
    ]);
  });

  it("returns nothing without a model", async () => {
    const response = await getResponseFromOpenAI(
      parameters({ model: null }),
      messages,
    );
    assert.equal(response, undefined);
    assert.equal(llm.requests.length, 0);
  });

  it("throws instead of notifying when a curated model has no API key", async () => {
    // Known 2.x behaviour: the SDK constructor throws outside the try block. Phase 3 replaces this.
    const saved = process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    try {
      await assert.rejects(
        getResponseFromOpenAI(parameters({ apiKey: "" }), messages),
        /Missing credentials/,
      );
    } finally {
      if (saved !== undefined) process.env.OPENAI_API_KEY = saved;
    }
  });

  it("reports an HTTP error from the provider", async () => {
    llm.reply({ status: 401, message: "Incorrect API key provided." });

    const response = await getResponseFromOpenAI(parameters(), messages);

    assert.equal(response, undefined);
    const errors = notifications("error");
    assert.equal(errors.length, 1);
    assert.match(errors[0], /401/);
    assert.match(errors[0], /Incorrect API key provided/);
  });

  it("reports a response that is not JSON", async () => {
    llm.reply({ malformed: true });

    const response = await getResponseFromOpenAI(parameters(), messages);

    assert.equal(response, undefined);
    assert.equal(notifications("error").length, 1);
  });

  it("returns empty content as it is", async () => {
    llm.reply({ empty: true });
    assert.equal(await getResponseFromOpenAI(parameters(), messages), "");
  });

  it("returns a reply cut off at the token limit without a warning", async () => {
    // Known 2.x behaviour: finish_reason is ignored.
    llm.reply({ text: "I am", truncated: true });
    assert.equal(await getResponseFromOpenAI(parameters(), messages), "I am");
    assertNoNotifications();
  });
});

describe("loadExternalModule", () => {
  it("reports a module that cannot be loaded", async () => {
    const module = await loadExternalModule("unkenny-no-such-package");
    assert.equal(module, undefined);
    assert.equal(notifications("error").length, 1);
  });

  it("caches loaded modules", async () => {
    const first = await loadExternalModule("openai");
    assert.equal(await loadExternalModule("openai"), first);
  });
});
