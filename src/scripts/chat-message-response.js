// Generating and posting an NPC's reply. Only the active GM's client does this, so the API key never has to
// reach a player's client, and every request is answered exactly once.
import {
  CONVERSATION_FLAG,
  REQUESTER_FLAG,
  RESPONSE_FLAG,
  collectChatMessages,
  getConversationWithFlagSync,
  htmlToText,
  isResponse,
} from "./collecting-chat-messages.js";
import { getGenerationParameters, getResponseFromLlm } from "./llm.js";
import {
  DEFAULT_REPLY_MODE,
  TALK_COMMAND,
  replyWhisper,
  resolveReplyMode,
} from "./reply-mode.js";

/**
 * Replies handed to Talking Actors, which posts them as its own messages without UnKenny's flags. Each entry
 * waits for the message spoken by its actor (claimed in `preCreateChatMessage`) and expires if none arrives,
 * for example when Talking Actors is set not to post to the chat.
 */
const pendingTalkReplies = new Set();
const PENDING_TALK_REPLY_LIFETIME_MS = 5_000;

function prunePendingTalkReplies() {
  const now = Date.now();
  for (const entry of pendingTalkReplies) {
    if (entry.expires <= now) {
      pendingTalkReplies.delete(entry);
    }
  }
}

/** The pending Talking Actors reply that `message` carries, removed from the pending set; or null. */
function claimPendingTalkReply(message) {
  prunePendingTalkReplies();
  const actorId = message?.speaker?.actor;
  if (!actorId) {
    return null;
  }
  for (const entry of pendingTalkReplies) {
    if (entry.actorId === actorId) {
      pendingTalkReplies.delete(entry);
      return entry;
    }
  }
  return null;
}

function replaceAlias(message, alias, actorName) {
  if (!message || !alias || !actorName) {
    return message;
  }
  const aliasReplacement = new RegExp("@" + alias, "gi");
  message = message.replace(aliasReplacement, actorName);
  message = message.trim();
  return message;
}

function isActiveGm() {
  return !!game.user && game.users.activeGM?.id === game.user.id;
}

/**
 * The `createChatMessage` hook, which runs on every client once the message is stored. The active GM answers
 * each request to an UnKenny actor; replies are never answered.
 * @returns {Promise<void>|undefined} The pending reply, for tests; Foundry ignores it.
 */
function onCreateChatMessage(message, _options, _userId) {
  if (!isActiveGm()) {
    return;
  }
  if (!getConversationWithFlagSync(message) || isResponse(message)) {
    return;
  }
  return triggerResponse(message).catch((error) => {
    console.error(error);
    ui.notifications.error(
      game.i18n.format("unkenny.chatMessage.replyFailed", {
        error: String(error?.message ?? error),
      }),
    );
  });
}

/** Generate and post the reply to `request`, a stored chat message flagged with `conversationWith`. */
async function triggerResponse(request) {
  const actorId = getConversationWithFlagSync(request);
  const actor = game.actors.get(actorId);
  if (!actor) {
    const errorMessage = game.i18n.format(
      "unkenny.chatMessage.actorIdNotFound",
      { id: actorId },
    );
    ui.notifications.error(errorMessage);
    return;
  }

  const parameters = await getGenerationParameters(actor);
  if (!parameters) {
    return;
  }

  const alias = actor.getFlag("unkenny", "alias");
  const text = replaceAlias(htmlToText(request.content), alias, actor.name);
  const messages = collectChatMessages(actor, text, request);
  if (!messages.length) {
    return;
  }

  const response = await getResponseFromLlm(parameters, messages);
  if (response === undefined) {
    return;
  }
  if (!response.trim()) {
    const errorMessage = game.i18n.localize("unkenny.chatMessage.noResponse");
    ui.notifications.error(errorMessage);
    return;
  }

  const mode = resolveReplyMode(parameters.replyMode);
  await postResponse(response, actor, request, mode);
}

/**
 * Post `response` (HTML-escaped text) as a message spoken by `actor`, answering `request`.
 * @param {string} mode A resolved reply mode, see reply-mode.js.
 */
async function postResponse(
  response,
  actor,
  request,
  mode = DEFAULT_REPLY_MODE,
) {
  const content = response.replace(/\n/g, "<br>");
  const speaker = ChatMessage.getSpeaker({ actor });
  const requesterId = request?.author?.id ?? null;

  if (mode === "talk") {
    await postTalkResponse(content, actor, speaker, requesterId);
    return;
  }

  await ChatMessage.implementation.create({
    content,
    speaker,
    whisper: replyWhisper(mode, request),
    flags: {
      unkenny: {
        [CONVERSATION_FLAG]: actor.id,
        [RESPONSE_FLAG]: true,
        [REQUESTER_FLAG]: requesterId,
      },
    },
  });
}

/**
 * Hand the reply to Talking Actors. It only sees text that passes through `ChatLog#processMessage`, which fires
 * its `chatMessage` hook; it then speaks the text and creates a new message from the speaker, dropping any flags.
 * It starts that creation without awaiting it, so the message can reach `preCreateChatMessage` after
 * `processMessage` has returned; the pending entry covers both orders.
 */
async function postTalkResponse(content, actor, speaker, requesterId) {
  prunePendingTalkReplies();
  const entry = {
    actorId: actor.id,
    requesterId,
    expires: Date.now() + PENDING_TALK_REPLY_LIFETIME_MS,
  };
  pendingTalkReplies.add(entry);
  try {
    await ui.chat.processMessage(TALK_COMMAND + content, { speaker });
  } catch (error) {
    pendingTalkReplies.delete(entry);
    throw error;
  }
}

export {
  claimPendingTalkReply,
  onCreateChatMessage,
  postResponse,
  replaceAlias,
  triggerResponse,
};
