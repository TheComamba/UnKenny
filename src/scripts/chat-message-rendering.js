import {
  getConversationWithFlagSync,
  getRequesterId,
} from "./collecting-chat-messages.js";

function getNameOfActor(id) {
  const actor = game.actors.get(id);
  if (actor) {
    return actor.name;
  }
  ui.notifications.error(
    game.i18n.format("unkenny.chatMessage.actorIdNotFound", { id: id }),
  );
}

/** `renderChatMessageHTML`: mark a message that belongs to an UnKenny conversation with the other party's name. */
function adjustHtml(message, html) {
  const conversationWith = getConversationWithFlagSync(message);
  if (!conversationWith) {
    return;
  }
  const hasSpeaker = message.speaker?.actor === conversationWith;

  let audience;
  if (hasSpeaker) {
    // Replies are posted by the GM; the requester flag names the user they answer. 2.x replies lack the flag,
    // but their author was the requester.
    const requester = game.users.get(getRequesterId(message));
    audience = requester?.name ?? message.author?.name;
  } else {
    audience = getNameOfActor(conversationWith);
  }

  if (!audience) {
    return;
  }

  const content = html.querySelector(".message-content");
  if (!content) {
    return;
  }
  const marker = document.createElement("p");
  marker.className = "unkenny-marker";
  // Text, not HTML: user and actor names are not markup.
  marker.textContent = game.i18n.format("unkenny.chatMessage.marker", {
    audience: audience,
  });
  content.prepend(marker);
}

export { adjustHtml };
