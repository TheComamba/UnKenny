import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  createActor,
  notifications,
  renderTemplate,
  reset,
} from "./helpers/foundry.mjs";
import { UnKennySheet } from "../src/apps/unkenny-sheet.js";
import { getModelsByType } from "../src/scripts/models.js";
import { registerGameParameters } from "../src/scripts/settings.js";

const [firstModel, secondModel] = getModelsByType("openai");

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

  it("offers an empty model first, then the curated models", async () => {
    const context = await sheet.getData();
    assert.equal(context.models[0].model, "");
    assert.equal(context.models[0].text, "");
    assert.ok(context.models.length > 1);
  });

  it("shows nothing for a new actor", async () => {
    const context = await sheet.getData();
    assert.equal(context.alias, "");
    assert.equal(context.preamble, "");
    // Nothing is selected, so the browser shows the first, empty option.
    assert.deepEqual(selected(context.models), []);
    assert.equal(context.minNewTokens, undefined);
    assert.equal(context.maxNewTokens, undefined);
    assert.equal(context.repetitionPenalty, undefined);
    assert.equal(context.temperature, undefined);
    assert.deepEqual(selected(context.prefixes, "key"), ["none"]);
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
          repetitionPenalty: 1.0,
          temperature: 0.5,
          prefix: "talk",
        },
      },
    });

    const context = await sheet.getData();

    assert.equal(context.alias, "test alias");
    assert.equal(context.preamble, "test preamble");
    assert.deepEqual(selected(context.models), [firstModel]);
    assert.equal(context.minNewTokens, 1);
    assert.equal(context.maxNewTokens, 10);
    assert.equal(context.repetitionPenalty, 1.0);
    assert.equal(context.temperature, 0.5);
    assert.deepEqual(selected(context.prefixes, "key"), ["talk"]);
  });

  it("follows a changed model or prefix in the form", async () => {
    await actor.setFlag("unkenny", "model", firstModel);
    const context = await sheet.getData();

    await sheet._onChangeInput({
      target: { name: "model", value: secondModel },
    });
    await sheet._onChangeInput({
      target: { name: "prefix", value: "whisper" },
    });

    assert.deepEqual(selected(context.models), [secondModel]);
    assert.deepEqual(selected(context.prefixes, "key"), ["whisper"]);
  });

  it("stores the submitted form in the actor flags", async () => {
    await sheet._updateObject(null, {
      alias: "kenny",
      preamble: "test preamble",
      model: firstModel,
      minNewTokens: 1,
      maxNewTokens: 10,
      repetitionPenalty: 1.0,
      temperature: 0.5,
      prefix: "talk",
    });

    assert.deepEqual(actor.flags.unkenny, {
      alias: "kenny",
      preamble: "test preamble",
      model: firstModel,
      minNewTokens: 1,
      maxNewTokens: 10,
      repetitionPenalty: 1.0,
      temperature: 0.5,
      prefix: "talk",
    });
    assert.deepEqual(notifications(), []);
  });

  it("clears the actor flags when the form is emptied, and reports the missing alias", async () => {
    await actor.update({
      flags: {
        unkenny: { model: firstModel, temperature: 0.5, prefix: "talk" },
      },
    });

    await sheet._updateObject(null, {
      alias: "",
      preamble: "",
      model: "",
      minNewTokens: null,
      maxNewTokens: null,
      repetitionPenalty: null,
      temperature: null,
      prefix: "none",
    });

    assert.deepEqual(actor.flags.unkenny, { alias: "", preamble: "" });
    assert.deepEqual(notifications("error"), [
      game.i18n.localize("unkenny.sheet.settingAliasFailed"),
    ]);
  });
});
