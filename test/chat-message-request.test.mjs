import { afterEach, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import {
  createActor,
  createUser,
  notifications,
  reset,
} from "./helpers/foundry.mjs";
import {
  actorHasAlias,
  findActorWithAlias,
  findAdressedActor,
  findAdressedAlias,
  onPreCreateChatMessage,
} from "../src/scripts/chat-message-request.js";
import { CONVERSATION_FLAG } from "../src/scripts/collecting-chat-messages.js";

beforeEach(reset);
afterEach(() => mock.restoreAll());

describe("findAdressedAlias", () => {
  it("returns null if the message is null", () => {
    assert.equal(findAdressedAlias(null), null);
  });

  it("returns null if no alias is addressed", () => {
    assert.equal(findAdressedAlias("Kapascardia"), null);
  });

  it("finds the alias at the beginning of the message", () => {
    assert.equal(findAdressedAlias("@alias Kapascardia"), "alias");
  });

  it("finds the alias anywhere in the message", () => {
    assert.equal(findAdressedAlias("Kapascardia @alias funurkel"), "alias");
  });

  it("finds the alias at the end of the message", () => {
    assert.equal(findAdressedAlias("Kapascardia @alias"), "alias");
  });

  it("returns the alias in lowercase", () => {
    assert.equal(findAdressedAlias("Kapascardia @Alias funurkel"), "alias");
  });

  it("returns only the first of several aliases", () => {
    assert.equal(
      findAdressedAlias("Kapascardia @alias1 @alias2 @alias3"),
      "alias1",
    );
  });

  it("does not throw if the message is not a string", () => {
    // This happens for example for roll results.
    assert.equal(findAdressedAlias(10), null);
  });
});

describe("actorHasAlias", () => {
  let actor;
  let consoleError;

  beforeEach(() => {
    actor = createActor("John");
    consoleError = mock.method(console, "error", () => {});
  });

  it("is false for an empty alias", async () => {
    assert.equal(await actorHasAlias(actor, ""), false);
  });

  it("is false when the actor has no alias", async () => {
    assert.equal(await actorHasAlias(actor, "John Doe"), false);
  });

  it("is true when the actor has the alias", async () => {
    await actor.setFlag("unkenny", "alias", "John Doe");
    assert.equal(await actorHasAlias(actor, "John Doe"), true);
  });

  it("ignores case", async () => {
    await actor.setFlag("unkenny", "alias", "John Doe");
    assert.equal(await actorHasAlias(actor, "john doe"), true);
    assert.equal(await actorHasAlias(actor, "JOHN DOE"), true);
  });

  it("is false for a different alias", async () => {
    await actor.setFlag("unkenny", "alias", "John Doe");
    assert.equal(await actorHasAlias(actor, "Jane Doe"), false);
  });

  it("is false when queried with an empty string", async () => {
    await actor.setFlag("unkenny", "alias", "John Doe");
    assert.equal(await actorHasAlias(actor, ""), false);
  });

  it("logs an error when the actor is null", async () => {
    assert.equal(await actorHasAlias(null, "John Doe"), false);
    assert.equal(consoleError.mock.callCount(), 1);
  });

  it("logs an error when the alias is not a string", async () => {
    assert.equal(await actorHasAlias(actor, 123), false);
    assert.equal(consoleError.mock.callCount(), 1);
  });
});

describe("findActorWithAlias", () => {
  let alfonso;
  let benjamin;

  beforeEach(() => {
    alfonso = createActor("Alfonso");
    benjamin = createActor("Benjamin B. Blabberghast");
    createActor("Cecilia");
  });

  it("returns null when no actor has the alias", async () => {
    assert.equal(await findActorWithAlias("john-doe"), null);
  });

  it("returns the only actor with the alias", async () => {
    await alfonso.setFlag("unkenny", "alias", "john-doe");
    assert.equal(await findActorWithAlias("john-doe"), alfonso);
  });

  it("returns null and reports an error when several actors have the alias", async () => {
    await alfonso.setFlag("unkenny", "alias", "john-doe");
    await benjamin.setFlag("unkenny", "alias", "john-doe");

    assert.equal(await findActorWithAlias("john-doe"), null);
    assert.deepEqual(notifications("error"), [
      'Multiple actors with alias "john-doe" found: Alfonso, Benjamin B. Blabberghast',
    ]);
  });
});

describe("findAdressedActor", () => {
  it("returns null when no alias is addressed", async () => {
    createActor("Kenny", { alias: "alias" });
    assert.equal(await findAdressedActor("Kapascardia"), null);
    assert.deepEqual(notifications(), []);
  });

  it("returns null and reports an error for an unknown alias", async () => {
    createActor("Kenny", { alias: "other-alias" });
    assert.equal(await findAdressedActor("Kapascardia @alias"), null);
    assert.deepEqual(notifications("error"), [
      'Actor with alias "alias" not found.',
    ]);
  });

  it("returns the addressed actor", async () => {
    const actor = createActor("Kenny", { alias: "alias" });
    assert.equal(await findAdressedActor("@alias Kapascardia"), actor);
  });
});

describe("onPreCreateChatMessage", () => {
  beforeEach(() => {
    Hooks.on("preCreateChatMessage", onPreCreateChatMessage);
  });

  it("flags the stored message with the addressed actor, synchronously", async () => {
    const actor = createActor("John Doe", { alias: "jd" });
    const pending = new ChatMessage({ content: "Hello, @jd!" });

    const result = onPreCreateChatMessage(pending, {}, {}, game.user.id);

    assert.equal(result, undefined);
    assert.equal(pending.getFlag("unkenny", CONVERSATION_FLAG), actor.id);
    const stored = await ChatMessage.create({ content: "Hello, @jd!" });
    assert.equal(stored.getFlag("unkenny", CONVERSATION_FLAG), actor.id);
    assert.deepEqual(notifications(), []);
  });

  it("leaves ordinary messages alone", async () => {
    createActor("John Doe", { alias: "jd" });
    const stored = await ChatMessage.create({ content: "Hello, everyone!" });
    assert.deepEqual(stored.flags, {});
    assert.deepEqual(notifications(), []);
  });

  it("reports an unknown alias to the sender and flags nothing", async () => {
    createActor("John Doe", { alias: "jd" });
    const stored = await ChatMessage.create({ content: "Hello, @jane!" });
    assert.deepEqual(stored.flags, {});
    assert.deepEqual(notifications("error"), [
      'Actor with alias "jane" not found.',
    ]);
  });

  it("reports an ambiguous alias to the sender and flags nothing", async () => {
    createActor("John Doe", { alias: "jd" });
    createActor("Jane Doe", { alias: "jd" });
    const stored = await ChatMessage.create({ content: "Hello, @jd!" });
    assert.deepEqual(stored.flags, {});
    assert.deepEqual(notifications("error"), [
      'Multiple actors with alias "jd" found: John Doe, Jane Doe',
    ]);
  });

  it("warns the sender when no GM is online to generate the reply", async () => {
    const actor = createActor("John Doe", { alias: "jd" });
    createUser("Alice", { current: true });
    game.users.getName("Gamemaster").updateSource({ active: false });

    const stored = await ChatMessage.create({ content: "Hello, @jd!" });

    assert.equal(stored.getFlag("unkenny", CONVERSATION_FLAG), actor.id);
    assert.deepEqual(notifications("warn"), [
      "John Doe cannot answer: UnKenny replies are generated by a GM, and no GM is online.",
    ]);
  });

  it("does not treat an alias in a reply as a new request", async () => {
    createActor("John Doe", { alias: "jd" });
    const kenny = createActor("Kenny", { alias: "kenny" });
    const stored = await ChatMessage.create({
      content: "Ask @jd.",
      speaker: { actor: kenny.id },
      flags: { unkenny: { [CONVERSATION_FLAG]: kenny.id, isResponse: true } },
    });
    assert.equal(stored.getFlag("unkenny", CONVERSATION_FLAG), kenny.id);
  });
});
