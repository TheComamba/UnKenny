import { getModelCapabilities } from "./models.js";

/**
 * The setting that holds each provider's API key (see models.js for the providers). The keys are client
 * settings: Foundry keeps them in the browser's localStorage and never sends them to the server. World and
 * user settings would not do, because the server sends both to every client, players included (v14 builds
 * the world data from the unfiltered `Setting` collection). Replies are generated in the active GM's browser
 * (chat-message-response.js), so the keys must be entered there, once per GM device.
 */
const API_KEY_SETTINGS = {
  openai: "openaiApiKey",
  anthropic: "anthropicApiKey",
  google: "geminiApiKey",
  mistral: "mistralApiKey",
  custom: "customApiKey",
};

/** The API key for the model `choice` from this browser, or "" if none is entered or the choice is unknown. */
function getApiKey(choice, customModel) {
  const provider = getModelCapabilities(choice, customModel)?.provider;
  const key = API_KEY_SETTINGS[provider];
  return key ? (game.settings.get("unkenny", key) ?? "") : "";
}

export { API_KEY_SETTINGS, getApiKey };
