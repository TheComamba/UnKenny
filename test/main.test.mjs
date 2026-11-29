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
  reset,
  waitFor,
} from "./helpers/foundry.mjs";
import { startLlmServer } from "./helpers/llm-server.mjs";
import { setupHooks } from "../src/scripts/main.js";
import { llmParametersAndDefaults } from "../src/scripts/settings.js";
import { CONVERSATION_FLAG } from "../src/scripts/collecting-chat-messages.js";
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

  it("registers no other UnKenny settings", () => {
    Hooks.callAll("init");
    Hooks.callAll("i18nInit");
    const keys = [...game.settings.settings.values()]
      .filter((setting) => setting.namespace === "unkenny")
      .map((setting) => setting.key);
    assert.deepEqual(
      keys.sort(),
      Object.keys(llmParametersAndDefaults()).sort(),
    );
  });

  it("subclasses a chat message class that another module installed before setup", () => {
    class TestChatMessage extends ChatMessage {}
    CONFIG.ChatMessage.documentClass = TestChatMessage;
    Hooks.callAll("setup");
    assert.equal(CONFIG.ChatMessage.documentClass.name, "UnKennyChatMessage");
    assert.equal(
      Object.getPrototypeOf(CONFIG.ChatMessage.documentClass),
      TestChatMessage,
    );
  });

  it("adds an UnKenny button to actor sheet headers that opens the UnKenny sheet", async () => {
    Hooks.callAll("init");
    Hooks.callAll("i18nInit");
    const actor = createActor("Kenny");
    const buttons = [{ label: "Close" }];

    Hooks.callAll("getActorSheetHeaderButtons", { object: actor }, buttons);

    assert.equal(buttons.length, 2);
    assert.equal(buttons[0].label, "Edit UnKenniness Parameters");
    buttons[0].onclick();
    await waitFor(() => env.renders.length > 0);
    assert.ok(env.renders[0].app instanceof UnKennySheet);
    assert.equal(env.renders[0].app.object, actor);
  });

  it("adds a button to the chat log that clears all conversations after confirmation", async () => {
    const actor = createActor("Kenny");
    const message = addMessage({
      flags: { unkenny: { [CONVERSATION_FLAG]: actor.id } },
    });
    const html = $('<div><div class="control-buttons"></div></div>');

    Hooks.callAll("renderChatLog", {}, html, {});
    html.find(".clear-unkenniness").trigger("click");
    await waitFor(() => env.dialogs.length > 0);
    env.dialogs[0].data.buttons.yes.callback();
    await waitFor(() => !message.getFlag("unkenny", CONVERSATION_FLAG));

    const log = mock.method(console, "log", () => {});
    env.dialogs[0].data.buttons.no.callback();
    assert.deepEqual(log.mock.calls[0].arguments, ["Cancelled"]);
  });

  it("adds a context menu entry that removes a message from its conversation", async () => {
    const actor = createActor("Kenny");
    const inConversation = addMessage({
      flags: { unkenny: { [CONVERSATION_FLAG]: actor.id } },
    });
    const ordinary = addMessage();
    const options = [];

    Hooks.callAll("getChatLogEntryContext", {}, options);

    const [entry] = options;
    const li = (message) => $(`<li data-message-id="${message.id}"></li>`);
    assert.ok(entry.condition(li(inConversation)));
    assert.ok(!entry.condition(li(ordinary)));
    entry.callback(li(inConversation));
    await waitFor(() => !inConversation.getFlag("unkenny", CONVERSATION_FLAG));
  });
});

describe("posting a message to an UnKenny actor", () => {
  let robert;

  beforeEach(async () => {
    Hooks.callAll("init");
    Hooks.callAll("i18nInit");
    Hooks.callAll("setup");
    await game.settings.set("unkenny", "model", "openai:low");
    await game.settings.set("unkenny", "baseUrl", llm.baseUrl);
    await game.settings.set("unkenny", "apiKey", "test-key");
    robert = createActor("Robert", {
      alias: "bob",
      preamble: "Your name is Bob.",
    });
  });

  async function postAndWaitForReply(content) {
    const request = await ui.chat.processMessage(content);
    await waitFor(() => game.messages.size === 2);
    const reply = game.messages.find((m) => m !== request);
    return { request, reply };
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
    assert.deepEqual(llm.requests[0].body.messages, [
      { role: "system", content: "Your name is Bob." },
      { role: "user", content: "What is your name, Robert?" },
    ]);
    assertNoNotifications();
  });

  it("whispers the reply to the user when the whisper prefix is set", async () => {
    await game.settings.set("unkenny", "prefix", "whisper");
    const alice = createUser("Alice", { current: true });

    const { reply } = await postAndWaitForReply("What is your name, @bob?");

    assert.deepEqual(reply.whisper, [alice.id]);
    assert.equal(reply.content, "Hello there.");
    assertNoNotifications();
  });

  it("sends the earlier conversation with the next request", async () => {
    llm.reply({ text: "My name is Bob." }, { text: "I live here." });
    await postAndWaitForReply("What is your name, @bob?");

    await ui.chat.processMessage("Where do you live, @bob?");
    await waitFor(() => game.messages.size === 4);

    assert.deepEqual(llm.requests[1].body.messages, [
      { role: "system", content: "Your name is Bob." },
      { role: "user", content: "What is your name, @bob?" },
      { role: "assistant", content: "My name is Bob." },
      { role: "user", content: "Where do you live, Robert?" },
    ]);
  });
});
