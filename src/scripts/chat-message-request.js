import {
  CONVERSATION_FLAG,
  REQUESTER_FLAG,
  RESPONSE_FLAG,
  isResponse,
} from "./collecting-chat-messages.js";
import { claimPendingTalkReply } from "./chat-message-response.js";

function findAdressedAlias(message) {
  if (!message || typeof message !== "string") {
    return null;
  }
  const regex = /@(\w+)/;
  const match = message.match(regex);
  return match ? match[1].toLowerCase() : null;
}

function actorHasAlias(actor, alias) {
  if (
    typeof alias !== "string" ||
    typeof actor !== "object" ||
    actor === null
  ) {
    console.error("actorHasAlias called with invalid arguments");
    return false;
  }

  if (!alias) {
    return false;
  }

  const lowerCaseAlias = alias.toLowerCase();
  const actorAlias = (actor.getFlag("unkenny", "alias") ?? "").toLowerCase();

  return actorAlias === lowerCaseAlias;
}

function findAdressedActor(message) {
  const alias = findAdressedAlias(message);
  if (!alias) {
    return null;
  }
  if (!findActorsWithAlias(alias).length) {
    const errorMessage = game.i18n.format(
      "unkenny.chatMessage.actorAliasNotFound",
      { alias: alias },
    );
    ui.notifications.error(errorMessage);
    return null;
  }
  return findActorWithAlias(alias);
}

function findActorsWithAlias(alias) {
  return game.actors.filter((actor) => actorHasAlias(actor, alias));
}

/** The one actor with `alias`, or null. Several actors with the alias are reported as an error. */
function findActorWithAlias(alias) {
  const actorsWithAlias = findActorsWithAlias(alias);
  if (actorsWithAlias.length === 0) {
    return null;
  } else if (actorsWithAlias.length === 1) {
    return actorsWithAlias[0];
  } else {
    const actorNames = actorsWithAlias.map((actor) => actor.name);
    const errorMessage = game.i18n.format(
      "unkenny.chatMessage.multipleActors",
      { alias: alias, names: actorNames.join(", ") },
    );
    ui.notifications.error(errorMessage);
    return null;
  }
}

/**
 * The `preCreateChatMessage` hook, on the client that creates the message. Foundry does not await hooks, so
 * everything here is synchronous. It flags a message that addresses an UnKenny actor ("@alias ..."), and a
 * Talking Actors message that carries a reply (see `postResponse`). The reply itself is triggered by the
 * `createChatMessage` hook on the active GM's client, once the message is stored.
 */
function onPreCreateChatMessage(message, _data, _options, _userId) {
  if (isResponse(message)) {
    return;
  }
  const pendingReply = claimPendingTalkReply(message);
  if (pendingReply) {
    message.updateSource({
      flags: {
        unkenny: {
          [CONVERSATION_FLAG]: pendingReply.actorId,
          [RESPONSE_FLAG]: true,
          [REQUESTER_FLAG]: pendingReply.requesterId,
        },
      },
    });
    return;
  }

  const actor = findAdressedActor(message.content);
  if (!actor) {
    return;
  }
  message.updateSource({
    flags: { unkenny: { [CONVERSATION_FLAG]: actor.id } },
  });
  if (!game.users.activeGM) {
    ui.notifications.warn(
      game.i18n.format("unkenny.chatMessage.noActiveGm", { name: actor.name }),
    );
  }
}

export {
  actorHasAlias,
  findActorWithAlias,
  findAdressedActor,
  findAdressedAlias,
  onPreCreateChatMessage,
};
