import { ApiKeysMenu } from "../apps/api-keys.js";
import { ClearConversationsMenu } from "../apps/clear-conversations.js";
import { API_KEY_SETTINGS } from "./api-keys.js";
import { getModelToTextMap } from "./models.js";
import { DEFAULT_REPLY_MODE, getReplyModeChoices } from "./reply-mode.js";

/** Hidden world setting: the data layout of the world, raised by migration.js. */
const SCHEMA_VERSION_SETTING = "schemaVersion";

function llmParametersAndDefaults() {
  return {
    model: null,
    baseUrl: "",
    customModel: "",
    maxNewTokens: 250,
    replyMode: DEFAULT_REPLY_MODE,
  };
}

/** The API keys: client settings, see api-keys.js. */
function registerApiKeys() {
  // Not shown in the settings window, where every user would see them, but in the GM-only menu below.
  for (const key of Object.values(API_KEY_SETTINGS)) {
    game.settings.register("unkenny", key, {
      scope: "client",
      config: false,
      type: String,
      default: "",
    });
  }

  game.settings.registerMenu("unkenny", "apiKeys", {
    name: game.i18n.localize("unkenny.apiKeys.title"),
    label: game.i18n.localize("unkenny.apiKeys.label"),
    hint: game.i18n.localize("unkenny.apiKeys.hint"),
    icon: "fa-solid fa-key",
    type: ApiKeysMenu,
    restricted: true,
  });
}

function registerGameParameters() {
  const params = llmParametersAndDefaults();

  game.settings.register("unkenny", SCHEMA_VERSION_SETTING, {
    scope: "world",
    config: false,
    type: Number,
    default: 0,
  });

  game.settings.register("unkenny", "customModel", {
    name: game.i18n.localize("unkenny.settings.customModel"),
    hint: game.i18n.localize("unkenny.settings.customModelDescription"),
    scope: "world",
    config: true,
    type: String,
    default: params.customModel,
  });

  game.settings.register("unkenny", "model", {
    name: game.i18n.localize("unkenny.settings.model"),
    hint: game.i18n.localize("unkenny.settings.modelDescription"),
    scope: "world",
    config: true,
    type: String,
    choices: getModelToTextMap(),
    default: params.model,
  });

  game.settings.register("unkenny", "baseUrl", {
    name: game.i18n.localize("unkenny.settings.baseUrl"),
    hint: game.i18n.localize("unkenny.settings.baseUrlDescription"),
    scope: "world",
    config: true,
    type: String,
    default: params.baseUrl,
  });

  registerApiKeys();

  game.settings.register("unkenny", "maxNewTokens", {
    name: game.i18n.localize("unkenny.settings.maxNewTokens"),
    hint: game.i18n.localize("unkenny.settings.maxNewTokensDescription"),
    scope: "world",
    config: true,
    type: Number,
    range: {
      min: 1,
      max: 1000,
      step: 1,
    },
    default: params.maxNewTokens,
  });

  game.settings.register("unkenny", "replyMode", {
    name: game.i18n.localize("unkenny.settings.replyMode"),
    hint: game.i18n.localize("unkenny.settings.replyModeDescription"),
    scope: "world",
    config: true,
    type: String,
    choices: getReplyModeChoices(),
    default: params.replyMode,
  });

  game.settings.registerMenu("unkenny", "clearConversations", {
    name: game.i18n.localize("unkenny.chatLog.clearConversations"),
    label: game.i18n.localize("unkenny.settings.clearConversationsLabel"),
    hint: game.i18n.localize("unkenny.settings.clearConversationsDescription"),
    icon: "fa-solid fa-comment-slash",
    type: ClearConversationsMenu,
    restricted: true,
  });
}

export {
  SCHEMA_VERSION_SETTING,
  llmParametersAndDefaults,
  registerGameParameters,
};
