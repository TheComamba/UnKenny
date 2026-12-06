# Contributing to UnKenny

Thank you for your interest in contributing! Bug reports, feature requests and pull requests are all welcome. Before starting on something larger, check the existing issues and discussions, or open one, so the work fits where the project is heading.

## Code Contributions

1. Fork the repository.
2. Create a new branch for your work.
3. Write your changes along with tests.
4. Run the full test suite and format the code before opening a PR.
5. Submit a pull request with a clear explanation of what you changed and why.

Pull requests should be focused: small and cohesive changes are easier to review and merge.

## Tests

Every new feature, fix, or refactor must include appropriate test coverage. Foundry sometimes behaves in wholly unexpected ways, making UnKenny a rather fickle project. Only tests keep the code reliable as the project evolves, and they show future contributors the intended behavior.

- `npm test` runs the default tests (see the "Development" section of the README for the setup). They are offline and need no API key.
- `npm run test:live` checks the real model providers (see the README).
- `foundry_scripts/format.sh` formats the code. CI checks the formatting and runs the tests.

Tests live in `test/` and use `node:test` and `node:assert`; `test/helpers/foundry.mjs` imitates the Foundry client and `test/helpers/llm-server.mjs` the model providers. When in doubt, mirror the style and patterns of the existing tests.

## Design Decisions

These were taken for 3.0.0 and are worth knowing before changing the architecture:

- **The active GM's client generates every reply** (`createChatMessage` hook, `game.users.activeGM`). This keeps the API keys away from players and makes each reply happen exactly once. A GM must be online.
- **No class replacement, no string protocol.** UnKenny uses document hooks (`preCreateChatMessage`, `createChatMessage`) and creates replies with `ChatMessage.create` and flags, instead of replacing `CONFIG.ChatMessage.documentClass`, which other modules fight over.
- **No LLM SDK.** Providers are called with plain `fetch`. Gemini and Mistral share the OpenAI chat-completions adapter; Anthropic has its own (`src/scripts/providers/`).
- **No sampling parameters.** Current reasoning models reject `temperature` and `frequency_penalty`, or accept them only at certain efforts. UnKenny sends neither and always the model's lowest reasoning effort, because thinking tokens would otherwise use up a reply's token budget.
- **ApplicationV2 only.** The V1 header-button hook (`getActorSheetHeaderButtons`) is kept only for systems that still use V1 actor sheets; Foundry removes it in v16.
- **The `talk` reply mode belongs to the Talking Actors module**, not to Foundry core. Without that module, `/talk` makes Foundry throw "not a valid chat command", so UnKenny falls back to the default mode.
- **Flag updates are batched** into one `update` per document, with `_del` (not the deprecated `-=` key syntax) for removed values.

Upkeep tasks (dependency updates, a new Foundry generation, the curated model list) are described in [MAINTAINING.md](MAINTAINING.md).

## Community and License

Please engage respectfully in issues, reviews, and discussions. By contributing, you agree that your contributions will be licensed under the project’s existing license terms.
