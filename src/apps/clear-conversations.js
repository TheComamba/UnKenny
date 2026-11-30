import { removeAllMessagesFromUnKennyConversation } from "../scripts/collecting-chat-messages.js";

const { ApplicationV2, DialogV2 } = foundry.applications.api;

/**
 * The "Clear UnKenny conversations" settings menu. `registerMenu` needs an application class; this one shows
 * only a confirmation dialog, and clears the conversation flags of every chat message if the GM agrees.
 */
class ClearConversationsMenu extends ApplicationV2 {
  async render() {
    const confirmed = await DialogV2.confirm({
      window: { title: "unkenny.chatLog.clearConversations" },
      content: `<p>${game.i18n.localize("unkenny.chatLog.clearConversationsConfirmation")}</p>`,
    });
    if (confirmed) {
      await removeAllMessagesFromUnKennyConversation(game.messages.contents);
    }
    return this;
  }
}

export { ClearConversationsMenu };
