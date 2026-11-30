import { API_KEY_SETTINGS } from "../scripts/api-keys.js";
import { getProviderName } from "../scripts/models.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * The "API keys" settings menu, GM only. The keys are client settings (see scripts/api-keys.js), so this form edits
 * the keys stored in the current browser.
 */
class ApiKeysMenu extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "unkenny-api-keys",
    classes: ["unkenny-api-keys", "standard-form"],
    tag: "form",
    position: { width: 480 },
    window: { title: "unkenny.apiKeys.title", icon: "fa-solid fa-key" },
    form: {
      handler: ApiKeysMenu.#onSubmit,
      closeOnSubmit: true,
    },
  };

  static PARTS = {
    form: { template: "modules/unkenny/apps/api-keys.hbs" },
    footer: { template: "modules/unkenny/apps/unkenny-sheet-footer.hbs" },
  };

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    return {
      ...context,
      rootId: this.id,
      keys: Object.entries(API_KEY_SETTINGS).map(([provider, setting]) => ({
        name: setting,
        label:
          getProviderName(provider) ??
          game.i18n.localize("unkenny.apiKeys.custom"),
        value: game.settings.get("unkenny", setting) ?? "",
      })),
    };
  }

  static async #onSubmit(_event, _form, formData) {
    const data = formData.object;
    for (const setting of Object.values(API_KEY_SETTINGS)) {
      if (!(setting in data)) continue;
      await game.settings.set(
        "unkenny",
        setting,
        String(data[setting] ?? "").trim(),
      );
    }
  }
}

export { ApiKeysMenu };
