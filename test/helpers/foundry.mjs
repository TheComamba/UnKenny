// A small imitation of the Foundry VTT v14 client, just large enough for UnKenny's tests.
//
// Every test file imports this module first. It installs the Foundry globals (`game`, `Hooks`, `ui`,
// `CONFIG`, `foundry`, `ChatMessage`, ...) and `reset()` rebuilds them before each test. Behaviour follows
// the v14 client source wherever UnKenny depends on it; the relevant source files are named in comments.
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import Handlebars from "handlebars";
import { JSDOM } from "jsdom";
import jquery from "jquery";

// UnKenny 2.x loads the openai SDK from a CDN at runtime. Node cannot import https URLs, so the tests
// resolve CDN imports to the locally installed package instead.
const CDN = "https://cdn.jsdelivr.net/npm/";
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith(CDN)) {
      const name = specifier.slice(CDN.length).replace(/\/\+esm$/, "");
      return nextResolve(name, { ...context, parentURL: import.meta.url });
    }
    return nextResolve(specifier, context);
  },
});

/** Everything the fake Foundry recorded since the last `reset()`. */
export const env = {
  notifications: [],
  updates: [],
  dialogs: [],
  renders: [],
};

/* -------------------------------------------- */
/*  Utilities (foundry.utils)                   */
/* -------------------------------------------- */

export function randomID(length = 16) {
  const chars =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let id = "";
  for (let i = 0; i < length; i++)
    id += chars[Math.floor(Math.random() * chars.length)];
  return id;
}

function isPlainObject(value) {
  if (!value || typeof value !== "object") return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function deepClone(value) {
  if (Array.isArray(value)) return value.map(deepClone);
  if (isPlainObject(value))
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, deepClone(v)]),
    );
  return value;
}

function getProperty(object, key) {
  return key
    .split(".")
    .reduce(
      (target, part) => (target == null ? undefined : target[part]),
      object,
    );
}

function expandObject(object) {
  const expanded = {};
  for (const [key, value] of Object.entries(object)) {
    const parts = key.split(".");
    const last = parts.pop();
    let target = expanded;
    for (const part of parts) target = target[part] ??= {};
    target[last] = isPlainObject(value) ? expandObject(value) : value;
  }
  return expanded;
}

/** v14's deletion operator, available globally as `_del` (client/client.mjs). */
class ForcedDeletion {
  toJSON() {
    return { __$OPERATOR$__: "ForcedDeletion" };
  }
}
const _del = new ForcedDeletion();

/**
 * Apply update data to a source object like Document#updateSource: nested merge, plus deletion through
 * `_del` or the deprecated `-=key` syntax.
 */
function applyChanges(target, changes) {
  for (const [key, value] of Object.entries(changes)) {
    if (key.startsWith("-=")) delete target[key.slice(2)];
    else if (value instanceof ForcedDeletion) delete target[key];
    else if (isPlainObject(value)) {
      if (!isPlainObject(target[key])) target[key] = {};
      applyChanges(target[key], value);
    } else target[key] = deepClone(value);
  }
  return target;
}

/* -------------------------------------------- */
/*  Collections and documents                   */
/* -------------------------------------------- */

/** Foundry's Collection: a Map whose iterator yields values. */
export class Collection extends Map {
  [Symbol.iterator]() {
    return this.values();
  }
  get contents() {
    return Array.from(this.values());
  }
  find(predicate) {
    return this.contents.find(predicate);
  }
  filter(predicate) {
    return this.contents.filter(predicate);
  }
  map(transform) {
    return this.contents.map(transform);
  }
  some(predicate) {
    return this.contents.some(predicate);
  }
  reduce(reducer, initial) {
    return this.contents.reduce(reducer, initial);
  }
  getName(name) {
    return this.find((entry) => entry.name === name);
  }
}

class Users extends Collection {
  /** client/documents/collections/users.mjs: the active GM with the lowest id. */
  get activeGM() {
    return (
      this.filter((user) => user.active && user.isGM).sort((a, b) =>
        a.id.localeCompare(b.id),
      )[0] ?? null
    );
  }
}

/**
 * A document with a source object and initialized copies of its fields. Like Foundry's DataModel, the
 * constructor calls `_initialize()`, and `updateSource()` calls it again.
 */
class Document {
  static documentName = "Document";

  static defaultSource() {
    return {};
  }

  constructor(data = {}) {
    this._source = { ...this.constructor.defaultSource(), ...deepClone(data) };
    this._initialize();
  }

  get id() {
    return this._source._id ?? null;
  }

  get documentName() {
    return this.constructor.documentName;
  }

  static get implementation() {
    return CONFIG[this.documentName]?.documentClass ?? this;
  }

  static get collection() {
    return game.collections.get(this.documentName);
  }

  _initialize() {
    for (const [key, value] of Object.entries(this._source)) {
      if (key !== "_id") this._initializeField(key, value);
    }
  }

  _initializeField(key, value) {
    this[key] = deepClone(value);
  }

  toObject() {
    return deepClone(this._source);
  }

  updateSource(changes = {}) {
    applyChanges(this._source, expandObject(changes));
    this._initialize();
    return changes;
  }

  async update(changes = {}) {
    env.updates.push({ document: this, changes });
    this.updateSource(changes);
    Hooks.callAll(
      `update${this.documentName}`,
      this,
      changes,
      {},
      game.user.id,
    );
    return this;
  }

  async delete() {
    this.constructor.collection?.delete(this.id);
    return this;
  }

  /** common/abstract/document.mjs: flags are read synchronously; unknown scopes throw. */
  static #checkScope(scope) {
    const scopes = [
      "core",
      "world",
      ...game.modules.filter((m) => m.active).map((m) => m.id),
    ];
    if (!scopes.includes(scope))
      throw new Error(
        `Flag scope "${scope}" is not valid or not currently active`,
      );
  }

  getFlag(scope, key) {
    Document.#checkScope(scope);
    if (!this.flags || !(scope in this.flags)) return undefined;
    return getProperty(this.flags[scope], key);
  }

  async setFlag(scope, key, value) {
    Document.#checkScope(scope);
    return this.update({ flags: { [scope]: { [key]: value } } });
  }

  async unsetFlag(scope, key) {
    Document.#checkScope(scope);
    return this.update({ flags: { [scope]: { [key]: _del } } });
  }

  async _preCreate(_data, _options, _user) {}

  _onCreate(_data, _options, _userId) {}

  /**
   * client/data/client-backend.mjs: build a pending document, run `_preCreate` and the `preCreate` hook,
   * then construct the stored document from the pending source and fire the `create` hook.
   */
  static async create(data = {}, options = {}) {
    const cls = this.implementation;
    const name = cls.documentName;
    const createData = deepClone(data);
    cls._migrateCreateData(createData);
    const pending = new cls(deepClone(createData));
    const allowed =
      ((await pending._preCreate(createData, options, game.user)) ?? true) &&
      Hooks.call(
        `preCreate${name}`,
        pending,
        createData,
        options,
        game.user.id,
      );
    if (allowed === false) return undefined;

    // The server round trip: in Foundry the stored document arrives in a later socket event (a macrotask).
    await new Promise((resolve) => setTimeout(resolve, 0));
    const saved = pending.toObject();
    saved._id ??= randomID();
    const doc = new cls(saved);
    cls.collection?.set(doc.id, doc);
    doc._onCreate(saved, options, game.user.id);
    Hooks.callAll(`create${name}`, doc, options, game.user.id);
    return doc;
  }

  static _migrateCreateData(_data) {}
}

class User extends Document {
  static documentName = "User";
  static defaultSource() {
    return { _id: null, name: "", role: 1, active: true, flags: {} };
  }
  get isGM() {
    return this.role >= CONST.USER_ROLES.ASSISTANT;
  }
}

class Actor extends Document {
  static documentName = "Actor";
  static defaultSource() {
    return { _id: null, name: "", type: "npc", flags: {} };
  }
}

let lastTimestamp = 0;
function nextTimestamp() {
  lastTimestamp = Math.max(Date.now(), lastTimestamp + 1);
  return lastTimestamp;
}

class ChatMessage extends Document {
  static documentName = "ChatMessage";

  static defaultSource() {
    return {
      _id: null,
      type: "base",
      author: null,
      timestamp: nextTimestamp(),
      flavor: "",
      content: "",
      speaker: { scene: null, actor: null, token: null, alias: null },
      whisper: [],
      blind: false,
      style: CONST.CHAT_MESSAGE_STYLES.OTHER,
      flags: {},
    };
  }

  constructor(data = {}) {
    const speaker = {
      ...ChatMessage.defaultSource().speaker,
      ...(data.speaker ?? {}),
    };
    super({ ...data, speaker });
  }

  /** `author` is a ForeignDocumentField: the source stores the id, the instance holds the User. v14 has no `user`. */
  _initializeField(key, value) {
    if (key === "author") this.author = game.users.get(value) ?? null;
    else super._initializeField(key, value);
  }

  get alias() {
    return this.speaker.alias ?? this.author?.name ?? "";
  }

  /** The server sets the author to the creating user; legacy `user` data migrates to `author`. */
  static _migrateCreateData(data) {
    if ("user" in data) {
      data.author ??= data.user;
      delete data.user;
    }
    data.author ??= game.user.id;
  }

  /** client/documents/chat-message.mjs */
  static getSpeaker({ scene, actor, token, alias } = {}) {
    if (actor)
      return {
        scene: scene?.id ?? null,
        actor: actor.id,
        token: token?.id ?? null,
        alias: alias || actor.name,
      };
    return {
      scene: scene?.id ?? null,
      actor: null,
      token: null,
      alias: alias || game.user.name,
    };
  }

  /** client/documents/chat-message.mjs, without custom mode handlers. */
  static applyMode(chatData, mode = game.settings.get("core", "messageMode")) {
    if (!(mode in CONFIG.ChatMessage.modes))
      throw new Error(`Unknown message mode "${mode}"`);
    let whisper = chatData.whisper || [];
    if (mode === "public") whisper.length = 0;
    else if (mode === "self") whisper = [game.user.id];
    else if (!whisper.length && (mode === "gm" || mode === "blind"))
      whisper = game.users.filter((u) => u.isGM).map((u) => u.id);
    chatData.whisper = whisper;
    chatData.blind = mode === "blind";
    if (mode === "ic") chatData.style = CONST.CHAT_MESSAGE_STYLES.IC;
    return chatData;
  }

  applyMode(mode) {
    const data = this.toObject();
    this.constructor.applyMode(data, mode);
    this.updateSource(data);
  }

  /**
   * client/documents/chat-message.mjs#renderHTML: fires `renderChatMessageHTML` with an HTMLElement, and the
   * deprecated `renderChatMessage` with jQuery if anything listens to it.
   */
  async renderHTML() {
    const element = document.createElement("li");
    element.className = "chat-message message flexcol";
    element.dataset.messageId = this.id;
    element.innerHTML = `<header class="message-header flexrow"><h4 class="message-sender">${this.alias}</h4></header><div class="message-content">${this.content}</div>`;
    const messageData = {
      message: this.toObject(),
      user: game.user,
      author: this.author,
      alias: this.alias,
    };
    Hooks.callAll("renderChatMessageHTML", this, element, messageData);
    if ("renderChatMessage" in Hooks.events)
      Hooks.callAll("renderChatMessage", this, $(element), messageData);
    return element;
  }
}

/* -------------------------------------------- */
/*  Hooks                                       */
/* -------------------------------------------- */

/** client/helpers/hooks.mjs: callbacks run in registration order; `call` stops at the first `false`. */
class FakeHooks {
  events = {};
  #nextId = 1;

  on(hook, fn, { once = false } = {}) {
    const id = this.#nextId++;
    (this.events[hook] ??= []).push({ id, fn, once });
    return id;
  }

  once(hook, fn) {
    return this.on(hook, fn, { once: true });
  }

  off(hook, fnOrId) {
    const entries = this.events[hook];
    if (!entries) return;
    this.events[hook] = entries.filter(
      (e) => e.id !== fnOrId && e.fn !== fnOrId,
    );
    if (!this.events[hook].length) delete this.events[hook];
  }

  #run(hook, args, stopOnFalse) {
    for (const entry of [...(this.events[hook] ?? [])]) {
      if (entry.once) this.off(hook, entry.id);
      if (entry.fn(...args) === false && stopOnFalse) return false;
    }
    return true;
  }

  call(hook, ...args) {
    return this.#run(hook, args, true);
  }

  callAll(hook, ...args) {
    this.#run(hook, args, false);
    return true;
  }
}

/* -------------------------------------------- */
/*  Settings                                    */
/* -------------------------------------------- */

/** client/helpers/client-settings.mjs: unregistered keys throw, `choices` must be {string: string}. */
class ClientSettings {
  settings = new Map();
  menus = new Map();
  #values = new Map();

  register(namespace, key, data) {
    const id = `${namespace}.${key}`;
    const { choices } = data;
    if (choices !== undefined) {
      const valid =
        isPlainObject(choices) &&
        Object.values(choices).every((v) => typeof v === "string");
      if (!valid)
        throw new Error(`Setting "${id}" choices must be an object of strings`);
    }
    this.settings.set(id, { ...data, namespace, key, id });
  }

  registerMenu(namespace, key, data) {
    this.menus.set(`${namespace}.${key}`, { ...data, namespace, key });
  }

  #config(namespace, key) {
    const id = `${namespace}.${key}`;
    const config = this.settings.get(id);
    if (!config) throw new Error(`"${id}" is not a registered game setting`);
    return config;
  }

  get(namespace, key) {
    const config = this.#config(namespace, key);
    const value = this.#values.has(config.id)
      ? this.#values.get(config.id)
      : config.default;
    return deepClone(value);
  }

  async set(namespace, key, value) {
    const config = this.#config(namespace, key);
    if (config.choices && value != null && !(value in config.choices))
      throw new Error(
        `"${value}" is not a valid choice for setting "${config.id}"`,
      );
    this.#values.set(config.id, deepClone(value));
    config.onChange?.(value);
    return value;
  }
}

/* -------------------------------------------- */
/*  Localization                                */
/* -------------------------------------------- */

const english = JSON.parse(
  readFileSync(new URL("../../src/lang/en.json", import.meta.url)),
);

function lookup(key) {
  if (!(key in english)) throw new Error(`Missing translation key: ${key}`);
  return english[key];
}

/** Strict on purpose: a typo in a key or placeholder is a test failure, not a silently broken string. */
const i18n = {
  lang: "en",
  translations: english,
  has: (key) => key in english,
  localize(key, ...rest) {
    if (rest.length)
      throw new Error(
        `localize("${key}") was called with arguments. Did you mean format?`,
      );
    return lookup(key);
  },
  format(key, data) {
    if (data === undefined)
      throw new Error(
        `format("${key}") was called without data. Did you mean localize?`,
      );
    let text = lookup(key);
    for (const [name, value] of Object.entries(data)) {
      if (!text.includes(`{${name}}`))
        throw new Error(`Placeholder {${name}} not found in "${key}"`);
      text = text.replaceAll(`{${name}}`, String(value));
    }
    return text;
  },
};

Handlebars.registerHelper("localize", (key, options) =>
  Object.keys(options?.hash ?? {}).length
    ? i18n.format(key, options.hash)
    : i18n.localize(key),
);

/** Render a template by its Foundry path (`modules/unkenny/...` maps to `src/...`). */
export function renderTemplate(path, data) {
  const file = path.replace(/^modules\/unkenny\//, "../../src/");
  const source = readFileSync(new URL(file, import.meta.url), "utf8");
  return Handlebars.compile(source)(data);
}

/* -------------------------------------------- */
/*  Chat log                                    */
/* -------------------------------------------- */

/**
 * client/applications/sidebar/tabs/chat.mjs#processMessage. The `chatMessage` hook sees the raw text before
 * parsing. Plain text and `/w(hisper)` are implemented; every other slash command throws, as unknown commands
 * (such as `/talk` without the Talking Actors module) do in v14.
 */
class ChatLog {
  async processMessage(message, { speaker } = {}) {
    message = message.trim();
    if (!message) return;
    const cls = ChatMessage.implementation;
    speaker ??= cls.getSpeaker();
    const chatData = { speaker, user: game.user.id };
    if (Hooks.call("chatMessage", this, message, chatData) === false) return;

    const whisper = message.match(
      /^(\/w(?:hisper)?\s)(\[[^\]]+]|\S+)\s*([^]*)/i,
    );
    if (whisper) {
      const names = whisper[2].replace(/^\[|]$/g, "").split(",");
      const recipients = names
        .map((name) => game.users.getName(name.trim()))
        .filter(Boolean);
      if (!recipients.length)
        throw new Error("No valid whisper recipients found");
      chatData.whisper = recipients.map((u) => u.id);
      chatData.content = whisper[3];
    } else if (/^\/\S+/.test(message)) {
      throw new Error(
        `The command "${message.match(/^\/\S+/)[0]}" is not a valid chat command.`,
      );
    } else {
      chatData.content = message;
    }
    return cls.create(chatData, {});
  }
}

/* -------------------------------------------- */
/*  Applications                                */
/* -------------------------------------------- */

/** AppV1 (deprecated in v13, removed in v16). Kept for UnKenny 2.x code until Phase 5. */
class Application {
  constructor(options = {}) {
    this.options = options;
    this.rendered = false;
  }
  async getData() {
    return {};
  }
  async render() {
    env.renders.push({ app: this });
    this.rendered = true;
    return this;
  }
  async close() {
    this.rendered = false;
    return this;
  }
}

class Dialog extends Application {
  constructor(data = {}, options = {}) {
    super(options);
    this.data = data;
  }
  async render() {
    env.dialogs.push(this);
    return super.render();
  }
}

class DocumentSheet extends Application {
  constructor(object, options = {}) {
    super(options);
    this.object = object;
  }
  get document() {
    return this.object;
  }
  async getData() {
    return { document: this.object, editable: true, options: this.options };
  }
  async _onChangeInput(_event) {}
}

/** foundry.applications.api.ApplicationV2, reduced to options, render and close. */
class ApplicationV2 {
  static DEFAULT_OPTIONS = {};
  constructor(options = {}) {
    this.options = { ...this.constructor.DEFAULT_OPTIONS, ...options };
    this.rendered = false;
    this.element = null;
  }
  async _prepareContext(_options) {
    return {};
  }
  async _renderHTML(_context, _options) {
    return "";
  }
  _onRender(_context, _options) {}
  async render(options = {}) {
    env.renders.push({ app: this, options });
    const context = await this._prepareContext(options);
    if (!this.element?.isConnected)
      this.element = document.body.appendChild(
        document.createElement(this.options.tag ?? "div"),
      );
    this.element.innerHTML = await this._renderHTML(context, options);
    this.rendered = true;
    this._onRender(context, options);
    return this;
  }
  async close() {
    this.rendered = false;
    this.element?.remove();
    return this;
  }
}

class DocumentSheetV2 extends ApplicationV2 {
  constructor(options = {}) {
    super(options);
    this.document = options.document;
  }
}

/** Renders every entry of `PARTS` through Handlebars, in order. */
function HandlebarsApplicationMixin(Base) {
  return class extends Base {
    static PARTS = {};
    async _renderHTML(context) {
      return Object.values(this.constructor.PARTS)
        .map((part) => renderTemplate(part.template, context))
        .join("");
    }
  };
}

/** `DialogV2.confirm` answers with `env.dialogAnswer` (default `true`) and records its options. */
class DialogV2 extends ApplicationV2 {
  static async confirm(options = {}) {
    env.dialogs.push(options);
    const yes = env.dialogAnswer ?? true;
    if (yes) await options.yes?.callback?.();
    else await options.no?.callback?.();
    return yes;
  }
}

/* -------------------------------------------- */
/*  Reset and factories                         */
/* -------------------------------------------- */

const CONST = Object.freeze({
  USER_ROLES: { NONE: 0, PLAYER: 1, TRUSTED: 2, ASSISTANT: 3, GAMEMASTER: 4 },
  CHAT_MESSAGE_STYLES: { OTHER: 0, OOC: 1, IC: 2, EMOTE: 3 },
});

/** Rebuild every Foundry global. A GM named "Gamemaster" is the current, active user. */
export function reset() {
  const dom = new JSDOM(
    "<!doctype html><html><head></head><body></body></html>",
  );
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.$ = jquery(dom.window);

  env.notifications = [];
  env.updates = [];
  env.dialogs = [];
  env.renders = [];
  delete env.dialogAnswer;

  globalThis.CONST = CONST;
  globalThis.CONFIG = {
    Actor: { documentClass: Actor },
    User: { documentClass: User },
    ChatMessage: {
      documentClass: ChatMessage,
      modes: { public: {}, ic: {}, gm: {}, blind: {}, self: {} },
    },
  };
  globalThis._del = _del;
  globalThis.foundry = {
    utils: { deepClone, expandObject, getProperty, randomID },
    data: { operators: { ForcedDeletion } },
    documents: { Actor, ChatMessage, User },
    applications: {
      api: {
        ApplicationV2,
        DocumentSheetV2,
        HandlebarsApplicationMixin,
        DialogV2,
      },
      handlebars: {
        renderTemplate: async (path, data) => renderTemplate(path, data),
      },
    },
  };
  Object.assign(globalThis, {
    Actor,
    ChatMessage,
    User,
    Collection,
    Application,
    Dialog,
    DocumentSheet,
    Handlebars,
  });

  const collections = new Map([
    ["Actor", new Collection()],
    ["ChatMessage", new Collection()],
    ["User", new Users()],
  ]);
  const settings = new ClientSettings();
  settings.register("core", "messageMode", {
    scope: "client",
    type: String,
    default: "public",
  });
  globalThis.game = {
    collections,
    actors: collections.get("Actor"),
    messages: collections.get("ChatMessage"),
    users: collections.get("User"),
    modules: new Collection([["unkenny", { id: "unkenny", active: true }]]),
    settings,
    i18n,
    user: null,
  };
  globalThis.Hooks = new FakeHooks();
  globalThis.ui = {
    chat: new ChatLog(),
    notifications: Object.fromEntries(
      ["info", "warn", "error"].map((type) => [
        type,
        (message) => {
          env.notifications.push({ type, message });
        },
      ]),
    ),
  };

  game.user = createUser("Gamemaster", { isGM: true });
}

/** Add a user to `game.users`. Pass `current: true` to make it `game.user`. */
export function createUser(
  name,
  { isGM = false, active = true, current = false } = {},
) {
  const role = isGM ? CONST.USER_ROLES.GAMEMASTER : CONST.USER_ROLES.PLAYER;
  const user = new User({ _id: randomID(), name, role, active });
  game.users.set(user.id, user);
  if (current) game.user = user;
  return user;
}

/** Add an actor to `game.actors`, with optional `unkenny` flags. */
export function createActor(name = "Actor", unkennyFlags = {}) {
  const actor = new Actor({
    _id: randomID(),
    name,
    flags: Object.keys(unkennyFlags).length ? { unkenny: unkennyFlags } : {},
  });
  game.actors.set(actor.id, actor);
  return actor;
}

/** Add a chat message to `game.messages` directly, without the creation workflow and its hooks. */
export function addMessage(data = {}) {
  const message = new ChatMessage.implementation({
    _id: randomID(),
    author: game.user.id,
    ...data,
  });
  game.messages.set(message.id, message);
  return message;
}

export function notifications(type) {
  return env.notifications
    .filter((n) => !type || n.type === type)
    .map((n) => n.message);
}

export function assertNoNotifications() {
  const warnings = env.notifications.filter((n) => n.type !== "info");
  if (warnings.length)
    throw new Error(
      "Unexpected notifications:\n" +
        warnings.map((n) => `${n.type}: ${n.message}`).join("\n"),
    );
}

export async function waitFor(predicate, { timeout = 5000 } = {}) {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeout)
      throw new Error("Timed out waiting for the expected state");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

reset();
