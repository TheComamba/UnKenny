// The flags that tie chat messages to a conversation with an UnKenny actor, and the conversation sent to the
// model.

/** On requests and replies: the id of the actor the message talks with. */
const CONVERSATION_FLAG = "conversationWith";
/** On replies: true. A reply is never answered itself. */
const RESPONSE_FLAG = "isResponse";
/** On replies: the id of the user whose request it answers (the reply's author is the GM who generated it). */
const REQUESTER_FLAG = "requester";

function getUnKennyFlags(message) {
  return message?.flags?.unkenny ?? {};
}

function getConversationWithFlagSync(message) {
  return getUnKennyFlags(message)[CONVERSATION_FLAG];
}

function isResponse(message) {
  return !!getUnKennyFlags(message)[RESPONSE_FLAG];
}

function getRequesterId(message) {
  return getUnKennyFlags(message)[REQUESTER_FLAG];
}

/**
 * Chat message content is HTML. The model gets the text, with line breaks for `<br>` and paragraphs. DOMParser
 * builds an inert document, so nothing in the content is loaded or executed.
 */
function htmlToText(html) {
  if (typeof html !== "string" || !html) {
    return "";
  }
  const withBreaks = html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6])>/gi, "$&\n");
  const doc = new DOMParser().parseFromString(withBreaks, "text/html");
  return doc.body.textContent.trim();
}

function collectPreviousMessages(actor, excludedMessage = null) {
  return game.messages.contents.filter(
    (m) =>
      m.id !== excludedMessage?.id &&
      getConversationWithFlagSync(m) === actor.id,
  );
}

function sortMessages(messages) {
  return messages.sort((a, b) => a.timestamp - b.timestamp);
}

function messagesOrganisedForTemplate(
  actor,
  previousMessages,
  newMessageContent,
) {
  const preamble = actor.getFlag("unkenny", "preamble");
  if (!preamble) {
    const errorMessage = game.i18n.format("unkenny.chatMessage.noPreamble", {
      name: actor.name,
    });
    ui.notifications.error(errorMessage);
    return [];
  }

  const messages = [];
  messages.push({
    role: "system",
    content: preamble,
  });
  previousMessages.forEach((message) => {
    let role = "user";
    const speaker = message._source.speaker;
    if (speaker && speaker.actor === actor.id) {
      role = "assistant";
    }
    messages.push({
      role: role,
      content: htmlToText(message.content),
    });
  });
  messages.push({
    role: "user",
    content: newMessageContent,
  });
  return messages;
}

/**
 * The conversation with `actor` for the model: the preamble, the earlier messages in order, and
 * `newMessageContent` (plain text) last. `request` is the stored request message; it is left out of the history
 * because `newMessageContent` already stands for it.
 */
function collectChatMessages(actor, newMessageContent, request = null) {
  const previousMessages = collectPreviousMessages(actor, request);
  sortMessages(previousMessages);
  return messagesOrganisedForTemplate(
    actor,
    previousMessages,
    newMessageContent,
  );
}

async function removeMessageFromUnKennyConversation(message) {
  await message.unsetFlag("unkenny", CONVERSATION_FLAG);
}

/** Remove every message in `messages` from its conversation, in one batched update. */
async function removeAllMessagesFromUnKennyConversation(messages) {
  const updates = messages
    .filter((message) => getConversationWithFlagSync(message))
    .map((message) => ({
      _id: message.id,
      flags: { unkenny: { [CONVERSATION_FLAG]: _del } },
    }));
  if (!updates.length) return [];
  return ChatMessage.implementation.updateDocuments(updates);
}

export {
  CONVERSATION_FLAG,
  REQUESTER_FLAG,
  RESPONSE_FLAG,
  collectChatMessages,
  collectPreviousMessages,
  getConversationWithFlagSync,
  getRequesterId,
  htmlToText,
  isResponse,
  messagesOrganisedForTemplate,
  removeAllMessagesFromUnKennyConversation,
  removeMessageFromUnKennyConversation,
  sortMessages,
};
