import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  addMessage,
  createActor,
  env,
  notifications,
  reset,
} from "./helpers/foundry.mjs";
import {
  CONVERSATION_FLAG,
  collectChatMessages,
  collectPreviousMessages,
  htmlToText,
  messagesOrganisedForTemplate,
  removeAllMessagesFromUnKennyConversation,
  removeMessageFromUnKennyConversation,
  sortMessages,
} from "../src/scripts/collecting-chat-messages.js";

beforeEach(reset);

function messageWith(actor, data = {}) {
  return addMessage({
    ...data,
    flags: { unkenny: { [CONVERSATION_FLAG]: actor.id } },
  });
}

describe("collectPreviousMessages", () => {
  let kenny;
  let other;

  beforeEach(() => {
    kenny = createActor("Kenny");
    other = createActor("Other");
  });

  it("returns nothing when there are no messages", async () => {
    assert.deepEqual(await collectPreviousMessages(kenny), []);
  });

  it("returns nothing when all messages belong to another actor", async () => {
    messageWith(other);
    assert.deepEqual(await collectPreviousMessages(kenny), []);
  });

  it("returns only the messages of the given actor", async () => {
    const mine = messageWith(kenny);
    messageWith(other);
    addMessage({ content: "Not part of any conversation." });

    assert.deepEqual(await collectPreviousMessages(kenny), [mine]);
  });

  it("leaves out the excluded message", async () => {
    const earlier = messageWith(kenny);
    const request = messageWith(kenny);
    assert.deepEqual(collectPreviousMessages(kenny, request), [earlier]);
  });

  it("returns all messages of the given actor", async () => {
    const first = messageWith(kenny);
    const second = messageWith(kenny);
    assert.deepEqual(await collectPreviousMessages(kenny), [first, second]);
  });
});

describe("sortMessages", () => {
  it("sorts messages by timestamp", () => {
    const first = addMessage();
    const second = addMessage();
    const third = addMessage();
    assert.deepEqual(sortMessages([third, first, second]), [
      first,
      second,
      third,
    ]);
  });
});

describe("messagesOrganisedForTemplate", () => {
  const preamble = "This is a preamble.";
  const newContent = "This is a new message.";
  let actor;

  beforeEach(() => {
    actor = createActor("Kenny", { preamble });
  });

  it("returns the preamble and the new message when there is no history", async () => {
    assert.deepEqual(
      await messagesOrganisedForTemplate(actor, [], newContent),
      [
        { role: "system", content: preamble },
        { role: "user", content: newContent },
      ],
    );
  });

  it('assigns the "user" role to messages posted by users', async () => {
    const byUser = addMessage({ content: "Posted by the user." });
    assert.deepEqual(
      await messagesOrganisedForTemplate(actor, [byUser], newContent),
      [
        { role: "system", content: preamble },
        { role: "user", content: "Posted by the user." },
        { role: "user", content: newContent },
      ],
    );
  });

  it('assigns the "assistant" role to messages spoken by the actor', async () => {
    const byActor = addMessage({
      content: "Posted by the actor.",
      speaker: { actor: actor.id },
    });
    assert.deepEqual(
      await messagesOrganisedForTemplate(actor, [byActor], newContent),
      [
        { role: "system", content: preamble },
        { role: "assistant", content: "Posted by the actor." },
        { role: "user", content: newContent },
      ],
    );
  });

  it("reports an error when the actor has no preamble", async () => {
    const withoutPreamble = createActor("Mute");
    assert.deepEqual(
      await messagesOrganisedForTemplate(withoutPreamble, [], newContent),
      [],
    );
    assert.deepEqual(notifications("error"), [
      "No preamble set for actor Mute.",
    ]);
  });
});

describe("htmlToText", () => {
  it("returns an empty string for missing content", () => {
    assert.equal(htmlToText(undefined), "");
    assert.equal(htmlToText(""), "");
    assert.equal(htmlToText(42), "");
  });

  it("keeps plain text unchanged", () => {
    assert.equal(htmlToText("Hello, Bob."), "Hello, Bob.");
  });

  it("removes markup and decodes entities", () => {
    assert.equal(
      htmlToText(
        '<p><strong>Bob</strong> &amp; <a href="#">Alice</a> &lt;3</p>',
      ),
      "Bob & Alice <3",
    );
  });

  it("turns line breaks and paragraphs into newlines", () => {
    assert.equal(htmlToText("One<br>Two<br />Three"), "One\nTwo\nThree");
    assert.equal(htmlToText("<p>One</p><p>Two</p>"), "One\nTwo");
  });

  it("does not run scripts or event handlers in the content", () => {
    globalThis.unkennyXss = false;
    const text = htmlToText(
      '<img src="x" onerror="globalThis.unkennyXss = true">Hi<script>globalThis.unkennyXss = true</script>',
    );
    assert.ok(text.startsWith("Hi"));
    assert.equal(globalThis.unkennyXss, false);
    delete globalThis.unkennyXss;
  });
});

describe("collectChatMessages", () => {
  it("sends the text of earlier messages, not their HTML", async () => {
    const actor = createActor("Kenny", { preamble: "This is a preamble." });
    messageWith(actor, {
      content: "Hello<br>there &amp; welcome.",
      speaker: { actor: actor.id },
    });

    assert.deepEqual(collectChatMessages(actor, "New message."), [
      { role: "system", content: "This is a preamble." },
      { role: "assistant", content: "Hello\nthere & welcome." },
      { role: "user", content: "New message." },
    ]);
  });

  it("leaves the request itself out of the history", async () => {
    const actor = createActor("Kenny", { preamble: "This is a preamble." });
    const request = messageWith(actor, { content: "Hi, @kenny." });

    assert.deepEqual(collectChatMessages(actor, "Hi, Kenny.", request), [
      { role: "system", content: "This is a preamble." },
      { role: "user", content: "Hi, Kenny." },
    ]);
  });

  it("includes the earlier messages of the conversation in order", async () => {
    const actor = createActor("Kenny", { preamble: "This is a preamble." });
    messageWith(actor, { content: "Posted by the user." });
    messageWith(actor, {
      content: "Posted by the actor.",
      speaker: { actor: actor.id },
    });

    assert.deepEqual(await collectChatMessages(actor, "New message."), [
      { role: "system", content: "This is a preamble." },
      { role: "user", content: "Posted by the user." },
      { role: "assistant", content: "Posted by the actor." },
      { role: "user", content: "New message." },
    ]);
  });
});

describe("removing messages from a conversation", () => {
  it("removes the conversationWith flag from one message", async () => {
    const message = messageWith(createActor("Kenny"));
    await removeMessageFromUnKennyConversation(message);
    assert.equal(message.getFlag("unkenny", CONVERSATION_FLAG), undefined);
  });

  it("removes the conversationWith flag from all messages in one batched update", async () => {
    const actor = createActor("Kenny");
    const messages = [messageWith(actor), addMessage(), messageWith(actor)];
    await removeAllMessagesFromUnKennyConversation(messages);
    for (const message of messages)
      assert.equal(message.getFlag("unkenny", CONVERSATION_FLAG), undefined);
    assert.equal(env.batches.length, 1);
    assert.deepEqual(
      env.batches[0].updates.map((u) => u._id),
      [messages[0].id, messages[2].id],
    );
    assert.equal(env.updates.length, 0);
  });

  it("sends nothing when no message is in a conversation", async () => {
    await removeAllMessagesFromUnKennyConversation([addMessage()]);
    assert.equal(env.batches.length, 0);
  });
});
