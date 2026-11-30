import { ClearConversationsMenu } from "../apps/clear-conversations.js";
import { getModelToTextMap } from "./models.js";
import { DEFAULT_REPLY_MODE, getReplyModeChoices } from "./reply-mode.js";

function llmParametersAndDefaults() {
  return {
    model: null,
    baseUrl: "",
    customModel: "",
    apiKey: "",
    minNewTokens: 1,
    maxNewTokens: 250,
    replyMode: DEFAULT_REPLY_MODE,
  };
}

function registerGameParameters() {
  const params = llmParametersAndDefaults();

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

  game.settings.register("unkenny", "apiKey", {
    name: game.i18n.localize("unkenny.settings.apiKey"),
    hint: game.i18n.localize("unkenny.settings.apiKeyDescription"),
    scope: "world",
    config: true,
    type: String,
    default: params.apiKey,
  });

  game.settings.register("unkenny", "minNewTokens", {
    name: game.i18n.localize("unkenny.settings.minNewTokens"),
    hint: game.i18n.localize("unkenny.settings.minNewTokensDescription"),
    scope: "world",
    config: true,
    type: Number,
    range: {
      min: 1,
      max: 100,
      step: 1,
    },
    default: params.minNewTokens,
  });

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

export { llmParametersAndDefaults, registerGameParameters };
