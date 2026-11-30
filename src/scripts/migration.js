// The one-time migration of a world from UnKenny 2.x. It runs on `ready`, on the active GM's client, and
// raises the hidden `schemaVersion` world setting when done, so it runs once per world. Every step also
// leaves 3.x data alone, so running it twice changes nothing.
//
// The 2.x settings that 3.x no longer registers (`apiKey`, `minNewTokens`, `temperature`,
// `repetitionPenalty`, `prefix`) are read from the stored `Setting` documents: `game.settings.get` throws
// for an unregistered key, and the document keeps the raw value.
//
// Only world actors are migrated; flags on the actor deltas of unlinked tokens keep their 2.x values. Such
// a stale model ID reports an "unknown model" error until the GM picks a model on the sheet.
import { API_KEY_SETTINGS } from "./api-keys.js";
import { escapeHtml } from "./llm.js";
import {
  CUSTOM_CHOICE,
  getModelCapabilities,
  getModelToTextMap,
  getProviderName,
} from "./models.js";
import { SCHEMA_VERSION_SETTING } from "./settings.js";

const SCHEMA_VERSION = 1;

/** The 2.x model IDs, each on a tier of the same provider, so that the copied API key still fits. */
const LEGACY_MODELS = {
  "gpt-4.1-nano": "openai:low",
  "gpt-4.1-mini": "openai:medium",
  "gpt-4o": "openai:medium",
  "gemini-2.5-flash-lite": "google:low",
};

/** The 2.x `prefix` values and the reply mode that does the same (see reply-mode.js). */
const LEGACY_PREFIXES = {
  none: "default",
  whisper: "whisper",
  talk: "talk",
};

const REMOVED_SETTINGS = [
  "apiKey",
  "minNewTokens",
  "temperature",
  "repetitionPenalty",
  "prefix",
];

/** 2.x never wrote an `apiKey` flag, but read one; a key there would be visible to everyone. */
const REMOVED_FLAGS = [
  "apiKey",
  "minNewTokens",
  "temperature",
  "repetitionPenalty",
  "prefix",
];

function isActiveGm() {
  return !!game.user?.isGM && game.users.activeGM?.id === game.user.id;
}

/** The `ready` hook. Only the active GM migrates, and only one who may change world settings. */
async function onReady() {
  if (!isActiveGm() || !game.user.can("SETTINGS_MODIFY")) {
    return;
  }
  try {
    await migrateWorld();
  } catch (error) {
    console.error(error);
    ui.notifications.error(
      game.i18n.format("unkenny.migration.failed", {
        error: String(error?.message ?? error),
      }),
    );
  }
}

/**
 * Migrate the world if its schema version is older than this module's.
 * @returns {Promise<string[]>} What changed, as plain text lines; also posted to the GMs.
 */
async function migrateWorld() {
  if (game.settings.get("unkenny", SCHEMA_VERSION_SETTING) >= SCHEMA_VERSION) {
    return [];
  }
  const changes = [];
  const worldCustomModel = game.settings.get("unkenny", "customModel");

  const legacyWorldModel = await migrateWorldModel(worldCustomModel, changes);
  const legacyActorModels = await migrateActors(worldCustomModel, changes);
  await migrateWorldPrefix(changes);
  await migrateApiKey(legacyWorldModel, legacyActorModels, changes);
  await removeSettings(changes);

  await game.settings.set("unkenny", SCHEMA_VERSION_SETTING, SCHEMA_VERSION);
  if (changes.length) {
    await postSummary(changes);
  }
  return changes;
}

/* -------------------------------------------- */
/*  Models                                      */
/* -------------------------------------------- */

function isModelChoice(value) {
  return value === CUSTOM_CHOICE || !!getModelCapabilities(value);
}

/**
 * The 3.x choice for a stored model value. A 3.x choice stays; an ID equal to the custom model becomes
 * "custom"; any other ID becomes null ("unset").
 */
function migrateModelValue(value, customModel) {
  if (value == null || value === "" || isModelChoice(value)) {
    return value;
  }
  if (Object.hasOwn(LEGACY_MODELS, value)) {
    return LEGACY_MODELS[value];
  }
  if (customModel && value === customModel) {
    return CUSTOM_CHOICE;
  }
  return null;
}

/** The provider whose key a 2.x model used: its own, or the custom endpoint for any uncurated ID. */
function legacyProvider(modelId) {
  return Object.hasOwn(LEGACY_MODELS, modelId)
    ? LEGACY_MODELS[modelId].split(":")[0]
    : "custom";
}

function modelText(choice) {
  return getModelToTextMap()[choice] ?? choice;
}

function storedSetting(key) {
  return game.settings.storage.get("world").getSetting(`unkenny.${key}`);
}

/** @returns {string|null} The 2.x model ID of the world setting, if it had one. */
async function migrateWorldModel(customModel, changes) {
  const stored = storedSetting("model");
  const value = stored?.value;
  const migrated = migrateModelValue(value, customModel);
  if (migrated === value) {
    return null;
  }
  if (migrated) {
    await game.settings.set("unkenny", "model", migrated);
    changes.push(
      game.i18n.format("unkenny.migration.worldModel", {
        old: value,
        new: modelText(migrated),
      }),
    );
  } else {
    await stored.delete();
    changes.push(
      game.i18n.format("unkenny.migration.worldModelUnset", { old: value }),
    );
  }
  return value;
}

/**
 * Migrate the flags of every world actor, in one batched update.
 * @returns {string[]} The 2.x model IDs found in actor flags.
 */
async function migrateActors(worldCustomModel, changes) {
  const updates = [];
  const legacyModels = [];
  const removedFlags = new Set();

  for (const actor of game.actors) {
    const flags = actor.flags?.unkenny;
    if (!flags) continue;
    const update = {};

    if ("model" in flags) {
      const value = flags.model;
      const migrated = migrateModelValue(
        value,
        flags.customModel || worldCustomModel,
      );
      if (migrated !== value) {
        legacyModels.push(value);
        update.model = migrated ?? _del;
        changes.push(
          migrated
            ? game.i18n.format("unkenny.migration.actorModel", {
                name: actor.name,
                old: value,
                new: modelText(migrated),
              })
            : game.i18n.format("unkenny.migration.actorModelUnset", {
                name: actor.name,
                old: value,
              }),
        );
      }
    }

    const replyMode = LEGACY_PREFIXES[flags.prefix];
    if (replyMode && flags.replyMode == null) {
      update.replyMode = replyMode;
      changes.push(
        game.i18n.format("unkenny.migration.actorReplyMode", {
          name: actor.name,
          old: flags.prefix,
          new: game.i18n.localize(`unkenny.replyMode.${replyMode}`),
        }),
      );
    }

    for (const key of REMOVED_FLAGS) {
      if (key in flags) {
        update[key] = _del;
        removedFlags.add(key);
      }
    }

    if (Object.keys(update).length) {
      updates.push({ _id: actor.id, flags: { unkenny: update } });
    }
  }

  if (updates.length) {
    await Actor.implementation.updateDocuments(updates);
  }
  if (removedFlags.size) {
    changes.push(
      game.i18n.format("unkenny.migration.removedFlags", {
        flags: [...removedFlags].join(", "),
      }),
    );
  }
  return legacyModels;
}

/* -------------------------------------------- */
/*  Reply mode, API key, removed settings       */
/* -------------------------------------------- */

/** The world `prefix` becomes the world `replyMode`, unless a reply mode is already stored. */
async function migrateWorldPrefix(changes) {
  const replyMode = LEGACY_PREFIXES[storedSetting("prefix")?.value];
  if (!replyMode || storedSetting("replyMode")) {
    return;
  }
  if (replyMode === game.settings.get("unkenny", "replyMode")) {
    return;
  }
  await game.settings.set("unkenny", "replyMode", replyMode);
  changes.push(
    game.i18n.format("unkenny.migration.worldReplyMode", {
      old: storedSetting("prefix").value,
      new: game.i18n.localize(`unkenny.replyMode.${replyMode}`),
    }),
  );
}

/**
 * The provider the 2.x world key was used for: that of the world model, or else the one provider all actor
 * models share. null when it cannot be told.
 */
function legacyKeyProvider(legacyWorldModel, legacyActorModels) {
  if (legacyWorldModel) {
    return legacyProvider(legacyWorldModel);
  }
  const worldModel = storedSetting("model")?.value;
  if (worldModel === CUSTOM_CHOICE) {
    return "custom";
  }
  if (worldModel && isModelChoice(worldModel)) {
    return getModelCapabilities(worldModel).provider;
  }
  const providers = new Set(legacyActorModels.map(legacyProvider));
  return providers.size === 1 ? [...providers][0] : null;
}

/**
 * Move the world `apiKey`, which every player's client received, into this browser's key for the provider
 * it was used with. A key already entered there is kept.
 */
async function migrateApiKey(legacyWorldModel, legacyActorModels, changes) {
  const apiKey = storedSetting("apiKey")?.value;
  if (!apiKey) {
    return;
  }
  const provider = legacyKeyProvider(legacyWorldModel, legacyActorModels);
  const setting = API_KEY_SETTINGS[provider];
  if (!setting) {
    changes.push(game.i18n.localize("unkenny.migration.apiKeyDropped"));
    return;
  }
  const providerName =
    getProviderName(provider) ?? game.i18n.localize("unkenny.apiKeys.custom");
  if (game.settings.get("unkenny", setting)) {
    changes.push(
      game.i18n.format("unkenny.migration.apiKeyKept", {
        provider: providerName,
      }),
    );
    return;
  }
  await game.settings.set("unkenny", setting, String(apiKey));
  changes.push(
    game.i18n.format("unkenny.migration.apiKeyMoved", {
      provider: providerName,
    }),
  );
}

/** Delete the stored world values of the settings 3.x no longer has, the API key included. */
async function removeSettings(changes) {
  const removed = [];
  for (const key of REMOVED_SETTINGS) {
    const stored = storedSetting(key);
    if (stored) {
      await stored.delete();
      removed.push(key);
    }
  }
  if (removed.length) {
    changes.push(
      game.i18n.format("unkenny.migration.removedSettings", {
        settings: removed.join(", "),
      }),
    );
  }
}

/* -------------------------------------------- */
/*  Summary                                     */
/* -------------------------------------------- */

async function postSummary(changes) {
  const items = changes.map((line) => `<li>${escapeHtml(line)}</li>`).join("");
  const title = escapeHtml(game.i18n.localize("unkenny.migration.title"));
  await ChatMessage.implementation.create({
    content: `<p><strong>${title}</strong></p><ul>${items}</ul>`,
    speaker: { alias: "UnKenny" },
    whisper: ChatMessage.applyMode({ whisper: [] }, "gm").whisper,
  });
}

export { LEGACY_MODELS, SCHEMA_VERSION, migrateWorld, onReady };
