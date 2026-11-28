import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  assertNoNotifications,
  createActor,
  notifications,
  reset,
} from "./helpers/foundry.mjs";
import {
  PREFIX_OPTIONS,
  prefixResponse,
  replacePlaceholders,
} from "../src/scripts/prefix.js";
import { getGenerationParameters } from "../src/scripts/llm.js";
import { registerGameParameters } from "../src/scripts/settings.js";

beforeEach(reset);

describe("replacePlaceholders", () => {
  it("replaces <user> with the user name", () => {
    assert.equal(replacePlaceholders("<user>"), game.user.name);
  });

  it("leaves prefixes without placeholder unchanged", () => {
    assert.equal(replacePlaceholders("/whisper"), "/whisper");
  });
});

describe("prefixResponse", () => {
  let actor;

  beforeEach(async () => {
    registerGameParameters();
    await game.settings.set("unkenny", "model", "gpt-4.1-nano");
    actor = createActor("Kenny", { preamble: "preamble" });
  });

  async function prefixed() {
    return prefixResponse("Hello", await getGenerationParameters(actor));
  }

  it("adds nothing by default", async () => {
    assert.equal(await prefixed(), "Hello");
    assertNoNotifications();
  });

  it("adds the prefix from the world setting", async () => {
    for (const [key, prefix] of Object.entries(PREFIX_OPTIONS)) {
      await game.settings.set("unkenny", "prefix", key);
      assert.equal(await prefixed(), replacePlaceholders(prefix) + "Hello");
    }
    assertNoNotifications();
  });

  it("adds the prefix from the actor flag", async () => {
    for (const [key, prefix] of Object.entries(PREFIX_OPTIONS)) {
      await actor.setFlag("unkenny", "prefix", key);
      assert.equal(await prefixed(), replacePlaceholders(prefix) + "Hello");
    }
    assertNoNotifications();
  });

  it("whispers to the current user", async () => {
    await actor.setFlag("unkenny", "prefix", "whisper");
    assert.equal(await prefixed(), "/whisper Gamemaster Hello");
  });

  it("warns about an invalid prefix and adds none", async () => {
    // The world setting only accepts valid choices, but actor flags are not validated.
    await actor.setFlag(
      "unkenny",
      "prefix",
      "invalidPrefixOfDeathAndDestruction",
    );
    assert.equal(await prefixed(), "Hello");
    assert.equal(notifications("warn").length, 1);
  });
});
