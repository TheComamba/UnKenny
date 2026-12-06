import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  createActor,
  createUser,
  env,
  notifications,
  reset,
  submitForm,
} from "./helpers/foundry.mjs";
import { UnKennySheet } from "../src/apps/unkenny-sheet.js";

import { registerGameParameters } from "../src/scripts/settings.js";

describe("UnKennySheet", () => {
  let actor;

  beforeEach(() => {
    reset();
    registerGameParameters();
    actor = createActor("Kenny");
  });

  async function openSheet(target = actor) {
    return UnKennySheet.open(target);
  }

  const field = (sheet, name) =>
    sheet.element.querySelector(`[name="${name}"]`);
  const optionValues = (sheet, name) =>
    [...field(sheet, name).options].map((option) => option.value);

  /** Set form fields by name, as the user would type them. */
  function fill(sheet, values) {
    for (const [name, value] of Object.entries(values))
      field(sheet, name).value = value;
  }

  it("renders a form with every field and a submit button", async () => {
    const sheet = await openSheet();
    assert.equal(sheet.element.tagName, "FORM");
    for (const name of [
      "alias",
      "preamble",
      "model",
      "customModel",
      "maxNewTokens",
      "replyMode",
    ])
      assert.ok(field(sheet, name), name);
    assert.equal(field(sheet, "minNewTokens"), null);
    assert.ok(sheet.element.querySelector('button[type="submit"]'));
    assert.equal(sheet.title, "Edit UnKenniness Parameters: Kenny");
  });

  it("offers an empty model first, then every provider and tier, then the custom model", async () => {
    const values = optionValues(await openSheet(), "model");
    assert.equal(values[0], "");
    assert.equal(values[1], "anthropic:low");
    assert.equal(values.at(-1), "custom");
  });

  it("offers the world setting first, then the reply modes, with talk only while Talking Actors is active", async () => {
    assert.deepEqual(optionValues(await openSheet(), "replyMode"), [
      "",
      "default",
      "public",
      "whisper",
      "gm",
    ]);

    game.modules.set("acd-talking-actors", {
      id: "acd-talking-actors",
      active: true,
    });
    const other = createActor("Other");
    assert.deepEqual(optionValues(await openSheet(other), "replyMode"), [
      "",
      "default",
      "public",
      "whisper",
      "gm",
      "talk",
    ]);
  });

  it("shows empty fields for a new actor", async () => {
    const sheet = await openSheet();
    assert.equal(field(sheet, "alias").value, "");
    assert.equal(field(sheet, "preamble").value, "");
    assert.equal(field(sheet, "model").value, "");
    assert.equal(field(sheet, "maxNewTokens").value, "");
    assert.equal(field(sheet, "replyMode").value, "");
  });

  it("shows the data of an existing actor", async () => {
    await actor.update({
      flags: {
        unkenny: {
          alias: "kenny",
          preamble: "test <b>preamble</b>",
          model: "anthropic:high",
          customModel: "my-model",
          maxNewTokens: 10,
          replyMode: "gm",
        },
      },
    });

    const sheet = await openSheet();

    assert.equal(field(sheet, "alias").value, "kenny");
    assert.equal(field(sheet, "preamble").value, "test <b>preamble</b>");
    assert.equal(field(sheet, "model").value, "anthropic:high");
    assert.equal(field(sheet, "customModel").value, "my-model");
    assert.equal(field(sheet, "maxNewTokens").value, "10");
    assert.equal(field(sheet, "replyMode").value, "gm");
  });

  it("reuses the open sheet of an actor", async () => {
    const first = await openSheet();
    const second = await openSheet();
    assert.equal(first, second);
  });

  it("stores the submitted form with one update and closes", async () => {
    const sheet = await openSheet();
    fill(sheet, {
      alias: " kenny ",
      preamble: "test preamble",
      model: "openai:low",
      maxNewTokens: "10",
      replyMode: "public",
    });

    await submitForm(sheet);

    assert.equal(env.updates.length, 1);
    assert.deepEqual(actor.flags.unkenny, {
      alias: "kenny",
      preamble: "test preamble",
      model: "openai:low",
      maxNewTokens: 10,
      replyMode: "public",
    });
    assert.deepEqual(notifications(), []);
    assert.equal(sheet.rendered, false);
  });

  it("deletes the flags of emptied fields", async () => {
    await actor.update({
      flags: {
        unkenny: {
          alias: "kenny",
          preamble: "test preamble",
          model: "openai:low",
          maxNewTokens: 10,
          replyMode: "gm",
        },
      },
    });
    const sheet = await openSheet();
    fill(sheet, {
      model: "",
      maxNewTokens: "",
      replyMode: "",
    });

    await submitForm(sheet);

    const { unkenny } = env.updates.at(-1).changes.flags;
    for (const key of ["model", "customModel", "maxNewTokens", "replyMode"])
      assert.equal(unkenny[key], _del, key);
    assert.deepEqual(actor.flags.unkenny, {
      alias: "kenny",
      preamble: "test preamble",
    });
  });

  it("switches UnKenny off when the alias is emptied", async () => {
    await actor.update({ flags: { unkenny: { alias: "kenny" } } });
    const sheet = await openSheet();
    fill(sheet, { alias: "" });

    await submitForm(sheet);

    assert.deepEqual(actor.flags.unkenny, {});
    assert.deepEqual(notifications(), []);
  });

  it("refuses an alias that cannot be addressed in chat, before saving anything", async () => {
    const sheet = await openSheet();
    fill(sheet, { alias: "Kenny McCormick", preamble: "test preamble" });

    await submitForm(sheet);

    assert.equal(env.updates.length, 0);
    assert.deepEqual(notifications("error"), [
      'The alias "Kenny McCormick" may only contain letters, digits and underscores.',
    ]);
    assert.equal(sheet.rendered, true, "the sheet stays open");
  });

  it("refuses an alias that another actor already uses, in any case", async () => {
    createActor("Kyle", { alias: "Kenny" });
    const sheet = await openSheet();
    fill(sheet, { alias: "kenny" });

    await submitForm(sheet);

    assert.equal(env.updates.length, 0);
    assert.deepEqual(notifications("error"), [
      'The alias "kenny" is already used by Kyle.',
    ]);
  });

  it("keeps the actor's own alias", async () => {
    await actor.update({ flags: { unkenny: { alias: "kenny" } } });
    const sheet = await openSheet();
    fill(sheet, { preamble: "new preamble" });

    await submitForm(sheet);

    assert.deepEqual(actor.flags.unkenny, {
      alias: "kenny",
      preamble: "new preamble",
    });
    assert.deepEqual(notifications(), []);
  });

  it("does not save for a user who may not edit the actor", async () => {
    const sheet = await openSheet();
    createUser("Alice", { current: true });
    fill(sheet, { alias: "kenny" });

    await submitForm(sheet);

    assert.equal(env.updates.length, 0);
  });

  it("saves for a player who owns the actor", async () => {
    const alice = createUser("Alice", { current: true });
    actor.updateSource({ ownership: { [alice.id]: 3 } });
    const sheet = await openSheet();
    fill(sheet, { alias: "kenny" });

    await submitForm(sheet);

    assert.equal(env.updates.length, 1);
    assert.equal(actor.flags.unkenny.alias, "kenny");
  });
});
