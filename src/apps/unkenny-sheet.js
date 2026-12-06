import { getModelToTextMap } from "../scripts/models.js";
import { getReplyModeChoices } from "../scripts/reply-mode.js";

const { DocumentSheetV2, HandlebarsApplicationMixin } =
  foundry.applications.api;

/** The actor flags the sheet edits. An empty field removes its flag; the model, tokens and reply mode then fall back to the world settings. */
const SHEET_FLAGS = [
  "alias",
  "preamble",
  "model",
  "customModel",
  "maxNewTokens",
  "replyMode",
];

/** The alias is written as "@alias" in chat, and only `\w` characters are recognized there. */
const ALIAS_PATTERN = /^\w+$/;

/** Edits an actor's UnKenny flags. Opened from the actor sheet's header controls, by anyone who owns the actor. */
class UnKennySheet extends HandlebarsApplicationMixin(DocumentSheetV2) {
  static DEFAULT_OPTIONS = {
    classes: ["unkenny-sheet", "standard-form"],
    tag: "form",
    position: { width: 520 },
    window: { resizable: true, icon: "fa-solid fa-microchip" },
    form: {
      handler: UnKennySheet.#onSubmit,
      closeOnSubmit: true,
    },
    sheetConfig: false,
  };

  static PARTS = {
    form: { template: "modules/unkenny/apps/unkenny-sheet.hbs" },
    footer: { template: "modules/unkenny/apps/unkenny-sheet-footer.hbs" },
  };

  /** Show the sheet of `actor`, reusing one that is already open. */
  static open(actor) {
    const existing = [...foundry.applications.instances.values()].find(
      (app) => app instanceof UnKennySheet && app.document === actor,
    );
    const sheet = existing ?? new UnKennySheet({ document: actor });
    return sheet.render({ force: true });
  }

  get title() {
    return `${game.i18n.localize("unkenny.sheet.title")}: ${this.document.name}`;
  }

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const flags = this.document.flags?.unkenny ?? {};
    return {
      ...context,
      models: getModelToTextMap(),
      replyModes: getReplyModeChoices(),
      values: Object.fromEntries(
        SHEET_FLAGS.map((key) => [key, flags[key] ?? ""]),
      ),
    };
  }

  /**
   * Validate the alias, then write every flag in a single update. Throwing keeps the sheet open, and
   * ApplicationV2 shows the message as an error.
   */
  static async #onSubmit(_event, _form, formData) {
    if (!this.isEditable) return;
    const data = formData.object;
    const alias = (data.alias ?? "").trim();
    validateAlias(alias, this.document);

    const changes = {};
    for (const key of SHEET_FLAGS) {
      let value = key === "alias" ? alias : data[key];
      if (typeof value === "string" && key !== "preamble") value = value.trim();
      // Number inputs arrive as null when empty.
      changes[key] = value === "" || value == null ? _del : value;
    }
    await this.document.update({ flags: { unkenny: changes } });
  }
}

/** Throw if `alias` cannot be addressed in chat, or if another actor already uses it. An empty alias is allowed: it switches UnKenny off for the actor. */
function validateAlias(alias, actor) {
  if (!alias) return;
  if (!ALIAS_PATTERN.test(alias)) {
    throw new Error(game.i18n.format("unkenny.sheet.invalidAlias", { alias }));
  }
  const lowerCaseAlias = alias.toLowerCase();
  const other = game.actors.find(
    (a) =>
      a.id !== actor.id &&
      (a.getFlag("unkenny", "alias") ?? "").toLowerCase() === lowerCaseAlias,
  );
  if (other) {
    throw new Error(
      game.i18n.format("unkenny.sheet.aliasTaken", { alias, name: other.name }),
    );
  }
}

export { UnKennySheet, validateAlias };
