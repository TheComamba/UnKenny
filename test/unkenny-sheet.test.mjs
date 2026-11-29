import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  createActor,
  notifications,
  renderTemplate,
  reset,
} from "./helpers/foundry.mjs";
import { UnKennySheet } from "../src/apps/unkenny-sheet.js";

import { registerGameParameters } from "../src/scripts/settings.js";

const [firstModel, secondModel] = ["openai:low", "anthropic:high"];

function selected(options, key = "model") {
  return options.filter((o) => o.isSelected).map((o) => o[key]);
}

describe("UnKennySheet", () => {
  let actor;
  let sheet;

  beforeEach(() => {
    reset();
    registerGameParameters();
    actor = createActor("Kenny");
    sheet = new UnKennySheet(actor);
  });

  it("uses a template inside the module folder", () => {
    assert.ok(sheet.template.startsWith("modules/unkenny/"));
  });

  it("renders its template with the sheet's context", async () => {
    await actor.setFlag("unkenny", "alias", "kenny");
    const html = renderTemplate(sheet.template, await sheet.getData());
    assert.match(html, /type="submit"/);
    assert.match(html, /value="kenny"/);
  });

  it("offers an empty model first, then every provider and tier, then the custom model", async () => {
    const context = await sheet.getData();
    assert.equal(context.models[0].model, "");
    assert.equal(context.models[0].text, "");
    assert.equal(context.models[1].model, "anthropic:low");
    assert.equal(context.models.at(-1).model, "custom");
  });

  it("shows nothing for a new actor", async () => {
    const context = await sheet.getData();
    assert.equal(context.alias, "");
    assert.equal(context.preamble, "");
    // Nothing is selected, so the browser shows the first, empty option.
    assert.deepEqual(selected(context.models), []);
    assert.equal(context.minNewTokens, undefined);
    assert.equal(context.maxNewTokens, undefined);
    assert.deepEqual(selected(context.replyModes, "key"), [""]);
  });

  it("shows the data of an existing actor", async () => {
    await actor.update({
      flags: {
        unkenny: {
          alias: "test alias",
          preamble: "test preamble",
          model: firstModel,
          minNewTokens: 1,
          maxNewTokens: 10,
          replyMode: "gm",
        },
      },
    });

    const context = await sheet.getData();

    assert.equal(context.alias, "test alias");
    assert.equal(context.preamble, "test preamble");
    assert.deepEqual(selected(context.models), [firstModel]);
    assert.equal(context.minNewTokens, 1);
    assert.equal(context.maxNewTokens, 10);
    assert.deepEqual(selected(context.replyModes, "key"), ["gm"]);
  });

  it("offers the world setting first, then the reply modes, with talk only while Talking Actors is active", async () => {
    const keys = (await sheet.getData()).replyModes.map((mode) => mode.key);
    assert.deepEqual(keys, ["", "default", "public", "whisper", "gm"]);

    game.modules.set("acd-talking-actors", {
      id: "acd-talking-actors",
      active: true,
    });
    const withTalk = new UnKennySheet(actor);
    const talkKeys = (await withTalk.getData()).replyModes.map((m) => m.key);
    assert.deepEqual(talkKeys, [
      "",
      "default",
      "public",
      "whisper",
      "gm",
      "talk",
    ]);
  });

  it("follows a changed model or reply mode in the form", async () => {
    await actor.setFlag("unkenny", "model", firstModel);
    const context = await sheet.getData();

    await sheet._onChangeInput({
      target: { name: "model", value: secondModel },
    });
    await sheet._onChangeInput({
      target: { name: "replyMode", value: "whisper" },
    });

    assert.deepEqual(selected(context.models), [secondModel]);
    assert.deepEqual(selected(context.replyModes, "key"), ["whisper"]);
  });

  it("stores the submitted form in the actor flags", async () => {
    await sheet._updateObject(null, {
      alias: "kenny",
      preamble: "test preamble",
      model: firstModel,
      minNewTokens: 1,
      maxNewTokens: 10,
      replyMode: "public",
    });

    assert.deepEqual(actor.flags.unkenny, {
      alias: "kenny",
      preamble: "test preamble",
      model: firstModel,
      minNewTokens: 1,
      maxNewTokens: 10,
      replyMode: "public",
    });
    assert.deepEqual(notifications(), []);
  });

  it("clears the actor flags when the form is emptied, and reports the missing alias", async () => {
    await actor.update({
      flags: {
        unkenny: { model: firstModel, maxNewTokens: 10, replyMode: "gm" },
      },
    });

    await sheet._updateObject(null, {
      alias: "",
      preamble: "",
      model: "",
      minNewTokens: null,
      maxNewTokens: null,
      replyMode: "",
    });

    assert.deepEqual(actor.flags.unkenny, { alias: "", preamble: "" });
    assert.deepEqual(notifications("error"), [
      game.i18n.localize("unkenny.sheet.settingAliasFailed"),
    ]);
  });
});
