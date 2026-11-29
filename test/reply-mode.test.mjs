import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  addMessage,
  createUser,
  notifications,
  reset,
} from "./helpers/foundry.mjs";
import {
  REPLY_MODES,
  TALKING_ACTORS_ID,
  getReplyModeChoices,
  replyWhisper,
  resetReplyModeWarnings,
  resolveReplyMode,
} from "../src/scripts/reply-mode.js";

beforeEach(() => {
  reset();
  resetReplyModeWarnings();
});

function activateTalkingActors() {
  game.modules.set(TALKING_ACTORS_ID, { id: TALKING_ACTORS_ID, active: true });
}

describe("getReplyModeChoices", () => {
  it("offers every mode but talk while Talking Actors is not installed", () => {
    assert.deepEqual(Object.keys(getReplyModeChoices()), [
      "default",
      "public",
      "whisper",
      "gm",
    ]);
  });

  it("does not offer talk while Talking Actors is inactive", () => {
    game.modules.set(TALKING_ACTORS_ID, {
      id: TALKING_ACTORS_ID,
      active: false,
    });
    assert.ok(!("talk" in getReplyModeChoices()));
  });

  it("offers talk while Talking Actors is active, and says it needs the module", () => {
    activateTalkingActors();
    const choices = getReplyModeChoices();
    assert.deepEqual(Object.keys(choices), REPLY_MODES);
    assert.match(choices.talk, /Talking Actors/);
  });
});

describe("resolveReplyMode", () => {
  it("keeps every known mode", () => {
    activateTalkingActors();
    for (const mode of REPLY_MODES) assert.equal(resolveReplyMode(mode), mode);
    assert.deepEqual(notifications(), []);
  });

  it("uses default when nothing is set", () => {
    assert.equal(resolveReplyMode(""), "default");
    assert.equal(resolveReplyMode(undefined), "default");
    assert.deepEqual(notifications(), []);
  });

  it("warns about an unknown mode, such as a 2.x prefix value, and uses default", () => {
    assert.equal(resolveReplyMode("none"), "default");
    assert.deepEqual(notifications("warn"), [
      'The reply mode "none" is not known. The reply goes to the same audience as the request.',
    ]);
  });

  it("falls back to default for talk without Talking Actors, warning once per session", () => {
    assert.equal(resolveReplyMode("talk"), "default");
    assert.equal(resolveReplyMode("talk"), "default");
    assert.deepEqual(notifications("warn"), [
      'The reply mode is "talk", which requires the Talking Actors module, but it is not active. Replies go to the same audience as the request instead.',
    ]);
  });
});

describe("replyWhisper", () => {
  let alice;
  let bob;

  beforeEach(() => {
    alice = createUser("Alice");
    bob = createUser("Bob");
  });

  it("does not list the author twice when they whispered to themselves", () => {
    const request = addMessage({
      author: alice.id,
      whisper: [alice.id, bob.id],
    });
    assert.deepEqual(replyWhisper("default", request), [alice.id, bob.id]);
  });

  it("whispers to nobody when the request has no author", () => {
    const request = addMessage({ author: "deleted-user" });
    assert.deepEqual(replyWhisper("whisper", request), []);
  });

  it("lists every GM, active or not, in gm mode", () => {
    const away = createUser("Away GM", { isGM: true, active: false });
    const whisper = replyWhisper("gm", addMessage());
    assert.ok(whisper.includes(game.user.id));
    assert.ok(whisper.includes(away.id));
    assert.ok(!whisper.includes(alice.id));
  });
});
