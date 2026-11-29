// Who sees an NPC's reply. The active GM's client posts every reply (see chat-message-response.js), so the
// audience is taken from the request message, never from `game.user`.

/**
 * The `talk` mode hands the reply to the Talking Actors module (https://github.com/acd-jake/acd-talking-actors),
 * which reads "/talk ..." in its `chatMessage` hook, speaks the text through its TTS connector and posts its own
 * chat message. Without that module, Foundry rejects "/talk" as an unknown chat command.
 */
const TALKING_ACTORS_ID = "acd-talking-actors";
const TALK_COMMAND = "/talk ";

const DEFAULT_REPLY_MODE = "default";
const REPLY_MODES = ["default", "public", "whisper", "gm", "talk"];

function isTalkingActorsActive() {
  return !!game.modules.get(TALKING_ACTORS_ID)?.active;
}

/** The choices for the setting and the sheet; `talk` only while Talking Actors is active. */
function getReplyModeChoices() {
  const modes = REPLY_MODES.filter(
    (mode) => mode !== "talk" || isTalkingActorsActive(),
  );
  return Object.fromEntries(
    modes.map((mode) => [
      mode,
      game.i18n.localize(`unkenny.replyMode.${mode}`),
    ]),
  );
}

let warnedAboutTalkingActors = false;

/** For tests: show the Talking Actors warning again. */
function resetReplyModeWarnings() {
  warnedAboutTalkingActors = false;
}

/**
 * The mode to use for a configured value. An unknown value falls back to `default` with a warning, and so does
 * `talk` while Talking Actors is inactive (warned once per session).
 */
function resolveReplyMode(mode) {
  if (!mode) {
    return DEFAULT_REPLY_MODE;
  }
  if (!REPLY_MODES.includes(mode)) {
    ui.notifications.warn(
      game.i18n.format("unkenny.replyMode.invalid", { mode: String(mode) }),
    );
    return DEFAULT_REPLY_MODE;
  }
  if (mode === "talk" && !isTalkingActorsActive()) {
    if (!warnedAboutTalkingActors) {
      warnedAboutTalkingActors = true;
      ui.notifications.warn(
        game.i18n.format("unkenny.replyMode.talkingActorsInactive", {
          module: "Talking Actors",
        }),
      );
    }
    return DEFAULT_REPLY_MODE;
  }
  return mode;
}

/**
 * The `whisper` recipients of a reply to `request` (a stored ChatMessage), for every mode except `talk`.
 * - `default`: the audience of the request: public if it was public, otherwise its recipients plus its author.
 * - `public`: everyone.
 * - `whisper`: only the author of the request (GMs see whispers anyway).
 * - `gm`: only the GMs.
 */
function replyWhisper(mode, request) {
  const authorId = request.author?.id;
  switch (mode) {
    case "public":
      return [];
    case "whisper":
      return authorId ? [authorId] : [];
    case "gm":
      return ChatMessage.applyMode({ whisper: [] }, "gm").whisper;
    default: {
      const recipients = request.whisper ?? [];
      if (!recipients.length) {
        return [];
      }
      return [...new Set([authorId, ...recipients].filter(Boolean))];
    }
  }
}

export {
  DEFAULT_REPLY_MODE,
  REPLY_MODES,
  TALKING_ACTORS_ID,
  TALK_COMMAND,
  getReplyModeChoices,
  isTalkingActorsActive,
  replyWhisper,
  resetReplyModeWarnings,
  resolveReplyMode,
};
