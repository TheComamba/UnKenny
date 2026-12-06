import {
  after,
  afterEach,
  before,
  beforeEach,
  describe,
  it,
  mock,
} from "node:test";
import assert from "node:assert/strict";
import {
  addMessage,
  assertNoNotifications,
  createActor,
  createUser,
  env,
  notifications,
  reset,
  waitFor,
} from "./helpers/foundry.mjs";
import { startLlmServer } from "./helpers/llm-server.mjs";
import { setupHooks } from "../src/scripts/main.js";
import {
  SCHEMA_VERSION_SETTING,
  llmParametersAndDefaults,
  registerGameParameters,
} from "../src/scripts/settings.js";
import { API_KEY_SETTINGS } from "../src/scripts/api-keys.js";
import { ApiKeysMenu } from "../src/apps/api-keys.js";
import {
  CONVERSATION_FLAG,
  REQUESTER_FLAG,
  RESPONSE_FLAG,
} from "../src/scripts/collecting-chat-messages.js";
import { resetReplyModeWarnings } from "../src/scripts/reply-mode.js";
import { UnKennySheet } from "../src/apps/unkenny-sheet.js";

let llm;
before(async () => {
  llm = await startLlmServer();
});
after(() => llm.close());

beforeEach(() => {
  reset();
  llm.clear();
  setupHooks();
});
afterEach(() => mock.restoreAll());

describe("main.js", () => {
  it("can be loaded as the module's entry point", async () => {
    const module = await import("../src/scripts/main.js");
    assert.equal(typeof module.setupHooks, "function");
  });
});

describe("setupHooks", () => {
  it("registers every LLM parameter with its default once the translations load", () => {
    Hooks.callAll("init");
    Hooks.callAll("i18nInit");
    for (const [key, value] of Object.entries(llmParametersAndDefaults()))
      assert.equal(game.settings.get("unkenny", key), value, key);
  });

  it("registers no other UnKenny settings, besides the API keys and the schema version", () => {
    Hooks.callAll("init");
    Hooks.callAll("i18nInit");
    const keys = [...game.settings.settings.values()]
      .filter((setting) => setting.namespace === "unkenny")
      .map((setting) => setting.key);
    assert.deepEqual(
      keys.sort(),
      [
        ...Object.keys(llmParametersAndDefaults()),
        ...Object.values(API_KEY_SETTINGS),
        SCHEMA_VERSION_SETTING,
      ].sort(),
    );
  });

  it("keeps the API keys in this browser only, out of the settings window and away from players", () => {
    Hooks.callAll("init");
    Hooks.callAll("i18nInit");
    for (const key of Object.values(API_KEY_SETTINGS)) {
      const setting = game.settings.settings.get(`unkenny.${key}`);
      assert.equal(setting.scope, "client", key);
      assert.equal(setting.config, false, key);
    }
    const menu = game.settings.menus.get("unkenny.apiKeys");
    assert.equal(menu.restricted, true);
    assert.equal(menu.type, ApiKeysMenu);
  });

  it("uses document hooks and leaves the chat message class alone", () => {
    Hooks.callAll("init");
    Hooks.callAll("i18nInit");
    Hooks.callAll("setup");
    assert.equal(CONFIG.ChatMessage.documentClass, ChatMessage);
    assert.equal(Hooks.events.preCreateChatMessage.length, 1);
    assert.equal(Hooks.events.createChatMessage.length, 1);
  });

  it("adds an UnKenny control for the actor's owners to ApplicationV2 actor sheets that opens the UnKenny sheet", async () => {
    Hooks.callAll("init");
    Hooks.callAll("i18nInit");
    const actor = createActor("Kenny");
    const controls = [{ label: "SHEETS.ConfigureSheet" }];

    Hooks.callAll(
      "getHeaderControlsActorSheetV2",
      { document: actor },
      controls,
    );

    assert.equal(controls.length, 2);
    const [, control] = controls;
    assert.equal(control.label, "unkenny.sheet.title");
    assert.equal(control.icon, "fa-solid fa-microchip");
    assert.equal(control.visible(), true);
    await control.onClick();
    assert.ok(env.renders[0].app instanceof UnKennySheet);
    assert.equal(env.renders[0].app.document, actor);

    const alice = createUser("Alice", { current: true });
    assert.equal(control.visible(), false);
    actor.updateSource({ ownership: { [alice.id]: 2 } });
    assert.equal(control.visible(), false);
    actor.updateSource({ ownership: { [alice.id]: 3 } });
    assert.equal(control.visible(), true);
  });

  it("still adds the button to AppV1 actor sheets, for the actor's owners", async () => {
    Hooks.callAll("init");
    Hooks.callAll("i18nInit");
    const actor = createActor("Kenny");
    const buttons = [{ label: "Close" }];

    Hooks.callAll("getActorSheetHeaderButtons", { object: actor }, buttons);

    assert.equal(buttons.length, 2);
    assert.equal(buttons[0].label, "Edit UnKenniness Parameters");
    await buttons[0].onclick();
    assert.equal(env.renders[0].app.document, actor);

    createUser("Alice", { current: true });
    const playerButtons = [];
    Hooks.callAll(
      "getActorSheetHeaderButtons",
      { object: actor },
      playerButtons,
    );
    assert.deepEqual(playerButtons, []);

    actor.updateSource({ ownership: { default: 3 } });
    const ownerButtons = [];
    Hooks.callAll(
      "getActorSheetHeaderButtons",
      { object: actor },
      ownerButtons,
    );
    assert.equal(ownerButtons.length, 1);
  });

  it("registers a GM-only settings menu that clears all conversations after confirmation", async () => {
    Hooks.callAll("init");
    Hooks.callAll("i18nInit");
    const actor = createActor("Kenny");
    const message = addMessage({
      flags: { unkenny: { [CONVERSATION_FLAG]: actor.id } },
    });
    const menu = game.settings.menus.get("unkenny.clearConversations");
    assert.equal(menu.restricted, true);

    env.dialogAnswer = false;
    await new menu.type().render(true);
    assert.equal(message.getFlag("unkenny", CONVERSATION_FLAG), actor.id);

    env.dialogAnswer = true;
    await new menu.type().render(true);
    assert.equal(message.getFlag("unkenny", CONVERSATION_FLAG), undefined);
    assert.equal(env.dialogs.length, 2);
    assert.equal(
      env.dialogs[0].window.title,
      "unkenny.chatLog.clearConversations",
    );
    assert.equal(env.batches.length, 1);
  });

  it("adds a context menu entry that removes a message from its conversation", async () => {
    const actor = createActor("Kenny");
    const inConversation = addMessage({
      flags: { unkenny: { [CONVERSATION_FLAG]: actor.id } },
    });
    const ordinary = addMessage();
    const options = [];

    Hooks.callAll("getChatMessageContextOptions", {}, options);

    const [entry] = options;
    const li = (message) => {
      const element = document.createElement("li");
      element.dataset.messageId = message.id;
      return element;
    };
    assert.equal(entry.label, "unkenny.chatLog.removeFromConversation");
    assert.equal(entry.visible(li(inConversation)), true);
    assert.equal(entry.visible(li(ordinary)), false);
    await entry.onClick(new window.Event("click"), li(inConversation));
    assert.equal(
      inConversation.getFlag("unkenny", CONVERSATION_FLAG),
      undefined,
    );
  });
});

describe("posting a message to an UnKenny actor", () => {
  let gm;
  let robert;

  beforeEach(async () => {
    resetReplyModeWarnings();
    Hooks.callAll("init");
    Hooks.callAll("i18nInit");
    Hooks.callAll("setup");
    await game.settings.set("unkenny", "model", "openai:low");
    await game.settings.set("unkenny", "baseUrl", llm.baseUrl);
    await game.settings.set("unkenny", "openaiApiKey", "test-key");
    gm = game.user;
    robert = createActor("Robert", {
      alias: "bob",
      preamble: "Your name is Bob.",
    });
  });

  const replies = () =>
    game.messages.filter((m) => m.getFlag("unkenny", RESPONSE_FLAG));

  /** Let pending hooks, requests and the fake server round trips finish. */
  async function settle() {
    for (let i = 0; i < 10; i++)
      await new Promise((resolve) => setTimeout(resolve, 5));
  }

  async function postAndWaitForReply(content, options) {
    const request = await ui.chat.processMessage(content, options);
    await waitFor(() => replies().length === 1);
    return { request, reply: replies()[0] };
  }

  /**
   * The fake runs one client. A player's message fires its hooks on the player's client; this delivers the
   * stored message to the GM's client, as Foundry's socket does.
   */
  function receiveOnGmClient(message) {
    game.user = gm;
    Hooks.callAll("createChatMessage", message, {}, message.author.id);
  }

  it("gets a reply from the model, spoken by the actor", async () => {
    llm.reply({ text: "My name is Bob." });

    const { request, reply } = await postAndWaitForReply(
      "What is your name, @bob?",
    );

    assert.equal(request.content, "What is your name, @bob?");
    assert.equal(request.author, game.user);
    assert.equal(request.getFlag("unkenny", CONVERSATION_FLAG), robert.id);
    assert.equal(reply.content, "My name is Bob.");
    assert.equal(reply.speaker.actor, robert.id);
    assert.equal(reply.getFlag("unkenny", CONVERSATION_FLAG), robert.id);
    assert.equal(reply.getFlag("unkenny", REQUESTER_FLAG), gm.id);
    assert.deepEqual(llm.requests[0].body.messages, [
      { role: "system", content: "Your name is Bob." },
      { role: "user", content: "What is your name, Robert?" },
    ]);
    assertNoNotifications();
  });

  it("is answered by the GM's client exactly once, and never by the player's client", async () => {
    const alice = createUser("Alice", { current: true });

    const request = await ui.chat.processMessage("What is your name, @bob?");
    await settle();
    assert.equal(llm.requests.length, 0, "the player's client asked the model");
    assert.equal(request.getFlag("unkenny", CONVERSATION_FLAG), robert.id);

    receiveOnGmClient(request);
    await waitFor(() => replies().length === 1);
    await settle();

    assert.equal(llm.requests.length, 1);
    assert.equal(game.messages.size, 2);
    const [reply] = replies();
    assert.equal(reply.author, gm);
    assert.equal(reply.getFlag("unkenny", REQUESTER_FLAG), alice.id);
    const marker = (await reply.renderHTML()).querySelector(".message-content");
    assert.match(marker.textContent, /Speaking with Alice/);
    assertNoNotifications();
  });

  it("never answers a reply", async () => {
    const { reply } = await postAndWaitForReply("What is your name, @bob?");

    // The reply's own createChatMessage already ran on this (the GM's) client; deliver it once more.
    receiveOnGmClient(reply);
    await settle();

    assert.equal(llm.requests.length, 1);
    assert.equal(game.messages.size, 2);
  });

  it("warns the sender when no GM is online, and nobody asks the model", async () => {
    createUser("Alice", { current: true });
    gm.updateSource({ active: false });

    await ui.chat.processMessage("What is your name, @bob?");
    await settle();

    assert.equal(llm.requests.length, 0);
    assert.deepEqual(notifications("warn"), [
      "Robert cannot answer: UnKenny replies are generated by a GM, and no GM is online.",
    ]);
  });

  it("whispers the reply to the requesting player in whisper mode", async () => {
    await game.settings.set("unkenny", "replyMode", "whisper");
    const alice = createUser("Alice", { current: true });

    const request = await ui.chat.processMessage("What is your name, @bob?");
    receiveOnGmClient(request);
    await waitFor(() => replies().length === 1);

    assert.deepEqual(replies()[0].whisper, [alice.id]);
    assert.equal(replies()[0].content, "Hello there.");
    assertNoNotifications();
  });

  it("answers a whispered request to the same people by default", async () => {
    const alice = createUser("Alice", { current: true });

    const request = await ui.chat.processMessage("/w Gamemaster Psst, @bob.");
    receiveOnGmClient(request);
    await waitFor(() => replies().length === 1);

    assert.deepEqual(request.whisper, [gm.id]);
    assert.deepEqual(replies()[0].whisper, [alice.id, gm.id]);
  });

  it("sends the earlier conversation, as text, with the next request", async () => {
    llm.reply(
      { text: "My name is Bob.\nNice to meet you." },
      { text: "I live here." },
    );
    await postAndWaitForReply("What is your name, @bob?");

    await ui.chat.processMessage("Where do you live, @bob?");
    await waitFor(() => replies().length === 2);

    assert.deepEqual(llm.requests[1].body.messages, [
      { role: "system", content: "Your name is Bob." },
      { role: "user", content: "What is your name, @bob?" },
      { role: "assistant", content: "My name is Bob.\nNice to meet you." },
      { role: "user", content: "Where do you live, Robert?" },
    ]);
  });

  it("does not let the model inject markup into the reply", async () => {
    llm.reply({ text: '<img src="x" onerror="alert(1)">' });
    const { reply } = await postAndWaitForReply("Hi, @bob.");
    assert.equal(
      reply.content,
      "&lt;img src=&quot;x&quot; onerror=&quot;alert(1)&quot;&gt;",
    );
  });

  describe("with Talking Actors", () => {
    beforeEach(async () => {
      game.modules.set("acd-talking-actors", {
        id: "acd-talking-actors",
        active: true,
      });
      // The settings were registered at i18nInit, before the module was active here; register them again so that
      // "talk" is a valid choice.
      registerGameParameters();
    });

    /**
     * Behaves like Talking Actors 1.4.0 (scripts/chat-processor.js, chat-message-publisher.js): it handles
     * "/talk" in the chatMessage hook, starts creating its own message from chatData.user and chatData.speaker
     * without awaiting it and without flags, and returns false.
     */
    function fakeTalkingActors() {
      const spoken = [];
      Hooks.on("chatMessage", (_chatLog, text, chatData) => {
        if (!text.startsWith("/talk ")) return true;
        spoken.push(text);
        ChatMessage.create({
          user: chatData.user,
          speaker: chatData.speaker,
          content: `<span class="acd-ta-talked">${text.slice(6)}</span>`,
        });
        return false;
      });
      return spoken;
    }

    it("hands the reply to Talking Actors, and its message still ends up flagged", async () => {
      await game.settings.set("unkenny", "replyMode", "talk");
      const spoken = fakeTalkingActors();
      const alice = createUser("Alice", { current: true });

      const request = await ui.chat.processMessage("What is your name, @bob?");
      receiveOnGmClient(request);
      await waitFor(() => replies().length === 1);
      await settle();

      assert.deepEqual(spoken, ["/talk Hello there."]);
      const [reply] = replies();
      assert.equal(reply.speaker.actor, robert.id);
      assert.equal(reply.getFlag("unkenny", CONVERSATION_FLAG), robert.id);
      assert.equal(reply.getFlag("unkenny", REQUESTER_FLAG), alice.id);
      assert.equal(llm.requests.length, 1, "the reply was answered");
      assert.equal(game.messages.size, 2);
      assertNoNotifications();
    });

    it("does not flag a later message spoken by the actor", async () => {
      await game.settings.set("unkenny", "replyMode", "talk");
      fakeTalkingActors();
      await postAndWaitForReply("Hi, @bob.");

      const manual = await ChatMessage.create({
        content: "The GM speaks as Robert.",
        speaker: ChatMessage.getSpeaker({ actor: robert }),
      });

      assert.deepEqual(manual.flags, {});
    });

    it("falls back to the default mode with one warning when Talking Actors is inactive", async () => {
      await game.settings.set("unkenny", "replyMode", "talk");
      game.modules.get("acd-talking-actors").active = false;

      await postAndWaitForReply("Hi, @bob.");
      await ui.chat.processMessage("Hi again, @bob.");
      await waitFor(() => replies().length === 2);

      assert.ok(replies().every((reply) => reply.whisper.length === 0));
      assert.deepEqual(notifications("warn"), [
        'The reply mode is "talk", which requires the Talking Actors module, but it is not active. Replies go to the same audience as the request instead.',
      ]);
    });
  });
});
