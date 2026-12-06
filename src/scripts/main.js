import { UnKennySheet } from "../apps/unkenny-sheet.js";
import {
  getConversationWithFlagSync,
  removeMessageFromUnKennyConversation,
} from "./collecting-chat-messages.js";
import { registerGameParameters } from "./settings.js";
import { adjustHtml } from "./chat-message-rendering.js";
import { onPreCreateChatMessage } from "./chat-message-request.js";
import { onCreateChatMessage } from "./chat-message-response.js";
import { onReady } from "./migration.js";

// CONFIG.debug.hooks = true;

const UNKENNY_ICON = "fa-solid fa-microchip";
const REMOVE_FROM_CONVERSATION_ICON = "fa-solid fa-comment-slash";

function setupHooks() {
  // Not on init: Foundry loads the translations after init, and the model choices are localized text.
  Hooks.once("i18nInit", registerGameParameters);
  // Worlds saved by UnKenny 2.x: once, on the active GM's client.
  Hooks.once("ready", onReady);

  // Document hooks instead of a ChatMessage subclass: other modules may replace the class as well.
  Hooks.on("preCreateChatMessage", onPreCreateChatMessage);
  Hooks.on("createChatMessage", onCreateChatMessage);

  // ApplicationV2 actor sheets: the entry lands in the header's controls menu.
  Hooks.on("getHeaderControlsActorSheetV2", (app, controls) => {
    controls.push({
      icon: UNKENNY_ICON,
      label: "unkenny.sheet.title",
      action: "unkenny",
      visible: () => app.document.isOwner,
      onClick: () => UnKennySheet.open(app.document),
    });
  });

  // Systems whose actor sheets are still AppV1. The hook disappears with AppV1 in v16.
  Hooks.on("getActorSheetHeaderButtons", (sheet, buttons) => {
    const actor = sheet.document ?? sheet.object;
    if (!actor.isOwner) return;
    buttons.unshift({
      label: game.i18n.localize("unkenny.sheet.title"),
      class: "modify-UnKenniness",
      icon: UNKENNY_ICON,
      onclick: () => UnKennySheet.open(actor),
    });
  });

  Hooks.on("renderChatMessageHTML", (message, html) => {
    adjustHtml(message, html);
  });

  Hooks.on("getChatMessageContextOptions", (_app, options) => {
    options.push({
      label: "unkenny.chatLog.removeFromConversation",
      icon: REMOVE_FROM_CONVERSATION_ICON,
      visible: (li) => {
        const message = game.messages.get(li.dataset.messageId);
        return !!getConversationWithFlagSync(message);
      },
      onClick: (_event, li) => {
        const message = game.messages.get(li.dataset.messageId);
        return removeMessageFromUnKennyConversation(message);
      },
    });
  });
}

setupHooks();

export { setupHooks };
