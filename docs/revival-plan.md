# UnKenny revival plan (target: 3.0.0, Foundry v14 only)

Written 2026-11-28 from an analysis of this repository, `~/git/AssetAuditor`, the shared
`foundry_scripts` submodule and the Foundry v14 (build 370) client source in
`~/foundryvtt_v14/resources/app/client`.

Decisions already taken:

| Topic             | Decision                                                                                                                                                                                                                                                                                                                                                                                          |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Package manager   | **npm everywhere**, because npm now has a release-age cooldown (`min-release-age`, in days). `foundry_scripts` already made the switch (submodule at `228ecb1`); UnKenny still has to drop `pnpm-lock.yaml`.                                                                                                                                                                                      |
| Node version      | Pinned by `foundry_scripts`: `setup.sh`/`update.sh` write the exact minimum Node version of the local Foundry installation (`FOUNDRY_LOCAL_INSTALLATION_PATH` in `.env`) into `.nvmrc` and refuse an npm older than 11.10.0.                                                                                                                                                                      |
| LLM client        | **Drop the `openai` SDK.** Call the HTTP APIs with plain `fetch`.                                                                                                                                                                                                                                                                                                                                 |
| Who calls the LLM | **The active GM's client** (`game.users.activeGM`) generates and posts every reply.                                                                                                                                                                                                                                                                                                               |
| Providers         | **OpenAI, Anthropic, Google Gemini and Mistral**, plus the existing generic "custom model + base URL" (any OpenAI-compatible endpoint). Gemini is called through Google's OpenAI-compatible endpoint and Mistral through its own chat completions endpoint, which follows OpenAI's, so both share the OpenAI adapter. Settings store a provider and a tier (low, medium, high), never a model ID. |
| Ollama            | **Removed completely**: `scripts/local_model.sh`, the "local" test mode, `RUN_LOCAL_TESTS`, the `llama3.2` test model, the VS Code launch configurations and every documentation mention.                                                                                                                                                                                                         |
| Foundry versions  | **Exactly v14**: `"minimum": "14"`, `"verified": "14"`, `"maximum": "14"`.                                                                                                                                                                                                                                                                                                                        |
| `/talk`           | The `talk` prefix belongs to the third-party module **Talking Actors** (`acd-talking-actors`, https://github.com/acd-jake/acd-talking-actors), not to Foundry core. It is kept as an option and documented as an optional integration with that module.                                                                                                                                           |

Each phase below is sized for one session, ends with green tests, and can be its own PR.
Phases 0–2 are the maintainability work; 3–6 are the architecture rework; 7 is the release.

---

## Findings (why each step exists)

### Tooling and maintainability

1. **Node version, package manager and cooldown are handled by `foundry_scripts` now.**
   The submodule (at `228ecb1`) pins Node to Foundry's requirement through `.nvmrc`, uses
   npm with `min-release-age=1`, enforces npm ≥ 11.10.0 (older npm silently ignores the
   key), and its `update.sh` pins packages that Foundry ships (here `handlebars` and
   `jquery`) to Foundry's exact versions. What is left in UnKenny: run the new `setup.sh`,
   commit the generated `.nvmrc`, and delete `pnpm-lock.yaml` and the dangling
   `pnpm-workspace.yaml` symlink (Phase 1). CI also tests Node 22, which Foundry v14 does
   not support (it needs `>=24.22.1 <25`).
2. **The `test_setup_script.yml` workflow will now fail.** It runs `setup.sh` in bare
   distro containers, but `setup.sh` needs a Foundry installation
   (`FOUNDRY_LOCAL_INSTALLATION_PATH`) to determine the Node version.
3. **The runtime "dependencies" are not runtime dependencies.**
   - `handlebars` and `jquery` are supplied by Foundry; here they are only used by tests.
     Foundry v14 ships **jQuery 3.7.1 and Handlebars 4.7.9**; `update.sh` now pins exactly
     those, but Dependabot does not know about the pins and will propose jQuery 4.
   - `openai` in `package.json` is never shipped. `src/scripts/shared.js` imports
     `https://cdn.jsdelivr.net/npm/openai/+esm` at runtime with **no version**. Every new
     openai release, including breaking majors, reaches all users immediately, and the
     module needs internet access to a third-party CDN.
4. **There are too many dev dependencies for what they do**: mocha, chai, sinon, c8,
   cross-env, dotenv, i18next and i18next-fs-backend. (`globals` stays: the shared ESLint
   config needs it, together with `eslint`, `@eslint/js` and `prettier`, which `setup.sh`
   adds.) AssetAuditor does the same job with `node --test`, `node:assert` and a single JSDOM
   helper. Node 24 has all of this built in: `node:test`, `mock.fn`/`mock.method`,
   `--experimental-test-coverage`, and `process.loadEnvFile()` instead of dotenv.
5. **Tests are not stable by design.**
   - "Remote" tests call real OpenAI/Gemini models on every PR (they cost money, need
     secrets, and depend on model behaviour and availability).
   - "Local" tests install Ollama and pull `llama3.2` inside CI. This is removed entirely
     (see the Ollama decision above).
   - CI runs everything on 3 OS × 2 Node versions, even though the code never touches the OS.
   - `src/` contains test-only logic (`isTestEnvironment()`, `NODE_ENV`), and a grep for
     the word "mocks" guards against leaks.
6. **There are 14 mock files** in `__mocks__/`, hand-written per Foundry class, each
   imitating a slightly different subset of Foundry. AssetAuditor's single
   `tests/helpers/foundry.mjs` is easier to keep in sync.

### Foundry quirks and workarounds in the code (all checked against v14 source)

| #   | Current workaround                                                                                                                                                                                                  | Problem                                                                                                                                                                                                                                                                                                                                                                                                               | Stable v14 replacement                                                                                                                                                                                                                                                                                                            |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A   | Replaces `CONFIG.ChatMessage.documentClass` with a subclass, done twice (`init` and `setup`), plus `classContainsUnKennyChatMessage` because other modules also replace the class.                                  | It fights other modules over a global and depends on load order. The comment says the `instanceof` check fails "sporadically".                                                                                                                                                                                                                                                                                        | Document hooks only: `preCreateChatMessage` (flag the message) and `createChatMessage` (trigger the reply on the active GM). No class replacement.                                                                                                                                                                                |
| B   | Posts the reply through `ui.chat.processMessage(text + "#UnKennyResponseChatDataInJsonFormat: {json}")`, then parses that JSON back out of the content in an overridden `_initialize` to set the speaker and flags. | A string protocol hidden in message content. It breaks if content gets sanitised or reformatted, or if the LLM's output contains the marker.                                                                                                                                                                                                                                                                          | `ChatMessage.implementation.create({content, speaker: ChatMessage.getSpeaker({actor}), whisper, flags: {unkenny: {...}}}, {messageMode})`.                                                                                                                                                                                        |
| C   | `async _preCreate` override calls an async alias lookup and fires `triggerResponse` without awaiting it, before the message exists.                                                                                 | It replies even if creation fails, and the reply runs on the sender's client.                                                                                                                                                                                                                                                                                                                                         | `createChatMessage` hook, runs after the message is saved; the code checks `game.user === game.users.activeGM`.                                                                                                                                                                                                                   |
| D   | The `prefix` setting builds chat-command strings: `"/whisper <user> "` and `"/talk "`.                                                                                                                              | `/talk` is **not** a Foundry core command; it comes from the **Talking Actors** module (`acd-talking-actors`), which reads it in its `chatMessage` hook, speaks the text through a TTS connector and posts its own message. None of this is documented in UnKenny, and without that module active the text "/talk …" is posted literally. `/whisper Name` without brackets breaks for user names that contain spaces. | A "reply mode" option: `default` / `public` / `whisper to requester` / `GM only`, built with `whisper: [userIds]` and `ChatMessage.applyMode`; plus `talk (requires Talking Actors)`, which stays on `ui.chat.processMessage("/talk " + text, {speaker})` so that Talking Actors' `chatMessage` hook still sees it (see Phase 4). |
| E   | `getActorSheetHeaderButtons` hook.                                                                                                                                                                                  | AppV1 only; deprecated since v13 and removed in v16.                                                                                                                                                                                                                                                                                                                                                                  | `getHeaderControlsActorSheetV2(app, controls)`; entries are `{icon, label, action, onClick, visible, ownership}`. Keep the V1 hook only as a fallback for systems still on V1 sheets.                                                                                                                                             |
| F   | `getChatLogEntryContext` hook with jQuery `li.data("messageId")`.                                                                                                                                                   | **That hook name no longer fires**; v14 fires `getChatMessageContextOptions`, and entries are `{label, icon, visible(li), onClick(event, li)}` with `li.dataset.messageId`. The "remove from conversation" menu entry is therefore probably dead today.                                                                                                                                                               | Use the v14 hook and entry shape.                                                                                                                                                                                                                                                                                                 |
| G   | `renderChatMessage` / `renderChatLog` hooks using jQuery `html.find(...)`, an inline `style=`, and a button injected into `.control-buttons`.                                                                       | v13+ hands over an `HTMLElement`, not jQuery (`renderChatMessageHTML`). Injecting into `.control-buttons` depends on core markup, which core hides for GMs in some layouts (`chat.mjs:1531`).                                                                                                                                                                                                                         | `renderChatMessageHTML` with plain DOM and a CSS class in `styles/unkenny.css`. Move "clear all conversations" to a GM-only settings menu (`game.settings.registerMenu`) with `DialogV2.confirm`. Stable API, no DOM injection.                                                                                                   |
| H   | `UnKennySheet extends DocumentSheet`, `Dialog`, `UnKennyInfo extends Dialog`.                                                                                                                                       | AppV1; deprecated since v13, removed in v16. Manual `isSelected` bookkeeping plus an `_onChangeInput` override. `UnKennyInfo` is unused.                                                                                                                                                                                                                                                                              | `HandlebarsApplicationMixin(DocumentSheetV2)` with `PARTS`, a `form` handler and the `{{selectOptions}}` helper; `DialogV2.confirm`; delete `UnKennyInfo`.                                                                                                                                                                        |
| I   | Flags are written with about 10 separate `setFlag`/`unsetFlag` calls on save, and read with `await getFlag(...)` everywhere.                                                                                        | 10 database round-trips and re-renders per save. `getFlag` is synchronous, so the `async` spreads needlessly; that is why alias lookup cannot run inside a synchronous `preCreate` hook.                                                                                                                                                                                                                              | A single `actor.update({flags: {unkenny: {...}}})`, using `_del` (v14 `ForcedDeletion`; the `-=` key syntax is deprecated in v14) for cleared values. Make flag reads synchronous.                                                                                                                                                |
| J   | The `model` setting's `choices` are computed once at `init` from `customModel`.                                                                                                                                     | Changing the custom model only appears after a reload, and nothing tells the user.                                                                                                                                                                                                                                                                                                                                    | `requiresReload: true` on `customModel`, or build the choices lazily.                                                                                                                                                                                                                                                             |
| K   | `minNewTokens` setting and actor flag.                                                                                                                                                                              | It is never sent to any API.                                                                                                                                                                                                                                                                                                                                                                                          | Remove it (3.0.0 is breaking anyway).                                                                                                                                                                                                                                                                                             |
| L   | `temperature` / `frequency_penalty` / `max_tokens` are sent to every model.                                                                                                                                         | Current reasoning models reject or ignore these. OpenAI GPT-5-family wants `max_completion_tokens` and rejects non-default `temperature`. Anthropic's current models return a 400 for `temperature`. Thinking tokens can use up a 250-token budget and leave an empty reply.                                                                                                                                          | Send neither, and always each model's lowest reasoning effort, from a small per-model table (see Phase 3).                                                                                                                                                                                                                        |
| M   | The LLM's reply is inserted as HTML (newlines become `<br>`).                                                                                                                                                       | Players can prompt-inject markup into a message every client renders.                                                                                                                                                                                                                                                                                                                                                 | Escape the reply text, then convert newlines.                                                                                                                                                                                                                                                                                     |
| N   | The world-scoped `apiKey` setting.                                                                                                                                                                                  | World settings reach every client, so every player can read the key. Generation on the GM's client is what makes the fix possible.                                                                                                                                                                                                                                                                                    | See Phase 6.                                                                                                                                                                                                                                                                                                                      |

---

## Phase 0: foundry_scripts (done; submodule at `228ecb1`)

The submodule now provides npm with the cooldown, the Node pin through `.nvmrc`, the npm
version check, the pins for Foundry-shipped packages, and `format.sh` / `lint.sh`
(Prettier and ESLint). Small leftovers, none blocking UnKenny:

- `setup.sh` still bootstraps nvm with install script `v0.38.0` (2021).
- `.npmrc` has no `engine-strict=true`, so `engines` ranges are only warnings. Optional;
  `devEngines` (Phase 1) errors without it.
- The distro test for `setup.sh` (`test_setup_script.yml`, currently in UnKenny) belongs in
  foundry_scripts, and needs a fake Foundry `package.json` fixture plus
  `FOUNDRY_LOCAL_INSTALLATION_PATH` to work now.
- AssetAuditor: update the submodule there too, delete its `pnpm-lock.yaml`.
- `setup.sh` detects nvm with `command -v nvm`, which fails in a non-interactive shell where
  nvm is not loaded yet, so it re-runs the nvm installer every time. Source
  `$NVM_DIR/nvm.sh` first, as `update.sh` does.
- A `node_modules` left over from pnpm (it contains `node_modules/.pnpm`) makes
  `npm install` crash with `Cannot read properties of null (reading 'matches')`. `setup.sh`
  could delete `node_modules` when it finds `.pnpm` in it. AssetAuditor will hit this too.

## Phase 1: tooling in UnKenny (done)

Outcome: commits `f9bc25b` (npm, `.nvmrc`, lockfile, `package.json`), `f80d291` (Prettier)
and `03ba5d3` (CI, Dependabot, Ollama removal). Deviations from the steps below:

- The committed `package-lock.json` was out of sync with `package.json`, so it was deleted and
  regenerated from scratch, and `node_modules` (pnpm layout) was deleted as well.
- `.prettierrc.json` (a symlink into `foundry_scripts`) is committed too, because the CI
  format check needs it.
- `actions/checkout` was also bumped (to v7) in the open-markers check and consistency workflows.
- `.vscode/launch.json` lost "Run all tests" as well; without the local part it equalled
  "Run remote model tests".
- `scripts/test.sh` now runs `npm test` instead of `test:coverage`.
- Left over: `npm ci` still prints one deprecation warning (`glob@10`, from mocha/c8), and
  `npm audit` reports findings in the same test-only packages plus `handlebars` 4.7.9 (the
  version Foundry ships). Both disappear with Phase 2.

1. Add `FOUNDRY_LOCAL_INSTALLATION_PATH=~/foundryvtt_v14` to `.env` (it is not there yet),
   then run `foundry_scripts/setup.sh`. It removes the `pnpm-workspace.yaml` symlink, writes
   `.nvmrc` (24.22.1), and adds `prettier`, `eslint`, `@eslint/js` and the `eslint.config.mjs`
   / `.prettierrc.json` files. Commit `.nvmrc` and `eslint.config.mjs`; delete
   `pnpm-lock.yaml`; run `foundry_scripts/update.sh` once so `package-lock.json` is
   regenerated and `handlebars`/`jquery` are pinned to Foundry's versions.
2. Run `foundry_scripts/format.sh` once, as a separate commit. Linting waits until Phase 7:
   Phases 3 to 6 rewrite most of the code, so fixing lints now would be wasted work.
3. `package.json`:
   - `"private": true`, and fill in `"author"`.
   - `"engines": {"node": ">=24.22.1 <25"}`.
   - `"devEngines": {"runtime": {"name": "node", "version": ">=24.22.1 <25", "onFail": "error"},
"packageManager": {"name": "npm", "version": ">=11.10.0", "onFail": "error"}}`, so that
     `npm ci` outside the scripts (CI, a fresh clone) also refuses an npm without the cooldown.
   - Move `handlebars`, `jquery` and `openai` to `devDependencies` (`openai` disappears in
     Phase 3, `jquery` in Phase 5). `update.sh` keeps the pins in whichever field they are.
4. `.github/workflows/test.yml`: a single job on `ubuntu-latest` using
   `actions/setup-node` with `node-version-file: .nvmrc` and `cache: npm`, then `npm ci`,
   `foundry_scripts/format.sh --check` and `npm test` (`foundry_scripts/lint.sh` is added in
   Phase 7). Drop the
   Windows/macOS/Node matrix and the remote/local branches; they come back as a separate,
   opt-in workflow in Phase 2. Bump `actions/checkout` and `actions/setup-node` to their
   current major versions. Delete `test_setup_script.yml` from UnKenny (see Phase 0).
5. `.github/dependabot.yml`:
   - Add a `github-actions` ecosystem.
   - Add `cooldown: {default-days: 1}` to both ecosystems.
   - Fix the group: `patterns` matches package names, so the current
     `patterns: ["minor", "patch"]` groups nothing. Use
     `patterns: ["*"]` + `update-types: ["minor", "patch"]`.
   - Add `ignore` entries for `handlebars` and `jquery` (all versions): `update.sh` pins
     them to whatever Foundry ships, and a Dependabot bump would undo that.
6. Delete `scripts/test.ps1`. Simplify `scripts/test.sh` to `npm test` plus optional
   `--live`. Update `CONTRIBUTING.md`, and add a "Development" section to the README
   (`nvm install && npm ci && npm test`) like AssetAuditor's.
7. Remove Ollama completely:
   - Remove the `--local`/`-l`/`--all` handling and `RUN_LOCAL_TESTS` from `scripts/test.sh`.
   - Delete the "Run local model tests" configuration in `.vscode/launch.json`, and the
     local part of "Run all tests".
   - Remove the local branch in `test/test-utils.js`: `setupLocalModels`, the `llama3.2`
     model, the `127.0.0.1:11434` base URL, and the local cases in `testIfModelsEnabled` /
     `getAvailableModels`.
   - Run `git grep -i -E "ollama|llama|11434|RUN_LOCAL|local_model"` to confirm nothing is
     left.

**Done when** a fresh clone runs `nvm install && npm ci && npm test` with no warnings, CI is
one green job (format, test), and `package-lock.json` is the only lockfile.

## Phase 2: test harness in AssetAuditor style (done)

Outcome: 113 tests in `test/*.test.mjs` run offline in about 1 s. Coverage went from 77.7 % of
lines (95.7 % branches, 84.6 % functions) to 99.3 % (96.5 %, 98.7 %). Deviations and discoveries:

- The helper builds documents the way v14 does: `getFlag` is synchronous and throws for unknown
  scopes, `create` runs `_preCreate`, the `preCreate` hook, a simulated server round trip (one
  macrotask) and the `create` hook, unregistered settings throw, and `set` validates `choices`.
  Tests that relied on the looser mocks (unregistered settings, `null` for unset flags) were
  adjusted to the real behaviour.
- The 2.x code loads the openai SDK from a CDN. Instead of keeping `isTestEnvironment()`, the
  helper registers a Node resolve hook (`module.registerHooks`) that maps CDN imports to the local
  package. `src/` contains no test logic any more.
- `chat-message-rendering.js` read `message.user`, which no longer exists in v14 (it is `author`),
  so every NPC reply threw while being rendered. Fixed in `src/` (one line).
- Correction to finding D: without Talking Actors, v14's `processMessage` does not post "/talk …"
  literally; it **throws** "not a valid chat command". The Phase 4 fallback is therefore needed
  to avoid an error, not just a cosmetic issue. A test records the current behaviour.
- Other 2.x behaviours now recorded by tests, all replaced in Phases 3 and 4: a curated model
  without API key throws from the SDK constructor instead of showing a notification;
  `finish_reason: "length"` is ignored; whether the new request appears twice in the history
  depends on the alias lookup finishing before the server round trip (finding C).
- The fake server also serves Anthropic `POST /v1/messages`, checked by `test/llm-server.test.mjs`;
  no source code uses it yet.
- `test/live/env.mjs` accepts `GOOGLE_API_KEY` (the 2.x name in `.env`) as a fallback for
  `GEMINI_API_KEY`. The first run of `models-exist` found that **OpenAI no longer lists
  `gpt-4.1-nano`**, so it fails until Phase 3 updates the model table; Gemini passed.
- The GitHub secrets `ANTHROPIC_API_KEY` and `GEMINI_API_KEY` have to be added (or the Google
  secret renamed) for `live.yml`. Its manual trigger has a checkbox for the paid generation check.
- `scripts/check-foundry-api.sh ~/foundryvtt_v14` reports `getChatLogEntryContext` as missing
  (finding F) and passes everything else. That failure is expected until Phase 5.
- Left over: `jsdom` stays at ^28 (AssetAuditor uses ^30), and `npm audit` still reports
  `handlebars` 4.7.9, which is pinned to Foundry's version.

1. Create `test/helpers/foundry.mjs` (pattern: AssetAuditor `tests/helpers/foundry.mjs`).
   It builds a JSDOM, `game` (actors, messages, users including `activeGM`, settings with
   `register`/`get`/`set` and `choices` validation, `i18n`), `Hooks` (records `on`/`once`
   and can `call`), `ui.notifications`, `ChatMessage` (with `getSpeaker`, `create` that
   fires `preCreate`/`create` hooks, `applyMode`), `foundry.applications.api`
   (`ApplicationV2`, `DocumentSheetV2`, `HandlebarsApplicationMixin`, `DialogV2`), and the
   `_del` operator. A `reset()` function runs before each test.
2. i18n: the AssetAuditor-style `translate` from `src/lang/en.json`. Keep the useful
   strictness of the current mock: throw on a missing key, on a placeholder that is missing
   from the string, and on `localize` called with arguments.
3. Fake LLM server: `test/helpers/llm-server.mjs`, built on `node:http` and listening on
   port 0. It implements `POST /v1/chat/completions` and `POST /v1/messages`, records each
   request (headers and body), and answers with scripted responses: success, HTTP 4xx/5xx,
   malformed JSON, empty content, or a reply stopped at the token limit. Every LLM test
   points the base URL at it, so the default suite is deterministic, offline and needs no
   API key.
4. Port the existing tests to `node:test` and `node:assert/strict`, test by test, keeping
   the behaviours they check. Replace sinon with `mock.fn()`/`mock.method()` from
   `node:test`.
5. `package.json` scripts:
   - `"test": "node --test test/*.test.mjs"`
   - `"test:coverage": "node --test --experimental-test-coverage --test-coverage-include='src/**' test/*.test.mjs"`
   - `"test:live": "node --test test/live/*.test.mjs"`: real providers; reads `.env` with
     `process.loadEnvFile()` and skips each provider that has no key.
6. Live checks that cost nothing: `test/live/models-exist.test.mjs` calls `GET /v1/models`
   for OpenAI, Anthropic and Gemini (`GET /v1beta/openai/models`) and asserts that every
   curated model ID still exists. This
   catches deprecations before users do. A tiny one-message generation per model is a
   second, opt-in check.
7. `.github/workflows/live.yml`: `workflow_dispatch` plus a weekly `schedule`, using the
   repository secrets `OPENAI_API_KEY`, `ANTHROPIC_API_KEY` and `GEMINI_API_KEY`. It is **never** a required
   PR check.
8. Remove mocha, chai, sinon, c8, cross-env, dotenv, i18next and i18next-fs-backend, then
   `__mocks__/` and `mocha.setup.js`. Remove `isTestEnvironment()` and the "mocks" grep.
9. Optional, local only: `scripts/check-foundry-api.sh ~/foundryvtt_v14`. It greps the
   installed Foundry client for every hook name and API UnKenny uses (`hooks.mjs`, the
   `chat.mjs` context menu `hookName`, `DialogV2`, `DocumentSheetV2`, `_del`). Run it when
   Foundry updates; it would have caught finding F.

**Done when** the end state is `devDependencies` = `jsdom` plus the lint/format tooling
(`prettier`, `eslint`, `@eslint/js`, `globals`) (+ `handlebars`, `jquery` until Phase 5),
runtime `dependencies` is empty, and coverage is at least the current
level.

## Phase 3: LLM layer without SDK, plus the model update (done)

Outcome: 142 offline tests; coverage 99.7 % of lines, 96.9 % of branches, 99.0 % of functions. The `openai`
package, the CDN import and the test resolve hook for it are gone. Deviations and discoveries:

- **Curated models** (verified 2026-11-29 with the new `scripts/list-models.sh`):
  Anthropic `claude-haiku-5-5`, `claude-sonnet-5-5`; OpenAI `gpt-6-luna` (small), `gpt-6.1-terra` (medium),
  `gpt-6.2-sol` (large); Gemini `gemini-4-argon` (small), `gemini-4-neon` (medium), `gemini-4-carbon` (large).
  Suggested successors for the Phase 6 migration: `gpt-4.1-nano` → `gpt-6-luna`, `gpt-4.1-mini` and `gpt-4o` →
  `gpt-6.1-terra`, `gemini-2.5-flash-lite` → `gemini-4-argon`.
- **Spike** (item 1): done with hand-made CORS preflights (`OPTIONS` with an `Origin` header) instead of a
  browser console. All three endpoints allow the headers UnKenny sends. The real Anthropic response carries
  `access-control-allow-origin: *` with `anthropic-dangerous-direct-browser-access: true`. Confirm once from
  inside Foundry during the Phase 7 smoke test.
- **Temperature, repetition penalty and configurable reasoning effort were dropped** after Phase 3 had
  built them. `scripts/probe-models.sh` (new) showed that luna and terra accept
  `temperature`/`frequency_penalty` only at `reasoning_effort: "none"`, sol never, Anthropic never, and
  Gemini has no `frequency_penalty`. Supporting the two knobs would have needed effort-dependent greying out
  in the sheet and the settings, plus warnings, for a small effect on NPC chat. So UnKenny now sends neither,
  and always sends each model's **lowest** reasoning effort. Thinking tokens would otherwise use up the
  reply's budget (finding L). The model table is `{id, label, provider, tokenParam, reasoningEffort}`, where
  `reasoningEffort` is that lowest value (`null` sends none; custom models get `null`). The `temperature`
  and `repetitionPenalty` settings, sheet fields and translation strings are gone. Phase 6 removes the old
  values. All three OpenAI models require `max_completion_tokens`.
- `extraBody` was dropped from the table: no curated model needs it.
- **Gemini was only partly verified** (resolved later, see below). The Google key in `.env` gets HTTP 429 (no quota) for every `gemini-4-*`
  generation. The free request validation showed that the endpoint knows the efforts
  `none, minimal, low, medium, high, xhigh`. Per model, the table uses the conservative `"low"`. Once the key
  has quota, run `scripts/probe-models.sh google gemini-4-argon gemini-4-neon gemini-4-carbon` and
  `LIVE_GENERATION=true npm run test:live`, then adjust the `GOOGLE` entry in `models.js`.
- Live generation through the new code passes for all three OpenAI and both Anthropic models.
- **Provider and tier instead of model IDs** (added after Phase 3, 2026-11-29). The `model` setting and actor
  flag store a choice such as `"anthropic:low"` (tiers `low`, `medium`, `high`), or `"custom"` for the model
  named in `customModel`. `models.js` maps each choice to the current model ID, so replacing a retired model
  (Claude Haiku 5.5 → a later Haiku) is an edit of the table and no breaking change. An unknown choice, such
  as a 2.x model ID, gives an error notification instead of being treated as a custom model. The custom
  option is always offered and its label no longer contains the model name, so changing `customModel` no
  longer needs a reload (finding J). Model labels drop the provider prefix ("Claude Haiku 5.5"); the
  dropdown shows "Anthropic: Low (Claude Haiku 5.5)".
- **Tiers** (verified 2026-11-29): Anthropic `claude-haiku-5-5`, `claude-sonnet-5-5`, `claude-opus-5-5`
  (new); OpenAI luna, terra, sol; Gemini argon, neon, carbon; **Mistral** (new) `mistral-small-2603`,
  `mistral-medium-2604`, `mistral-large-4-0`. Opus accepts the effort `low`. Mistral Small and Medium accept
  only `none` and `high`, Large 4 only `low`, `medium` and `high`. Mistral's CORS preflight allows any origin
  with `Authorization` and `Content-Type`.
- Mistral's reasoning models answer with `content` as a list of parts (`thinking`, then `text`); the OpenAI
  adapter joins the text parts. Mistral errors look like `{object: "error", message}`, where `message` is an
  object for validation errors.
- **Gemini is now verified**: the key has quota. All three models accept `reasoning_effort: "none"`, which
  replaced the conservative `"low"`. Live generation passes for all twelve models.
- `scripts/probe-models.sh` now covers all four providers (Anthropic through its Messages API) and, without
  arguments, probes every curated model; `list-models.sh` and the live tests include Mistral
  (`MISTRAL_API_KEY`, also a secret of the live workflow).
- Still one `apiKey` for every provider until Phase 6. A curated model without a key now gets a notification
  ("No API key set for …") instead of a thrown error. A custom model without a key gets no `Authorization`
  header, where 2.x sent a placeholder key.
- `baseUrl` still overrides the URL of the curated providers too, as in 2.x; the tests rely on it to reach the
  fake server. Phase 6 should limit it to custom models. Otherwise a world `baseUrl` meant for a custom
  endpoint also redirects Claude, GPT and Gemini requests, together with their keys.
- A reply cut off at the token limit now gives a warning. If it is empty (all tokens went to reasoning), the
  warning suggests raising the limit. A refusal gives an error and posts nothing.
- Retries wait for `retry-after` (capped at 10 s), or 1 s if that header is missing. The fake server can send
  the header (`{status, retryAfter}`) and refusals (`{refusal: true}`).

The steps below are the plan as written. Steps 4, 5 and 8 were later reduced as described above: no sampling
parameters, no effort mapping, no dropped-parameter warnings.

1. **Spike first (30 min, by hand from a browser console in a running Foundry):**
   - Can `fetch("https://api.anthropic.com/v1/messages")` be called from the browser with
     the header `anthropic-dangerous-direct-browser-access: true`? (CORS)
   - The same for OpenAI `/v1/chat/completions` and for Gemini
     `https://generativelanguage.googleapis.com/v1beta/openai/chat/completions` (2.x
     already called Gemini from the browser through the SDK, so this is expected to work).
2. `src/scripts/providers/openai-chat.js`: `POST {baseUrl}/chat/completions`. Used for
   OpenAI, for Gemini (fixed base URL
   `https://generativelanguage.googleapis.com/v1beta/openai/`, key as `Bearer` token) and
   for custom OpenAI-compatible endpoints.
3. `src/scripts/providers/anthropic-messages.js`: `POST https://api.anthropic.com/v1/messages`
   with headers `x-api-key`, `anthropic-version: 2026-10-21` and
   `anthropic-dangerous-direct-browser-access: true`.
   - `system` goes top-level, not into `messages`.
   - `max_tokens` is required.
   - **Never send `temperature`, `top_p` or `top_k`.** API version `2026-10-21` returns a
     400 for them on every model.
   - Send the configured reasoning effort (item 4) as `output_config: {effort}`. Always
     send it: on Claude Haiku 5.5 the API default is `medium`, but UnKenny's default is
     the lowest level.
   - Read the text from the `content` blocks where `type === "text"`, and check
     `stop_reason`: handle `max_tokens` and `refusal` with a clear notification.
   - Consecutive messages with the same role are allowed (the API merges them), so the
     message history needs no reshaping.
4. `src/scripts/models.js` becomes a capability table. Each entry has `{id, label, provider,
tokenParam, supportsTemperature, supportsFrequencyPenalty, effortLevels, extraBody}`.
   Custom models get the permissive defaults (every parameter is sent).
   - `effortLevels` is the ordered list of reasoning-effort values the model accepts, in
     the provider's own spelling (for example `["low", "medium", "high"]` for Anthropic,
     `["minimal", "low", "medium", "high"]` for an OpenAI reasoning model), or `null` for
     a model without reasoning. The request code sends it as `output_config.effort`
     (Anthropic) or `reasoning_effort` (OpenAI, Gemini, custom).
   - **Reasoning effort is a modifiable parameter**, like `temperature`: a world default
     (Phase 6) and a per-actor override (Phase 5). Its values are provider-neutral:
     `lowest` (the default), `low`, `medium`, `high`. `lowest` maps to the first entry of
     `effortLevels`; the others map to the same-named entry, or to the nearest one the
     model accepts. Lowest is the default because NPC chat rarely benefits from
     reasoning, and thinking tokens use up the reply's token budget (finding L).
   - Custom models: send `reasoning_effort` only when the user picked something other
     than `lowest`, and pass the neutral value through as is. An endpoint without
     reasoning would otherwise reject the request.
   - Export a small lookup (`getModelCapabilities(modelId)`) so the UI in Phases 5 and 6
     reads the same table as the request code.
   - When the request code drops a parameter whose configured value differs from the
     default, show the GM **one** warning per session and model, naming the model and the
     parameter ("Claude Haiku 5.5 does not support temperature; the value is ignored").
     The user then finds out even if they never open the sheet. The same applies when a
     reasoning effort is ignored (`effortLevels: null`) or mapped to a different level.
5. Curated models. Verify each ID with `GET /v1/models` on the day of implementation:
   - **Anthropic** (prices per million input/output tokens): `claude-haiku-5-5`
     ($0.10 / $0.50), the obvious default for NPC chat, and `claude-sonnet-5-5`
     ($2 / $10) for higher quality.
   - **OpenAI**: the current small, cheap GPT-5-family models (nano/mini tier plus one
     flagship). For reasoning models, send `max_completion_tokens` instead of
     `max_tokens`, send no `temperature`/`frequency_penalty`, and record the accepted
     `reasoning_effort` values in `effortLevels`. Identify the exact IDs at
     implementation time; they were not checked for this plan.
   - **Gemini**: the current cheap Flash/Flash-Lite models plus one Pro model, replacing
     2.x's `gemini-2.5-flash-lite`. Record which `reasoning_effort` values each model
     accepts through the OpenAI-compatible endpoint in `effortLevels`, and check which of
     `temperature`/`frequency_penalty` it still accepts. Identify the exact IDs at
     implementation time.
6. Shared request code in `llm.js`: `AbortSignal.timeout(60_000)`, one error format
   (provider, HTTP status, provider error message), escaping of the reply text (finding M),
   and no retries beyond one on 429/5xx.
7. Delete `openai-api.js`, `loadExternalModule`, and the `openai` dev dependency.
8. Tests (fake server): the exact request body per provider and model class, header
   presence, the missing-key error, each error path, and the reply-escaping case. Also
   check that the dropped-parameter warning fires once for a non-default value and not
   at all for the default. For reasoning effort: `lowest` sends each model's first
   level, `high` on a model whose top level is `medium` sends `medium` (with the
   warning), a non-reasoning model gets no effort field, and a custom model gets
   `reasoning_effort` only for a non-`lowest` value.

## Phase 4: chat flow on hooks, generated by the GM (done)

Outcome: 174 offline tests; coverage 99.8 % of lines, 96.7 % of branches, 99.0 % of functions. The `ChatMessage`
subclass, the JSON string protocol and `prefix.js` are gone. Deviations and discoveries:

- **The `replyMode` setting and actor flag exist already** (taken from Phase 6 item 1), because the reply modes
  needed a place to be chosen. Modes: `default`, `public`, `whisper`, `gm`, `talk` (`src/scripts/reply-mode.js`).
  `default` answers with the audience of the request: public if it was public, otherwise its whisper recipients
  plus its author. The AppV1 sheet got a reply-mode select in place of the prefix select (empty entry = world
  setting). The `prefix` setting, flag and strings are gone; stored 2.x values sit unused until the Phase 6
  migration. An unknown flag value, such as a 2.x prefix, gives a warning and uses `default`.
- **Talking Actors timing.** The installed Talking Actors **1.4.0** (verified for v14; the plan named 1.1.0) starts
  `ChatMessage.create` inside its `chatMessage` hook **without awaiting it**, so its message can reach
  `preCreateChatMessage` after `processMessage` has returned. Clearing the pending entry in `finally` (step 2)
  would race. Instead each entry is consumed by the first matching `preCreateChatMessage` and expires after 5 s
  (no timer: it carries a timestamp, pruned on access). It is dropped at once if `processMessage` throws. A
  setup where Talking Actors posts nothing (its "post to chat" option off) thus leaves nothing behind for long.
  The README section names 1.4.0. It was checked by reading its source and imitated in a test; a real run is
  part of the Phase 7 smoke test.
- **New flag `requester`** on replies (user id). The reply's author is now the GM, so the "Speaking with …"
  marker read the GM's name from `message.author`. The marker now uses the flag and falls back to the author for
  2.x replies, whose author was the requester.
- An **ambiguous alias** also reported "not found" (two errors). Fixed; `findAdressedActor` only reports "not
  found" when no actor has the alias.
- Errors in the reply (no model, no key, HTTP errors) are shown **on the GM's client**, not to the player who
  asked. Only "no GM online" and alias errors reach the sender.
- `htmlToText` uses `DOMParser` (an inert document: no image loads, no handlers), with `<br>` and closing block
  tags turned into newlines. The request itself is now taken from the stored message and left out of the
  history, so it no longer depends on timing (finding C).
- Step 3 (a "thinking" indicator) was skipped. A notification on every request would mostly disturb the GM.
- `llm.js` lost `generateResponse`; `chat-message-response.js` builds the conversation and calls
  `getResponseFromLlm`. Flag reads are synchronous in the chat code and `isUnKenny`. The sheet still awaits
  them until Phase 5.
- Step 6 (an old 2.x world) is still open: do it in the Phase 7 smoke test.

1. `preCreateChatMessage(message, data, options, userId)`. This hook is synchronous, so
   everything it calls must be synchronous.
   - Find the addressed alias in the text content, then the actor (synchronous flag reads,
     finding I).
   - `message.updateSource({"flags.unkenny.conversationWith": actor.id})`.
   - If `!game.users.activeGM`, warn the sender that UnKenny needs a GM online.
2. `createChatMessage(message, options, userId)`: return early unless
   `game.user === game.users.activeGM`, the message has the `conversationWith` flag, and it
   is not itself a reply (`flags.unkenny.isResponse`). Otherwise collect the conversation,
   call the LLM, and create the reply (finding B).
   - The reply mode comes from the new option (finding D). "Whisper to requester" means
     `whisper: [message.author.id]`, which is why the author must be taken from the
     message, not from `game.user`.
   - **`talk` mode (Talking Actors integration):**
     - Talking Actors handles `/talk` inside the `chatMessage` hook, which only
       `ChatLog#processMessage` fires, and then creates its own ChatMessage from
       `chatData.user` and `chatData.speaker`, **dropping any flags**. So in this mode the
       GM client calls `ui.chat.processMessage("/talk " + text, {speaker:
ChatMessage.getSpeaker({actor})})`; v14's `processMessage` accepts `speaker`, so no
       JSON smuggling is needed.
     - Tag the resulting message: before calling `processMessage`, record the actor in a
       module-level "pending replies" set. In `preCreateChatMessage` on the GM client, a
       message whose `speaker.actor` is pending gets
       `flags.unkenny.{conversationWith, isResponse}`. Clear the entry afterwards, in
       `finally`.
     - Availability: offer the option only when
       `game.modules.get("acd-talking-actors")?.active`. If the mode is configured but the
       module is inactive, fall back to `default`, with one GM warning naming the module.
     - Document it everywhere it appears:
       - The setting's hint in `en.json` and `de.json` ("requires the Talking Actors
         module").
       - A short README section "Integration with Talking Actors" with the module link
         and the version it was tested against (1.1.0, verified for Foundry 14).
       - A code comment at the `/talk` constant pointing to
         https://github.com/acd-jake/acd-talking-actors.
       - The release notes.
     - Test it with a fake `chatMessage` hook that behaves like Talking Actors: it returns
       `false` and creates a new message without flags. Assert that the reply still ends
       up flagged.
3. Optional user feedback while waiting: a "… is thinking" notification on the GM's client,
   or a typing indicator.
4. Conversation building: strip HTML from earlier messages before sending them
   (`content` is HTML); keep the existing role mapping.
5. Remove `overwriteChatMessage`, `classContainsUnKennyChatMessage`, `processUnKennyResponse`,
   `smuggleConversationWithFlagIntoSource` and `unkennyResponseFlag`.
6. Compatibility check: replies stored by 2.x already carry the `conversationWith` flag and
   clean content (the 2.x `_initialize` rewrote the source before saving), so old
   conversations keep working without a data migration. Verify this once in a 2.x world.
7. Tests:
   - A player creates "@bob hi": the GM client replies exactly once, and a player client
     never calls the LLM.
   - The reply is never answered again (no loop).
   - With no GM online, the sender gets a warning.
   - Each reply mode produces the correct `whisper` value.
   - An unknown alias or an ambiguous alias gives the existing errors.

## Phase 5: UI on ApplicationV2 (done)

Outcome: 180 offline tests; coverage 99.7 % of lines, 97.3 % of branches, 100 % of functions. No AppV1 class,
jQuery or DOM injection is left in `src/`, and `jquery` is gone from the dev dependencies and the Dependabot
ignore list. Deviations and discoveries:

- **Plain `form-group` markup instead of `{{formGroup}}`.** That helper takes a `DataField`, and flags have none;
  building throwaway fields only to render them is more code than the markup. The selects use
  `{{selectOptions … blank=""}}` (the empty entry still means "use the world setting").
- **Validation throws.** A v14 form handler that throws keeps the window open and shows the message as an error
  (`application.mjs#_onSubmitForm`), so an invalid or taken alias (case-insensitive, like the chat lookup) is
  reported before anything is written. **An empty alias is allowed** and switches UnKenny off for the actor;
  2.x saved it and then reported "Actor not found". `unkenny.sheet.settingAliasFailed` is replaced by
  `invalidAlias` and `aliasTaken`.
- **The `minNewTokens` field stays on the sheet** until Phase 6 removes the setting, the flag and the field
  together.
- **Hook names checked in the v14 source:** header controls fire `getHeaderControls{Class}` for every class in
  the chain, so `getHeaderControlsActorSheetV2` covers every system's V2 actor sheet; the context menu fires
  exactly `getChatMessageContextOptions` (`parentClassHooks: false`). Labels are passed as i18n keys: both
  the header controls and the context menu localize them. The V1 header button is now GM-only as well.
- **The settings menu** is `ClearConversationsMenu` (`src/apps/clear-conversations.js`), an ApplicationV2 whose
  `render` only shows `DialogV2.confirm`, because `registerMenu` needs an application class.
- `UnKennySheet.open(actor)` reuses an open sheet of the same actor.
- The marker is built with `textContent`; 2.x interpolated user and actor names into HTML.
- `"styles"` is in `module.json` already (Phase 7 item 2).
- `foundry_scripts`' shared ESLint config now declares the v14 globals `_del`, `_replace` and `_loc`.
- The test helper's ApplicationV2 now merges `DEFAULT_OPTIONS` along the class chain, registers instances,
  runs the real submit workflow (`FormDataExtended`, handler errors as notifications, `closeOnSubmit`), and
  enforces one root element per Handlebars part, as v14 does. It has `{{selectOptions}}` and
  `Document.updateDocuments`; the AppV1 fakes and jQuery are gone.

Plan as written:

1. `UnKennySheet` → `HandlebarsApplicationMixin(DocumentSheetV2)`:
   - `DEFAULT_OPTIONS = {tag: "form", form: {handler, closeOnSubmit: true}, window: {resizable: true}}`.
   - The template is rewritten with `formGroup` / `{{selectOptions}}`, with no manual
     `isSelected` bookkeeping.
   - The save handler issues one `actor.update` (finding I) and validates the alias
     (`\w+`, unique) **before** saving, not after.
2. Actor sheet entry point: `getHeaderControlsActorSheetV2` → push
   `{icon: "fa-solid fa-microchip", label, action: "unkenny", visible: () => game.user.isGM, onClick}`.
   Keep `getActorSheetHeaderButtons` only as long as relevant systems still use V1 sheets
   (it disappears in v16 anyway).
3. `getChatMessageContextOptions` → the "Remove from conversation" entry in the v14 shape
   (finding F).
4. `renderChatMessageHTML` → add a `.unkenny-marker` element; add `src/styles/unkenny.css`
   and list it under `"styles"` in `module.json`.
5. "Clear all conversations": `game.settings.registerMenu(... restricted: true)` opening a
   small ApplicationV2, or a direct `DialogV2.confirm` (finding G). Also clear the flags in
   **one** batched `ChatMessage.updateDocuments([...])` instead of one update per message.
6. Delete `confirmation-dialogue.js` and `unkenny-info.js`; remove `jquery` from the dev
   dependencies.
7. Tests render the real `.hbs` template through the helper (like AssetAuditor's
   `window-v2.test.mjs`), fill in the form, submit, and assert one `update` with the
   expected flags, including cleared fields becoming `_del`.

## Phase 6: settings, secrets and migration (done)

Outcome: 209 offline tests; coverage 99.8 % of lines, 96.7 % of branches, 100 % of functions. Deviations and
discoveries:

- **Spike result (from the v14 source, not yet in a live world): only the client scope keeps a key from
  players.** The server builds the world data with an unfiltered `db.Setting.dump()`
  (`dist/packages/world.mjs`), and `WorldSettings#getSetting(key, user)` only filters on the client, so every
  client receives every user's user-scoped settings as well. The keys are therefore `scope: "client"`
  (`window.localStorage`, never sent to the server). `scripts/check-foundry-api.sh` now checks this, and flags
  it if a later Foundry version starts filtering. Confirm it once in the Phase 7 smoke test: as a player,
  `game.settings.storage.get("world").filter((s) => s.user)` lists other users' settings, and no
  `unkenny.*ApiKey` appears in it.
- **The keys sit behind a GM-only menu.** Client settings with `config: true` are shown to every user, and
  `game.user` does not exist yet at `i18nInit`, so the five key settings are `config: false` and edited in the
  restricted "API keys" menu (`src/apps/api-keys.js`, password fields). `src/scripts/api-keys.js` maps the
  providers to their settings; `getGenerationParameters` adds the chosen provider's key, never one from the
  world or an actor flag. The provider builders still read `parameters.apiKey`.
- **No `requiresReload` on `customModel`.** Since Phase 3, the model choices no longer contain the custom
  model's name (just "Custom model"), so finding J is gone without a reload.
- **Migration** (`src/scripts/migration.js`) runs on `ready` on the active GM's client, and only for a user with
  `SETTINGS_MODIFY`. It reads the unregistered 2.x settings from the stored `Setting` documents (their values
  stay raw) and deletes them. Every step leaves 3.x data alone, so a second run is a no-op even without the
  schema version. Details beyond the plan:
  - Values that are already 3.x choices are kept; an unknown ID is deleted (world) or `_del` (actor), and
    the summary names it.
  - The key goes to the provider of the old world model; any uncurated ID counts as the custom endpoint, as
    in 2.x's `getModelType`. Without a world model, the provider all actor models share is used. If the
    provider is still unknown, the key is removed and the summary asks for it again. A key already in this
    browser is kept.
  - The prefix becomes the reply mode only where none is stored yet. An actor `apiKey` flag (2.x read
    one) is removed as well.
  - All actors change in one `Actor.updateDocuments` batch. Only world actors are migrated: the deltas of
    unlinked tokens keep 2.x flags, and a stale model there gives the "unknown model" error until fixed on
    the sheet.
  - The schema version is raised only after success; a failure is a notification, and the migration runs
    again on the next load.
  - The summary is a chat message whispered to the GMs, with the speaker alias "UnKenny"; it never contains
    the key.
- The test helper's settings now follow v14 storage: client values in a fake `localStorage`, world and user
  values as `Setting` documents (including unregistered keys, through `storeSetting`), no `choices` check in
  `set` (v14 validates only DataField types), and `User#can`.

Plan as written:

1. Settings:
   - Remove `apiKey` and add `openaiApiKey`, `anthropicApiKey`, `geminiApiKey` and
     `mistralApiKey`; with four providers, one key does not fit. (Custom endpoints keep using a separate
     `customApiKey`, or none.)
   - Keep `baseUrl` and `customModel` (with `requiresReload`, finding J).
   - Remove `minNewTokens` (finding K).
   - ~~Replace `prefix` with `replyMode`~~ (done in Phase 4).
   - `temperature` and `repetitionPenalty` are already gone (Phase 3), and there is no
     reasoning-effort setting.
2. API key location. Spike first: which setting scopes does a **player** client actually
   receive in v14? Open the console as a player in a test world. Then pick one:
   - **Preferred:** `scope: "client"` keys, kept in the GM's browser `localStorage` and
     never sent to the server or to other clients. The downside: the key must be entered
     once per GM device.
   - Otherwise `scope: "user"`, if the spike shows that user settings are not sent to other
     users.
   - The world scope remains acceptable only for custom endpoints that need no key.
3. One-time migration on `ready`, GM only, versioned through a hidden `schemaVersion` world
   setting:
   - Map the stored 2.x model IDs to a provider and tier on the same provider (so the copied
     key below still fits): `gpt-4.1-nano` → `openai:low`, `gpt-4.1-mini` and `gpt-4o` →
     `openai:medium`, `gemini-2.5-flash-lite` → `google:low`, an ID that equals `customModel`
     → `custom`, anything else → "unset". In the world setting and in every actor's flags.
     This is the last model migration: later model changes only edit the tier table.
   - Map `prefix` to `replyMode` (`whisper` → whisper to requester; `talk` → `talk`;
     `none` → default).
   - Remove the `minNewTokens`, `temperature` and `repetitionPenalty` flags, and the stored
     world values of the three removed settings.
   - Copy the old world `apiKey` into the provider key that matches the old model, then
     clear it.
   - Post one GM-only summary message listing what changed.
4. Tests: migration on a fixture world with 2.x data; idempotency (a second run changes
   nothing).

## Phase 7: release 3.0.0 (one session)

1. Lint, now that the code has settled: run `foundry_scripts/lint.sh --fix` as a separate
   commit, fix what remains by hand, and add `foundry_scripts/lint.sh` to the CI job in
   `.github/workflows/test.yml`.
2. `module.json`:
   - `"version": "3.0.0"`.
   - `"compatibility": {"minimum": "14", "verified": "14", "maximum": "14"}`. This is
     decided: Foundry refuses to enable 3.0.0 on v13 or v15. Raising `maximum` is an
     explicit step when Foundry v15 support is added.
   - Update the manifest, download and readme URLs to `v3.0.0`.
   - Add `"styles"`.
3. `package.json` `"version": "3.0.0"`. `check_version_consistency.sh` enforces that
   module.json, package.json and the release notes agree.
4. `release_notes/3.0.0.md`. **BREAKING** items:
   - Foundry v14 only.
   - Models are chosen by provider and tier; the stored 2.x model IDs are migrated
     automatically.
   - API keys are now per provider and per GM device (stored in the browser, entered in the GM-only
     "API keys" menu); the world key is moved by the migration.
   - A GM must be online for NPCs to answer.
   - `minNewTokens`, temperature and repetition penalty are removed; the prefix becomes the
     reply mode. Models always use their lowest reasoning effort.
   - `talk` is documented as requiring the Talking Actors module.
   - Replies are generated on the GM's client; the GM sees their errors. Reply modes replace the prefix (`default`
     answers to the audience of the request).

   New items: Anthropic Claude and Mistral support; no external CDN anymore.

5. Run `check_localizations_consistency.sh` (new keys in `en.json` and `de.json`), update
   the README screenshots (the sheet changes visually), and update the model list section
   of the README.
6. Manual smoke test in Foundry v14:
   - Player and GM, each reply mode.
   - `talk` once with Talking Actors active and once with it inactive (fallback plus
     warning).
   - The context menu, clearing conversations, and the sheet.
   - A 2.x world upgraded to 3.0.0.
   - One real call each to Anthropic, OpenAI, Gemini and Mistral.
7. `foundry_scripts/release.sh`, then `--release`.

---

## Routine after the revival (what "easy to update" looks like)

```bash
./foundry_scripts/update.sh # Node + Foundry pins from the local install, npm update with cooldown, lists majors
npm test                    # offline, deterministic, about 1 s
npm run test:live           # optional: models still exist and answer
```

- Dependabot opens grouped PRs (with a cooldown) for npm and GitHub Actions; CI is a
  single fast job.
- When Foundry moves to a new generation: point `FOUNDRY_LOCAL_INSTALLATION_PATH` at the
  new install and run `update.sh` (it moves `.nvmrc` and the Handlebars/jQuery pins), adjust
  `engines`/`devEngines` to the new Node range, and run
  `scripts/check-foundry-api.sh <new install>`.
- Model churn: the weekly `models-exist` run fails as soon as a curated model ID
  disappears. Fix it by pointing the tier at the successor in `models.js` (and running
  `scripts/probe-models.sh` for its lowest effort); worlds keep their choice, so no migration.
