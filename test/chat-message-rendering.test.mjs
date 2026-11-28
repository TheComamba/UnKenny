import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  addMessage,
  createActor,
  createUser,
  notifications,
  randomID,
  reset,
} from "./helpers/foundry.mjs";
import { setupHooks } from "../src/scripts/main.js";
import { CONVERSATION_FLAG } from "../src/scripts/collecting-chat-messages.js";

describe("the conversation marker on rendered chat messages", () => {
  let kenny;
  let cornfield;

  beforeEach(() => {
    reset();
    setupHooks();
    kenny = createActor("Kenny");
    cornfield = createUser("Cornfield");
  });

  async function renderedContent(message) {
    const html = await message.renderHTML();
    return html.querySelector(".message-content").textContent;
  }

  const inConversationWith = (id) => ({
    unkenny: { [CONVERSATION_FLAG]: id },
  });

  it("is absent on ordinary messages", async () => {
    const message = addMessage({ content: "Kapascardia" });
    assert.doesNotMatch(await renderedContent(message), /Speaking with/);
  });

  it("names the addressed actor on a user's message", async () => {
    const message = addMessage({
      content: "Kapascardia",
      author: cornfield.id,
      flags: inConversationWith(kenny.id),
    });
    assert.match(await renderedContent(message), /Speaking with Kenny/);
  });

  it("names the user on the actor's reply", async () => {
    const message = addMessage({
      content: "Kapascardia",
      author: cornfield.id,
      speaker: { actor: kenny.id, alias: "Kenny" },
      flags: inConversationWith(kenny.id),
    });
    assert.match(await renderedContent(message), /Speaking with Cornfield/);
  });

  it("reports an error and shows no marker when the actor was deleted", async () => {
    const message = addMessage({
      content: "Kapascardia",
      author: cornfield.id,
      flags: inConversationWith(randomID()),
    });
    assert.doesNotMatch(await renderedContent(message), /Speaking with/);
    assert.equal(notifications("error").length, 1);
  });
});
