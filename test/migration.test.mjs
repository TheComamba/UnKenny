import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  createActor,
  createUser,
  env,
  notifications,
  reset,
  storeSetting,
} from "./helpers/foundry.mjs";
import {
  SCHEMA_VERSION,
  migrateWorld,
  onReady,
} from "../src/scripts/migration.js";
import {
  SCHEMA_VERSION_SETTING,
  registerGameParameters,
} from "../src/scripts/settings.js";

beforeEach(() => {
  reset();
  registerGameParameters();
});

const stored = (key) =>
  game.settings.storage.get("world").getSetting(`unkenny.${key}`);
const clientKey = (key) =>
  game.settings.storage.get("client").getItem(`unkenny.${key}`);

/** World settings as UnKenny 2.1 stored them. */
function store2xSettings(values) {
  for (const [key, value] of Object.entries(values))
    storeSetting(`unkenny.${key}`, value);
}

/** Everything the migration may touch, to compare before and after a second run. */
function snapshot() {
  return JSON.stringify({
    world: game.settings.storage
      .get("world")
      .map(({ key, value, user }) => ({ key, value, user }))
      .sort((a, b) => a.key.localeCompare(b.key)),
    actors: game.actors.map((a) => ({ id: a.id, flags: a.flags })),
    keys: ["openaiApiKey", "geminiApiKey", "customApiKey"].map(clientKey),
    messages: game.messages.size,
  });
}

describe("migrating a 2.x world", () => {
  let nano, local, retired, gemini, plain, current;

  beforeEach(() => {
    store2xSettings({
      model: "gpt-4o",
      customModel: "llama-local",
      apiKey: "sk-old",
      minNewTokens: 5,
      maxNewTokens: 300,
      temperature: 1,
      repetitionPenalty: 0,
      prefix: "whisper",
    });
    nano = createActor("Nano", {
      alias: "nano",
      preamble: "p",
      model: "gpt-4.1-nano",
      minNewTokens: 3,
      temperature: 0.5,
      repetitionPenalty: 0.2,
      prefix: "talk",
    });
    local = createActor("Local", { alias: "local", model: "llama-local" });
    retired = createActor("Retired", {
      alias: "retired",
      model: "mixtral-8x7b",
      customModel: "something-else",
    });
    gemini = createActor("Gemini", {
      alias: "gemini",
      model: "gemini-2.5-flash-lite",
      prefix: "none",
    });
    plain = createActor("Plain");
    current = createActor("Current", {
      alias: "current",
      model: "anthropic:low",
      replyMode: "gm",
      prefix: "whisper",
    });
  });

  it("maps the world model to a tier of the same provider", async () => {
    await migrateWorld();
    assert.equal(game.settings.get("unkenny", "model"), "openai:medium");
  });

  it("maps every actor's model, and unsets the models without a successor", async () => {
    await migrateWorld();
    assert.equal(nano.flags.unkenny.model, "openai:low");
    assert.equal(local.flags.unkenny.model, "custom");
    assert.equal("model" in retired.flags.unkenny, false);
    assert.equal(retired.flags.unkenny.customModel, "something-else");
    assert.equal(gemini.flags.unkenny.model, "google:low");
    assert.equal(current.flags.unkenny.model, "anthropic:low");
  });

  it("maps the prefix to the reply mode, keeping a reply mode that is already set", async () => {
    await migrateWorld();
    assert.equal(game.settings.get("unkenny", "replyMode"), "whisper");
    assert.equal(nano.flags.unkenny.replyMode, "talk");
    assert.equal(gemini.flags.unkenny.replyMode, "default");
    assert.equal(current.flags.unkenny.replyMode, "gm");
    assert.equal(local.flags.unkenny.replyMode, undefined);
  });

  it("removes the flags UnKenny no longer uses, in one batched update, and keeps the rest", async () => {
    await migrateWorld();
    assert.deepEqual(nano.flags.unkenny, {
      alias: "nano",
      preamble: "p",
      model: "openai:low",
      replyMode: "talk",
    });
    assert.equal("prefix" in current.flags.unkenny, false);
    assert.deepEqual(plain.flags, {});
    assert.equal(env.batches.length, 1);
    assert.equal(env.batches[0].documentName, "Actor");
    assert.equal(env.updates.length, 0);
  });

  it("removes the stored values of the removed settings and keeps the others", async () => {
    await migrateWorld();
    for (const key of [
      "apiKey",
      "minNewTokens",
      "temperature",
      "repetitionPenalty",
      "prefix",
    ])
      assert.equal(stored(key), undefined, key);
    assert.equal(game.settings.get("unkenny", "maxNewTokens"), 300);
    assert.equal(game.settings.get("unkenny", "customModel"), "llama-local");
  });

  it("moves the world API key into this browser's key for the old model's provider", async () => {
    await migrateWorld();
    assert.equal(game.settings.get("unkenny", "openaiApiKey"), "sk-old");
    assert.equal(game.settings.get("unkenny", "geminiApiKey"), "");
    assert.equal(stored("apiKey"), undefined);
  });

  it("raises the schema version", async () => {
    assert.equal(game.settings.get("unkenny", SCHEMA_VERSION_SETTING), 0);
    await migrateWorld();
    assert.equal(
      game.settings.get("unkenny", SCHEMA_VERSION_SETTING),
      SCHEMA_VERSION,
    );
  });

  it("posts one summary of the changes, to the GMs only", async () => {
    const player = createUser("Player");
    const changes = await migrateWorld();

    assert.equal(game.messages.size, 1);
    const [message] = game.messages;
    assert.deepEqual(message.whisper, [game.user.id]);
    assert.ok(!message.whisper.includes(player.id));
    assert.equal(message.speaker.alias, "UnKenny");
    const items = [...message.content.matchAll(/<li>/g)];
    assert.equal(items.length, changes.length);
    assert.ok(message.content.includes("UnKenny 3.0 updated this world:"));
    for (const expected of [
      'World model "gpt-4o" is now OpenAI: Medium',
      'Nano: model "gpt-4.1-nano" is now OpenAI: Low',
      'Local: model "llama-local" is now Custom model',
      'Retired: model "mixtral-8x7b" is no longer offered',
      'The world prefix "whisper" is now the reply mode "Whisper to the requesting user".',
      'Nano: prefix "talk" is now the reply mode',
      "Removed actor flags UnKenny no longer uses: minNewTokens, temperature, repetitionPenalty, prefix.",
      "Removed world settings UnKenny no longer uses: apiKey, minNewTokens, temperature, repetitionPenalty, prefix.",
      "as the OpenAI key.",
    ])
      assert.ok(
        changes.some((line) => line.includes(expected)),
        `missing: ${expected}\n${changes.join("\n")}`,
      );
    assert.ok(!message.content.includes("sk-old"));
    assert.deepEqual(notifications(), []);
  });

  it("changes nothing on a second run", async () => {
    await migrateWorld();
    const before = snapshot();
    const batches = env.batches.length;

    assert.deepEqual(await migrateWorld(), []);
    assert.equal(snapshot(), before);
    assert.equal(env.batches.length, batches);
  });

  it("changes nothing on a second run even if the schema version were lost", async () => {
    await migrateWorld();
    const before = snapshot();
    await game.settings.set("unkenny", SCHEMA_VERSION_SETTING, 0);

    assert.deepEqual(await migrateWorld(), []);
    assert.equal(game.messages.size, 1);
    const after = JSON.parse(snapshot());
    const expected = JSON.parse(before);
    assert.deepEqual(after.actors, expected.actors);
    assert.deepEqual(after.keys, expected.keys);
  });
});

describe("a 2.x world with a model that has no successor", () => {
  it("unsets the world model, keeps the key for the custom endpoint, and says so", async () => {
    store2xSettings({ model: "gpt-3.5-turbo", apiKey: "k", prefix: "none" });
    const changes = await migrateWorld();

    assert.equal(stored("model"), undefined);
    assert.equal(game.settings.get("unkenny", "model"), null);
    assert.equal(game.settings.get("unkenny", "customApiKey"), "k");
    assert.equal(game.settings.get("unkenny", "replyMode"), "default");
    assert.ok(
      changes.includes(
        'World model "gpt-3.5-turbo" is no longer offered. Choose a model in the module settings.',
      ),
    );
    assert.ok(!changes.some((line) => line.includes("reply mode")));
  });
});

describe("a world already partly on 3.x", () => {
  it("keeps a stored reply mode and finds the key's provider from a 3.x world model", async () => {
    await game.settings.set("unkenny", "model", "mistral:medium");
    await game.settings.set("unkenny", "replyMode", "gm");
    store2xSettings({ prefix: "whisper", apiKey: "mk" });
    await migrateWorld();

    assert.equal(game.settings.get("unkenny", "replyMode"), "gm");
    assert.equal(game.settings.get("unkenny", "mistralApiKey"), "mk");
    assert.equal(stored("prefix"), undefined);
  });

  it("takes the custom key for the 3.x custom choice", async () => {
    await game.settings.set("unkenny", "model", "custom");
    store2xSettings({ apiKey: "ck" });
    await migrateWorld();
    assert.equal(game.settings.get("unkenny", "customApiKey"), "ck");
  });
});

describe("the world API key", () => {
  it("goes to the custom key when the old model was a custom one", async () => {
    store2xSettings({
      model: "llama-local",
      customModel: "llama-local",
      apiKey: "local-key",
    });
    await migrateWorld();
    assert.equal(game.settings.get("unkenny", "model"), "custom");
    assert.equal(game.settings.get("unkenny", "customApiKey"), "local-key");
  });

  it("goes to the provider all actors used when the world had no model", async () => {
    store2xSettings({ apiKey: "gem-key" });
    createActor("A", { model: "gemini-2.5-flash-lite" });
    await migrateWorld();
    assert.equal(game.settings.get("unkenny", "geminiApiKey"), "gem-key");
  });

  it("is removed, and the GM told so, when its provider cannot be told", async () => {
    store2xSettings({ apiKey: "who-key" });
    createActor("A", { model: "gpt-4o" });
    createActor("B", { model: "gemini-2.5-flash-lite" });
    const changes = await migrateWorld();
    assert.equal(stored("apiKey"), undefined);
    for (const key of ["openaiApiKey", "geminiApiKey", "customApiKey"])
      assert.equal(game.settings.get("unkenny", key), "", key);
    assert.ok(changes.some((line) => line.includes("enter it again")));
  });

  it("does not replace a key already entered in this browser", async () => {
    await game.settings.set("unkenny", "openaiApiKey", "sk-new");
    store2xSettings({ model: "gpt-4.1-mini", apiKey: "sk-old" });
    const changes = await migrateWorld();
    assert.equal(game.settings.get("unkenny", "openaiApiKey"), "sk-new");
    assert.equal(stored("apiKey"), undefined);
    assert.ok(changes.some((line) => line.includes("which was kept")));
  });
});

describe("a world without 2.x data", () => {
  it("is only marked as migrated, without a message", async () => {
    createActor("Kenny", { alias: "kenny", model: "openai:low" });
    assert.deepEqual(await migrateWorld(), []);
    assert.equal(game.messages.size, 0);
    assert.equal(env.batches.length, 0);
    assert.equal(
      game.settings.get("unkenny", SCHEMA_VERSION_SETTING),
      SCHEMA_VERSION,
    );
  });
});

describe("onReady", () => {
  beforeEach(() => {
    store2xSettings({ model: "gpt-4o", apiKey: "sk-old" });
  });

  it("migrates on the active GM's client", async () => {
    await onReady();
    assert.equal(game.settings.get("unkenny", "model"), "openai:medium");
  });

  it("does nothing on a player's client, which never receives the key", async () => {
    createUser("Player", { current: true });
    await onReady();
    assert.equal(stored("model").value, "gpt-4o");
    assert.equal(clientKey("openaiApiKey"), null);
    assert.equal(game.settings.get("unkenny", SCHEMA_VERSION_SETTING), 0);
  });

  it("does nothing on a GM client that is not the active GM", async () => {
    createUser("Other GM", { isGM: true });
    game.user = game.users.find((u) => u.isGM && u !== game.users.activeGM);
    await onReady();
    assert.equal(stored("model").value, "gpt-4o");
  });

  it("reports an error instead of rejecting, and tries again next time", async (t) => {
    createActor("Kenny", { model: "gpt-4o" });
    t.mock.method(Actor, "updateDocuments", async () => {
      throw new Error("boom");
    });
    t.mock.method(console, "error", () => {});
    await onReady();
    assert.deepEqual(notifications("error"), [
      "Updating the world to UnKenny 3.0 failed: boom",
    ]);
    assert.equal(game.settings.get("unkenny", SCHEMA_VERSION_SETTING), 0);
  });
});
