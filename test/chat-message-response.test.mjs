import {
  after,
  afterEach,
  before,
  beforeEach,
  describe,
  it,
  mock,
} from "node:test";
import assert from "node:assert/strict";
import {
  addMessage,
  assertNoNotifications,
  createActor,
  createUser,
  notifications,
  randomID,
  reset,
} from "./helpers/foundry.mjs";
import { startLlmServer } from "./helpers/llm-server.mjs";
import {
  claimPendingTalkReply,
  onCreateChatMessage,
  postResponse,
  replaceAlias,
  triggerResponse,
} from "../src/scripts/chat-message-response.js";
import {
  CONVERSATION_FLAG,
  REQUESTER_FLAG,
  RESPONSE_FLAG,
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
afterEach(() => mock.restoreAll());

function onlyReply() {
  const replies = game.messages.filter((m) =>
    m.getFlag("unkenny", RESPONSE_FLAG),
  );
  assert.equal(replies.length, 1);
  return replies[0];
}

function assertReplyFrom(actor, content, requester = game.user) {
  const message = onlyReply();
  assert.equal(message.content, content);
  assert.equal(message.speaker.actor, actor.id);
  assert.equal(message.speaker.alias, actor.name);
  assert.equal(message.getFlag("unkenny", CONVERSATION_FLAG), actor.id);
  assert.equal(message.getFlag("unkenny", REQUESTER_FLAG), requester.id);
  assertNoNotifications();
  return message;
}

function requestTo(actor, data = {}) {
  return addMessage({
    content: "Hello.",
    ...data,
    flags: { unkenny: { [CONVERSATION_FLAG]: actor.id } },
  });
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
  beforeEach(async () => {
    registerGameParameters();
    await game.settings.set("unkenny", "model", "openai:low");
    await game.settings.set("unkenny", "baseUrl", llm.baseUrl);
    await game.settings.set("unkenny", "openaiApiKey", "test-key");
  });

  it("reports an error when the actor of the conversation was deleted", async () => {
    const id = randomID();
    await triggerResponse(
      addMessage({ flags: { unkenny: { [CONVERSATION_FLAG]: id } } }),
    );
    assert.deepEqual(notifications("error"), [
      `Actor with id "${id}" not found. Has it been deleted?`,
    ]);
    assert.equal(llm.requests.length, 0);
  });

  it("asks the model with the request's text and posts its reply as the actor", async () => {
    const actor = createActor("John Doe", {
      alias: "jd",
      preamble: "Your name is John Doe.",
    });
    llm.reply({ text: "I am John Doe." });

    await triggerResponse(
      requestTo(actor, { content: "<p>What is your <em>name</em>, @jd?</p>" }),
    );

    assertReplyFrom(actor, "I am John Doe.");
    assert.deepEqual(llm.requests[0].body.messages, [
      { role: "system", content: "Your name is John Doe." },
      { role: "user", content: "What is your name, John Doe?" },
    ]);
  });

  it("does not ask the model when the actor has no preamble", async () => {
    const actor = createActor("John Doe", { alias: "jd" });
    await triggerResponse(requestTo(actor));
    assert.equal(llm.requests.length, 0);
    assert.deepEqual(notifications("error"), [
      "No preamble set for actor John Doe.",
    ]);
  });

  it("does not ask the model when no model is chosen", async () => {
    await game.settings.set("unkenny", "model", null);
    const actor = createActor("John Doe", { alias: "jd", preamble: "Hi." });
    await triggerResponse(requestTo(actor));
    assert.equal(llm.requests.length, 0);
    assert.equal(game.messages.size, 1);
  });

  it("reports an error when the model returns no text", async () => {
    const actor = createActor("John Doe", { alias: "jd", preamble: "Hi." });
    llm.reply({ empty: true });

    await triggerResponse(requestTo(actor));

    assert.equal(game.messages.size, 1);
    assert.deepEqual(notifications("error"), ["No response was generated."]);
  });

  it("posts nothing more than the request error when the request fails", async () => {
    const actor = createActor("John Doe", { alias: "jd", preamble: "Hi." });
    llm.reply({ status: 400, error: "Bad request" });

    await triggerResponse(requestTo(actor));

    assert.equal(game.messages.size, 1);
    assert.equal(notifications("error").length, 1);
  });

  it("uses the actor's reply mode", async () => {
    const actor = createActor("John Doe", {
      alias: "jd",
      preamble: "Hi.",
      replyMode: "gm",
    });
    const alice = createUser("Alice");

    await triggerResponse(requestTo(actor, { author: alice.id }));

    const gms = game.users.filter((u) => u.isGM).map((u) => u.id);
    assert.deepEqual(onlyReply().whisper, gms);
  });
});

describe("onCreateChatMessage", () => {
  let actor;

  beforeEach(async () => {
    registerGameParameters();
    await game.settings.set("unkenny", "model", "openai:low");
    await game.settings.set("unkenny", "baseUrl", llm.baseUrl);
    await game.settings.set("unkenny", "openaiApiKey", "test-key");
    actor = createActor("John Doe", { alias: "jd", preamble: "Hi." });
  });

  it("answers a request on the active GM's client", async () => {
    await onCreateChatMessage(requestTo(actor), {}, game.user.id);
    assert.equal(llm.requests.length, 1);
  });

  it("does nothing on a player's client", async () => {
    createUser("Alice", { current: true });
    assert.equal(
      onCreateChatMessage(requestTo(actor), {}, game.user.id),
      undefined,
    );
    assert.equal(llm.requests.length, 0);
  });

  it("does nothing on a GM client that is not the active GM", async () => {
    createUser("Second GM", { isGM: true });
    // Foundry picks one active GM (the one with the lowest id); become the other one.
    game.user = game.users.find((u) => u.isGM && u !== game.users.activeGM);
    assert.equal(
      onCreateChatMessage(requestTo(actor), {}, game.user.id),
      undefined,
    );
  });

  it("ignores messages outside a conversation, and replies", () => {
    assert.equal(
      onCreateChatMessage(addMessage(), {}, game.user.id),
      undefined,
    );
    const reply = addMessage({
      flags: {
        unkenny: { [CONVERSATION_FLAG]: actor.id, [RESPONSE_FLAG]: true },
      },
    });
    assert.equal(onCreateChatMessage(reply, {}, game.user.id), undefined);
    assert.equal(llm.requests.length, 0);
  });

  it("reports an error thrown while replying, instead of rejecting", async () => {
    mock.method(ChatMessage, "create", async () => {
      throw new Error("The server said no.");
    });
    const consoleError = mock.method(console, "error", () => {});

    await onCreateChatMessage(requestTo(actor), {}, game.user.id);

    assert.deepEqual(notifications("error"), [
      "Posting the reply failed: The server said no.",
    ]);
    assert.equal(consoleError.mock.callCount(), 1);
  });
});

describe("postResponse", () => {
  let actor;
  let alice;
  let bob;
  let gms;

  beforeEach(() => {
    actor = createActor("John Doe");
    alice = createUser("Alice");
    bob = createUser("Bob");
    gms = game.users.filter((u) => u.isGM).map((u) => u.id);
  });

  async function whisperFor(mode, requestData = {}) {
    const request = addMessage({ author: alice.id, ...requestData });
    await postResponse("Hello", actor, request, mode);
    return assertReplyFrom(actor, "Hello", alice).whisper;
  }

  it("answers a public request publicly by default", async () => {
    assert.deepEqual(await whisperFor("default"), []);
  });

  it("answers a whisper to the same people by default, including its author", async () => {
    assert.deepEqual(await whisperFor("default", { whisper: [bob.id] }), [
      alice.id,
      bob.id,
    ]);
  });

  it("uses the default mode when none is given", async () => {
    const request = addMessage({ author: alice.id, whisper: [bob.id] });
    await postResponse("Hello", actor, request);
    assert.deepEqual(onlyReply().whisper, [alice.id, bob.id]);
  });

  it("answers publicly in public mode, even a whisper", async () => {
    assert.deepEqual(await whisperFor("public", { whisper: [bob.id] }), []);
  });

  it("whispers to the author of the request, not to the GM who posts the reply", async () => {
    assert.deepEqual(await whisperFor("whisper"), [alice.id]);
  });

  it("whispers to the GMs in gm mode", async () => {
    assert.deepEqual(await whisperFor("gm"), gms);
  });

  it("replaces line breaks with <br>", async () => {
    await postResponse("Some\nresponse.", actor, addMessage());
    assertReplyFrom(actor, "Some<br>response.");
  });

  it("is posted by the GM", async () => {
    await postResponse("Hello", actor, addMessage({ author: alice.id }));
    assert.equal(onlyReply().author, game.user);
  });
});

describe("talk mode", () => {
  let actor;
  let alice;

  beforeEach(() => {
    game.modules.set("acd-talking-actors", {
      id: "acd-talking-actors",
      active: true,
    });
    actor = createActor("John Doe");
    alice = createUser("Alice");
  });

  it("passes the reply as /talk with the actor as speaker, and remembers it for preCreateChatMessage", async () => {
    const seen = [];
    Hooks.on("chatMessage", (_chatLog, text, chatData) => {
      seen.push({ text, chatData });
      return false;
    });

    await postResponse(
      "Hello\nthere",
      actor,
      addMessage({ author: alice.id }),
      "talk",
    );

    assert.equal(seen.length, 1);
    assert.equal(seen[0].text, "/talk Hello<br>there");
    assert.equal(seen[0].chatData.speaker.actor, actor.id);
    const pending = claimPendingTalkReply({ speaker: { actor: actor.id } });
    assert.equal(pending.actorId, actor.id);
    assert.equal(pending.requesterId, alice.id);
    assert.equal(claimPendingTalkReply({ speaker: { actor: actor.id } }), null);
  });

  it("only matches messages spoken by the actor", async () => {
    Hooks.on("chatMessage", () => false);
    await postResponse("Hello", actor, addMessage(), "talk");
    assert.equal(claimPendingTalkReply({ speaker: { actor: null } }), null);
    assert.equal(claimPendingTalkReply({ speaker: { actor: "other" } }), null);
    assert.equal(claimPendingTalkReply(null), null);
    assert.ok(claimPendingTalkReply({ speaker: { actor: actor.id } }));
  });

  it("forgets a reply that Talking Actors did not post within a few seconds", async () => {
    mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
    Hooks.on("chatMessage", () => false);
    await postResponse("Hello", actor, addMessage(), "talk");

    mock.timers.tick(5_000);

    assert.equal(claimPendingTalkReply({ speaker: { actor: actor.id } }), null);
  });

  it("forgets the reply when processMessage throws", async () => {
    // No chatMessage hook: the fake ChatLog rejects "/talk" like v14 without Talking Actors.
    await assert.rejects(postResponse("Hello", actor, addMessage(), "talk"), {
      message: 'The command "/talk" is not a valid chat command.',
    });
    assert.equal(claimPendingTalkReply({ speaker: { actor: actor.id } }), null);
  });
});
