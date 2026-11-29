import {
  getConversationWithFlagSync,
  getRequesterId,
} from "./collecting-chat-messages.js";

function getNameOfActor(id) {
  for (const actor of game.actors) {
    if (actor.id === id) {
      return actor.name;
    }
  }
  ui.notifications.error(
    game.i18n.format("unkenny.chatMessage.actorIdNotFound", { id: id }),
  );
}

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

  const unkennyMarker = `
      <p style="opacity: 0.5; font-size: 10px;">
        ${game.i18n.format("unkenny.chatMessage.marker", { audience: audience })}
      </p>
    `;

  const messageContent = html.find(".message-content");
  if (messageContent) {
    messageContent.prepend(unkennyMarker);
  }
}

export { adjustHtml };
