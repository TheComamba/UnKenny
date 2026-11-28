import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  addMessage,
  createActor,
  notifications,
  reset,
} from "./helpers/foundry.mjs";
import {
  CONVERSATION_FLAG,
  classContainsUnKennyChatMessage,
  collectChatMessages,
  collectPreviousMessages,
  messagesOrganisedForTemplate,
  overwriteChatMessage,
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

describe("collectChatMessages", () => {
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

  it("removes the conversationWith flag from all messages", async () => {
    const actor = createActor("Kenny");
    const messages = [messageWith(actor), messageWith(actor)];
    removeAllMessagesFromUnKennyConversation(messages);
    await new Promise((resolve) => setImmediate(resolve));
    for (const message of messages)
      assert.equal(message.getFlag("unkenny", CONVERSATION_FLAG), undefined);
  });
});

describe("classContainsUnKennyChatMessage", () => {
  it("is false for the core class", () => {
    assert.equal(classContainsUnKennyChatMessage(ChatMessage), false);
  });

  it("is true for UnKennyChatMessage", () => {
    class UnKennyChatMessage extends ChatMessage {}
    assert.equal(classContainsUnKennyChatMessage(UnKennyChatMessage), true);
  });

  it("is true for classes that inherit from UnKennyChatMessage", () => {
    class UnKennyChatMessage extends ChatMessage {}
    class AnotherChatMessage extends UnKennyChatMessage {}
    class YetAnotherChatMessage extends AnotherChatMessage {}
    assert.equal(classContainsUnKennyChatMessage(YetAnotherChatMessage), true);
  });
});

describe("overwriteChatMessage", () => {
  it("subclasses the configured chat message class", () => {
    overwriteChatMessage();
    const documentClass = CONFIG.ChatMessage.documentClass;
    assert.equal(documentClass.name, "UnKennyChatMessage");
    assert.equal(Object.getPrototypeOf(documentClass), ChatMessage);
  });

  it("does not overwrite a class that already is UnKennyChatMessage", () => {
    class UnKennyChatMessage extends ChatMessage {}
    CONFIG.ChatMessage.documentClass = UnKennyChatMessage;
    overwriteChatMessage();
    assert.equal(CONFIG.ChatMessage.documentClass, UnKennyChatMessage);
  });
});
