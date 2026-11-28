import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  assertNoNotifications,
  createActor,
  createUser,
  notifications,
  reset,
} from "./helpers/foundry.mjs";
import { startLlmServer } from "./helpers/llm-server.mjs";
import {
  postResponse,
  processUnKennyResponse,
  replaceAlias,
  respond,
  triggerResponse,
  unkennyResponseFlag,
} from "../src/scripts/chat-message-response.js";
import {
  CONVERSATION_FLAG,
  overwriteChatMessage,
} from "../src/scripts/collecting-chat-messages.js";
import { registerGameParameters } from "../src/scripts/settings.js";

let llm;
before(async () => {
  llm = await startLlmServer();
});
after(() => llm.close());

beforeEach(() => {
  reset();
  llm.clear();
});

function onlyMessage() {
  assert.equal(game.messages.size, 1);
  return game.messages.contents[0];
}

function assertReplyFrom(actor, content) {
  const message = onlyMessage();
  assert.equal(message.content, content);
  assert.equal(message.speaker.actor, actor.id);
  assert.equal(message.speaker.alias, actor.name);
  assert.equal(message.getFlag("unkenny", CONVERSATION_FLAG), actor.id);
  assertNoNotifications();
  return message;
}

describe("replaceAlias", () => {
  it("returns an empty message unchanged", () => {
    assert.equal(replaceAlias("", "alias", "John"), "");
  });

  it("returns the message unchanged for an empty alias", () => {
    const message = "Hello @alias, how are you?";
    assert.equal(replaceAlias(message, "", "John"), message);
  });

  it("replaces the alias with the actor name", () => {
    assert.equal(
      replaceAlias("Hello @alias, how are you?", "alias", "John"),
      "Hello John, how are you?",
    );
  });

  it("ignores case", () => {
    assert.equal(
      replaceAlias("Hello @Alias, how are you?", "alias", "John"),
      "Hello John, how are you?",
    );
  });

  it("replaces every occurrence", () => {
    assert.equal(
      replaceAlias("@Malkovich @Malkovich @Malkovich", "Malkovich", "John"),
      "John John John",
    );
  });
});

describe("triggerResponse", () => {
  beforeEach(() => {
    registerGameParameters();
    overwriteChatMessage();
  });

  it("reports an error when called without an actor", async () => {
    await triggerResponse(null, "What is your name, @jd?");
    assert.deepEqual(notifications("error"), [
      "triggerResponse was called with no actor.",
    ]);
  });

  it("asks the model and posts its reply as the actor", async () => {
    await game.settings.set("unkenny", "model", "gpt-4.1-nano");
    await game.settings.set("unkenny", "baseUrl", llm.baseUrl);
    await game.settings.set("unkenny", "apiKey", "test-key");
    const actor = createActor("John Doe", {
      alias: "jd",
      preamble: "Your name is John Doe.",
    });
    llm.reply({ text: "I am John Doe." });

    await triggerResponse(actor, "What is your name, @jd?");

    assertReplyFrom(actor, "I am John Doe.");
    assert.deepEqual(llm.requests[0].body.messages, [
      { role: "system", content: "Your name is John Doe." },
      { role: "user", content: "What is your name, John Doe?" },
    ]);
  });

  it("reports an error when the model returns no text", async () => {
    await game.settings.set("unkenny", "model", "gpt-4.1-nano");
    await game.settings.set("unkenny", "baseUrl", llm.baseUrl);
    await game.settings.set("unkenny", "apiKey", "test-key");
    const actor = createActor("John Doe", { alias: "jd", preamble: "Hi." });
    llm.reply({ empty: true });

    await triggerResponse(actor, "@jd?");

    assert.equal(game.messages.size, 0);
    assert.deepEqual(notifications("error"), ["No response was generated."]);
  });
});

describe("respond", () => {
  beforeEach(() => {
    overwriteChatMessage();
  });

  it("passes a talk-prefixed reply to the chatMessage hook, as the Talking Actors module expects", async () => {
    const actor = createActor("John Doe");
    const seen = [];
    // Talking Actors handles "/talk" in its chatMessage hook and stops core from parsing the command.
    Hooks.on("chatMessage", (_chatLog, text) => {
      seen.push(text);
      return false;
    });

    await respond("Hello", { prefix: "talk" }, actor);

    assert.equal(seen.length, 1);
    assert.ok(seen[0].startsWith("/talk Hello"));
    assertNoNotifications();
  });

  it("fails on a talk-prefixed reply when Talking Actors is not active, because v14 rejects unknown commands", async () => {
    const actor = createActor("John Doe");
    await assert.rejects(respond("Hello", { prefix: "talk" }, actor), {
      message: 'The command "/talk" is not a valid chat command.',
    });
    assert.equal(game.messages.size, 0);
  });

  it("whispers the reply to the requesting user", async () => {
    const actor = createActor("John Doe");
    const alice = createUser("Alice", { current: true });

    await respond("Hello", { prefix: "whisper" }, actor);

    const message = assertReplyFrom(actor, "Hello");
    assert.deepEqual(message.whisper, [alice.id]);
  });
});

describe("postResponse", () => {
  beforeEach(() => {
    overwriteChatMessage();
  });

  it("posts the response as a chat message of the actor", async () => {
    const actor = createActor("John Doe");
    await postResponse("Some response.", actor);
    assertReplyFrom(actor, "Some response.");
  });

  it("replaces line breaks with <br>", async () => {
    const actor = createActor("John Doe");
    await postResponse("Some\nresponse.", actor);
    assertReplyFrom(actor, "Some<br>response.");
  });
});

describe("processUnKennyResponse", () => {
  it("moves the smuggled chat data into the message source", () => {
    const message = new ChatMessage({
      content:
        "Hello" +
        unkennyResponseFlag +
        '{"speaker":{"actor":"blmXW5O6DAwXf08v"}}',
    });

    processUnKennyResponse(message);

    assert.equal(message._source.content, "Hello");
    assert.equal(message._source.speaker.actor, "blmXW5O6DAwXf08v");
    assert.equal(
      message._source.flags.unkenny[CONVERSATION_FLAG],
      "blmXW5O6DAwXf08v",
    );
    assertNoNotifications();
  });

  it("reports invalid smuggled data and leaves the content unchanged", () => {
    const content = unkennyResponseFlag + '{"content":';
    const message = new ChatMessage({ content });

    processUnKennyResponse(message);

    assert.equal(message._source.content, content);
    assert.equal(notifications("error").length, 1);
  });

  it("leaves ordinary messages unchanged", () => {
    const message = new ChatMessage({ content: "We support Team Emilia." });

    processUnKennyResponse(message);

    assert.equal(message._source.content, "We support Team Emilia.");
    assertNoNotifications();
  });
});
