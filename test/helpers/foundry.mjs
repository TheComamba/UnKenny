// A small imitation of the Foundry VTT v14 client, just large enough for UnKenny's tests.
//
// Every test file imports this module first. It installs the Foundry globals (`game`, `Hooks`, `ui`,
// `CONFIG`, `foundry`, `ChatMessage`, ...) and `reset()` rebuilds them before each test. Behaviour follows
// the v14 client source wherever UnKenny depends on it; the relevant source files are named in comments.
import { readFileSync } from "node:fs";
import Handlebars from "handlebars";
import { JSDOM } from "jsdom";

/** Everything the fake Foundry recorded since the last `reset()`. */
export const env = {
  notifications: [],
  updates: [],
  batches: [],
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

/** foundry.utils.mergeObject for plain objects: a deep merge into a copy of `original`. */
function mergeObject(original, other) {
  const merged = deepClone(original);
  for (const [key, value] of Object.entries(other ?? {})) {
    merged[key] =
      isPlainObject(value) && isPlainObject(merged[key])
        ? mergeObject(merged[key], value)
        : value;
  }
  return merged;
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

  get uuid() {
    return `${this.documentName}.${this.id}`;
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

  /** One batched update request for several documents of this type, like Document.updateDocuments. */
  static async updateDocuments(updates = []) {
    env.batches.push({ documentName: this.documentName, updates });
    return updates.map(({ _id, ...changes }) => {
      const doc = this.collection.get(_id);
      doc.updateSource(changes);
      Hooks.callAll(
        `update${this.documentName}`,
        doc,
        changes,
        {},
        game.user.id,
      );
      return doc;
    });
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
  /** common/documents/user.mjs, with the default roles of common/constants.mjs USER_PERMISSIONS. */
  can(action) {
    const roles = { SETTINGS_MODIFY: CONST.USER_ROLES.ASSISTANT };
    if (!(action in roles)) throw new Error(`Unknown permission ${action}`);
    return this.role >= roles[action];
  }
}

class Actor extends Document {
  static documentName = "Actor";
  static defaultSource() {
    return { _id: null, name: "", type: "npc", ownership: {}, flags: {} };
  }
  /** common/abstract/document.mjs getUserLevel and testUserPermission, without embedded documents. */
  get isOwner() {
    if (game.user.isGM) return true;
    const level = this.ownership[game.user.id] ?? this.ownership.default ?? 0;
    return level >= CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER;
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

  /** client/documents/chat-message.mjs#renderHTML: fires `renderChatMessageHTML` with an HTMLElement. */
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
    // client/game.mjs: Foundry calls "init" before it loads the translations (then "i18nInit").
    i18n.loaded = hook !== "init";
    try {
      this.#run(hook, args, false);
    } finally {
      i18n.loaded = true;
    }
    return true;
  }
}

/* -------------------------------------------- */
/*  Settings                                    */
/* -------------------------------------------- */

/** client/documents/setting.mjs: a stored world or user setting. The value of an unregistered key stays raw. */
class Setting {
  constructor({ key, value, user = null }) {
    this.id = randomID();
    this.key = key;
    this.value = deepClone(value);
    this.user = user;
  }

  async delete() {
    game.settings.storage.get("world").delete(this.id);
    return this;
  }
}

/** client/documents/collections/world-settings.mjs: every stored world and user setting, of every user. */
class WorldSettings extends Collection {
  getSetting(key, user = null) {
    return this.find((s) => s.key === key && s.user === user);
  }
}

/** The browser's localStorage, which holds client settings as JSON strings. */
class ClientStorage {
  #items = new Map();
  getItem(key) {
    return this.#items.has(key) ? this.#items.get(key) : null;
  }
  setItem(key, value) {
    this.#items.set(key, String(value));
  }
  removeItem(key) {
    this.#items.delete(key);
  }
}

/**
 * client/helpers/client-settings.mjs: unregistered keys throw, `choices` must be {string: string}. Client
 * settings live in `storage.get("client")`; world and user settings are `Setting` documents in
 * `storage.get("world")`, which also keeps values of keys that are no longer registered. Like v14, `set` does
 * not check `choices` (only a DataField type is validated).
 */
class ClientSettings {
  settings = new Map();
  menus = new Map();
  storage = new Map([
    ["client", new ClientStorage()],
    ["world", new WorldSettings()],
  ]);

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
    const scope = ["world", "user"].includes(data.scope)
      ? data.scope
      : "client";
    this.settings.set(id, { ...data, scope, namespace, key, id });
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
    if (config.scope === "client") {
      const json = this.storage.get("client").getItem(config.id);
      return json === null ? deepClone(config.default) : JSON.parse(json);
    }
    const user = config.scope === "user" ? game.user.id : null;
    const doc = this.storage.get("world").getSetting(config.id, user);
    return deepClone(doc ? doc.value : config.default);
  }

  async set(namespace, key, value) {
    const config = this.#config(namespace, key);
    if (value === undefined) value = config.default;
    if (config.scope === "client") {
      this.storage.get("client").setItem(config.id, JSON.stringify(value));
    } else {
      const user = config.scope === "user" ? game.user.id : null;
      storeSetting(config.id, value, { user });
    }
    config.onChange?.(value);
    return value;
  }
}

/**
 * Store a world (or, with `user`, a user) setting directly, as if an earlier version had saved it. The key
 * need not be registered: `storeSetting("unkenny.apiKey", "sk-...")` sets up a 2.x world.
 */
export function storeSetting(id, value, { user = null } = {}) {
  const world = game.settings.storage.get("world");
  const doc = world.getSetting(id, user);
  if (doc) doc.value = deepClone(value);
  else {
    const created = new Setting({ key: id, value, user });
    world.set(created.id, created);
  }
}

/* -------------------------------------------- */
/*  Localization                                */
/* -------------------------------------------- */

const english = JSON.parse(
  readFileSync(new URL("../../src/lang/en.json", import.meta.url)),
);

function lookup(key) {
  // Foundry would return the key itself.
  if (!i18n.loaded)
    throw new Error(`"${key}" was localized before the translations loaded.`);
  if (!(key in english)) throw new Error(`Missing translation key: ${key}`);
  return english[key];
}

/** Strict on purpose: a typo in a key or placeholder is a test failure, not a silently broken string. */
const i18n = {
  lang: "en",
  loaded: true,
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

/**
 * client/applications/ux/form-data-extended.mjs: named form fields to values. An empty number input is null,
 * a checkbox is a boolean, everything else is the field's string value.
 */
class FormDataExtended {
  constructor(form) {
    this.object = {};
    for (const field of form.elements) {
      if (!field.name || field.disabled) continue;
      if (field.type === "checkbox") this.object[field.name] = field.checked;
      else if (["number", "range"].includes(field.type))
        this.object[field.name] =
          field.value === "" ? null : Number(field.value);
      else this.object[field.name] = field.value;
    }
  }
}

/** Escape text for an HTML attribute or element body. */
const escapeHTML = (text) => Handlebars.escapeExpression(String(text));

/**
 * client/applications/handlebars.mjs#selectOptions: `choices` is {value: label}, `selected` a value or an array
 * of them, and a string `blank` adds an empty first option unless the choices already have one.
 */
Handlebars.registerHelper("selectOptions", (choices, options) => {
  const { selected, blank, localize = false } = options.hash;
  const values = [selected ?? []].flat().map(String);
  const entries = Object.entries(choices).map(([value, label]) => ({
    value,
    label: localize ? i18n.localize(label) : label,
  }));
  if (typeof blank === "string" && !entries.some((e) => e.value === ""))
    entries.unshift({ value: "", label: blank });
  return new Handlebars.SafeString(
    entries
      .map(
        ({ value, label }) =>
          `<option value="${escapeHTML(value)}"${values.includes(value) ? " selected" : ""}>${escapeHTML(label)}</option>`,
      )
      .join(""),
  );
});

/**
 * foundry.applications.api.ApplicationV2: DEFAULT_OPTIONS merged along the class chain, the id from `{id}`,
 * registration in `foundry.applications.instances`, and the form submission workflow.
 */
class ApplicationV2 {
  static DEFAULT_OPTIONS = {
    id: "app-{id}",
    classes: [],
    tag: "div",
    window: {},
    form: {},
    actions: {},
    position: {},
  };
  static #nextId = 0;

  constructor(options = {}) {
    const chain = [];
    for (let cls = this.constructor; cls; cls = Object.getPrototypeOf(cls)) {
      if (Object.hasOwn(cls, "DEFAULT_OPTIONS")) chain.unshift(cls);
    }
    let merged = {};
    const classes = [];
    for (const defaults of [...chain.map((c) => c.DEFAULT_OPTIONS), options]) {
      classes.push(...(defaults.classes ?? []));
      merged = mergeObject(merged, defaults);
    }
    merged.classes = [...new Set(classes)];
    this.options = this._initializeApplicationOptions(merged);
    this.id = this.options.id.replace("{id}", this.options.uniqueId);
    this.rendered = false;
    this.element = null;
  }

  _initializeApplicationOptions(options) {
    options.uniqueId = String(++ApplicationV2.#nextId);
    return options;
  }

  get title() {
    return this.options.window.title ?? "";
  }

  async _prepareContext(_options) {
    return {};
  }

  async _renderHTML(_context, _options) {
    return "";
  }

  _onRender(_context, _options) {}

  /** Only a `force` render shows an application that is not rendered yet. `render(true)` is the legacy form. */
  async render(options = {}) {
    if (typeof options === "boolean") options = { force: options };
    if (!this.rendered && !options.force) return this;
    env.renders.push({ app: this, options });
    const context = await this._prepareContext(options);
    if (!this.element?.isConnected) {
      this.element = document.body.appendChild(
        document.createElement(this.options.tag),
      );
      this.element.id = this.id;
      this.element.className = this.options.classes.join(" ");
      if (this.options.tag === "form")
        this.element.addEventListener("submit", (event) => {
          this.submission = this._onSubmitForm(this.options.form, event);
        });
    }
    this.element.innerHTML = await this._renderHTML(context, options);
    foundry.applications.instances.set(this.id, this);
    this.rendered = true;
    this._onRender(context, options);
    return this;
  }

  /** client/applications/api/application.mjs#_onSubmitForm: a throwing handler is reported and keeps the app open. */
  async _onSubmitForm(formConfig, event) {
    event.preventDefault();
    const form = event.currentTarget;
    const { handler, closeOnSubmit } = formConfig;
    const formData = new FormDataExtended(form);
    if (typeof handler === "function") {
      try {
        await handler.call(this, event, form, formData);
      } catch (err) {
        ui.notifications.error(err.message, { console: false });
        return;
      }
    }
    if (closeOnSubmit) await this.close({ submitted: true });
  }

  async close() {
    this.rendered = false;
    this.element?.remove();
    foundry.applications.instances.delete(this.id);
    return this;
  }
}

/** client/applications/api/document-sheet.mjs */
class DocumentSheetV2 extends ApplicationV2 {
  static DEFAULT_OPTIONS = {
    id: "{id}",
    classes: ["sheet"],
    tag: "form",
    document: null,
    sheetConfig: true,
    form: {
      handler: DocumentSheetV2.#onSubmitDocumentForm,
      submitOnChange: false,
      closeOnSubmit: false,
    },
  };

  constructor(options = {}) {
    super(options);
    this.document = options.document;
  }

  _initializeApplicationOptions(options) {
    options = super._initializeApplicationOptions(options);
    options.uniqueId = `${this.constructor.name}-${options.document.uuid.replaceAll(".", "-")}`;
    return options;
  }

  get title() {
    return `${this.document.documentName}: ${this.document.name}`;
  }

  /** Without compendium locks: the owners of the document may edit it. */
  get isEditable() {
    return game.user.isGM || !!this.document.isOwner;
  }

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    return {
      ...context,
      document: this.document,
      source: this.document._source,
      editable: this.isEditable,
      user: game.user,
      rootId: this.id,
    };
  }

  static async #onSubmitDocumentForm(_event, _form, formData) {
    if (!this.isEditable) return;
    await this.document.update(expandObject(formData.object));
  }
}

/**
 * client/applications/api/handlebars-application.mjs: renders every entry of `PARTS` through Handlebars, in
 * order. Each part must render exactly one root element, as in Foundry.
 */
function HandlebarsApplicationMixin(Base) {
  return class extends Base {
    static PARTS = {};
    async _renderHTML(context) {
      return Object.entries(this.constructor.PARTS)
        .map(([partId, part]) => {
          const html = renderTemplate(part.template, context);
          const temp = document.createElement("template");
          temp.innerHTML = html;
          if (temp.content.children.length !== 1)
            throw new Error(
              `Template part "${partId}" must render a single HTML element.`,
            );
          return html;
        })
        .join("");
    }
  };
}

/** Submit a rendered application's form like a click on its submit button, and wait for the handler. */
export async function submitForm(app) {
  const event = new window.Event("submit", { cancelable: true });
  app.element.dispatchEvent(event);
  await app.submission;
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
  DOCUMENT_OWNERSHIP_LEVELS: { NONE: 0, LIMITED: 1, OBSERVER: 2, OWNER: 3 },
  CHAT_MESSAGE_STYLES: { OTHER: 0, OOC: 1, IC: 2, EMOTE: 3 },
});

/** Rebuild every Foundry global. A GM named "Gamemaster" is the current, active user. */
export function reset() {
  const dom = new JSDOM(
    "<!doctype html><html><head></head><body></body></html>",
  );
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.DOMParser = dom.window.DOMParser;

  env.notifications = [];
  env.updates = [];
  env.batches = [];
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
    utils: { deepClone, expandObject, getProperty, mergeObject, randomID },
    data: { operators: { ForcedDeletion } },
    documents: { Actor, ChatMessage, User },
    applications: {
      instances: new Map(),
      ux: { FormDataExtended },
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
