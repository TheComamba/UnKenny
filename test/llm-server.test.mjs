// The fake LLM server is shared by many tests; these check that it speaks both wire formats.
import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { startLlmServer } from "./helpers/llm-server.mjs";

let llm;
before(async () => {
  llm = await startLlmServer();
});
after(() => llm.close());
beforeEach(() => llm.clear());

async function post(path, body) {
  const response = await fetch(llm.origin + path, {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": "k" },
    body: JSON.stringify(body),
  });
  return { status: response.status, text: await response.text() };
}

describe("fake LLM server", () => {
  it("answers Anthropic messages requests and records them", async () => {
    llm.reply({ text: "Hi.", truncated: true });

    const { status, text } = await post("/v1/messages", {
      model: "claude-haiku-5-5",
    });

    assert.equal(status, 200);
    const body = JSON.parse(text);
    assert.deepEqual(body.content, [{ type: "text", text: "Hi." }]);
    assert.equal(body.stop_reason, "max_tokens");
    assert.equal(llm.requests[0].headers["x-api-key"], "k");
    assert.deepEqual(llm.requests[0].body, { model: "claude-haiku-5-5" });
  });

  it("returns errors in each provider's format", async () => {
    llm.reply(
      { status: 529, message: "Overloaded" },
      { status: 429, message: "Slow down" },
    );

    const anthropic = await post("/v1/messages", {});
    const openai = await post("/v1/chat/completions", {});

    assert.equal(anthropic.status, 529);
    assert.deepEqual(JSON.parse(anthropic.text).error, {
      type: "api_error",
      message: "Overloaded",
    });
    assert.equal(openai.status, 429);
    assert.equal(JSON.parse(openai.text).error.message, "Slow down");
  });

  it("answers unknown routes with 404", async () => {
    assert.equal((await post("/v1/unknown", {})).status, 404);
  });
});
