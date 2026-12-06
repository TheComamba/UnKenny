# Contributing to UnKenny

Thank you for your interest in contributing! The guidelines below outline how to get started and how to ensure that contributions integrate smoothly.

## Getting Started

Before making changes, it’s helpful to familiarize yourself with:

- The project’s overall purpose and structure.
- Existing issues and discussions.
- The development workflow used in this repository.

## Code Contributions

If you want to add or modify code:

1. Fork the repository.
2. Create a new branch for your work.
3. Write your changes along with tests.
4. Run the full test suite before opening a PR.
5. Submit a pull request with a clear explanation of what you changed and why.

Pull requests should be focused: small and cohesive changes are easier to review and merge.

## The Role of Tests

Tests are a central part of this project’s development approach. Every new feature, fix, or refactor must include appropriate test coverage. Foundry sometimes behaves in wholly unexpected ways, making UnKenny a rather fickle project. Only tests ensure that the code stays reliable as the project evolves and helps future contributors understand intended behavior.

### High-Level Overview of the Testing Approach

- The project uses a structured test suite designed to validate individual components and end-to-end behavior.
- Unit tests verify that small pieces of logic behave as intended.
- Integration tests check how these pieces work together across the larger system.
- Run tests locally with `npm test` (see the "Development" section of the README for the setup). The default tests are offline and need no API key. `npm run test:live` checks the real model providers (see the README).
- Format the code with `foundry_scripts/format.sh` before opening a PR; CI checks it.
- Tests run automatically through the repository’s CI pipeline to catch issues early.

If you’re unfamiliar with the project’s test layout, take a quick look inside the `test/` directory. Tests use `node:test` and `node:assert`; `test/helpers/foundry.mjs` imitates the Foundry client and `test/helpers/llm-server.mjs` the model providers. The structure is designed to be readable and intuitive. When in doubt, mirror the style and patterns found in existing tests.

## Updating the Curated Models

The curated models and the parameters each one accepts live in one table, `src/scripts/models.js`. Settings and actor flags store a provider and a tier (for example `anthropic:low`), never a model ID, so replacing a retired model is an edit of this table: no migration and no breaking change. The weekly live workflow fails as soon as a curated model ID disappears.

Two scripts help keep the table current (both read the API keys from `.env`):

- `scripts/list-models.sh [word ...]` lists the model IDs OpenAI, Google Gemini, Mistral and Anthropic offer today. It is free. `--details` adds Anthropic's capability data (effort levels, thinking modes).
- `scripts/probe-models.sh [<provider> <model> ...]` finds out which reasoning-effort values (UnKenny always sends the lowest) and, for the OpenAI-compatible providers, which token parameter a model accepts. Without arguments it probes every curated model. It sends about eight tiny generations per model, which costs a fraction of a cent.

After editing the table, run `LIVE_GENERATION=true npm run test:live`, which sends one tiny request per curated model through the real request code.

## Routine Maintenance

```bash
./foundry_scripts/update.sh # Node and Foundry pins from the local install, npm update with cooldown, lists majors
npm test                    # offline, deterministic, about 1 s
npm run test:live           # optional: the curated models still exist and answer
```

Dependabot opens grouped PRs (with a cooldown) for npm and GitHub Actions. It ignores `handlebars`, because `update.sh` pins it to the version Foundry ships.

When Foundry moves to a new generation:

1. Point `FOUNDRY_LOCAL_INSTALLATION_PATH` in `.env` at the new installation and run `foundry_scripts/update.sh`. It moves `.nvmrc` and the Handlebars pin.
2. Adjust `engines` and `devEngines` in `package.json` to the new Node range.
3. Run `scripts/check-foundry-api.sh <new installation>`. It also checks that the server still sends every setting to every client, the reason the API keys are client settings (see `src/scripts/api-keys.js`).
4. Raise `compatibility.maximum` (and `verified`) in `src/module.json`. It is pinned to the tested generation on purpose.

## Design Decisions

These were taken for 3.0.0 and are worth knowing before changing the architecture:

- **The active GM's client generates every reply** (`createChatMessage` hook, `game.users.activeGM`). This keeps the API keys away from players and makes each reply happen exactly once. A GM must be online.
- **No class replacement, no string protocol.** UnKenny uses document hooks (`preCreateChatMessage`, `createChatMessage`) and creates replies with `ChatMessage.create` and flags, instead of replacing `CONFIG.ChatMessage.documentClass`, which other modules fight over.
- **No LLM SDK.** Providers are called with plain `fetch`. Gemini and Mistral share the OpenAI chat-completions adapter; Anthropic has its own (`src/scripts/providers/`).
- **No sampling parameters.** Current reasoning models reject `temperature` and `frequency_penalty`, or accept them only at certain efforts. UnKenny sends neither and always the model's lowest reasoning effort, because thinking tokens would otherwise use up a reply's token budget.
- **ApplicationV2 only.** The V1 header-button hook (`getActorSheetHeaderButtons`) is kept only for systems that still use V1 actor sheets; Foundry removes it in v16.
- **The `talk` reply mode belongs to the Talking Actors module**, not to Foundry core. Without that module, `/talk` makes Foundry throw "not a valid chat command", so UnKenny falls back to the default mode.
- **Flag updates are batched** into one `update` per document, with `_del` (not the deprecated `-=` key syntax) for removed values.

## Community & Collaboration

Constructive communication keeps the project healthy. Please engage respectfully in issues, reviews, and discussions.

## License

By contributing, you agree that your contributions will be licensed under the project’s existing license terms.
