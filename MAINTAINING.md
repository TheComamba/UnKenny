# Maintaining UnKenny

Upkeep and release tasks. For the contribution workflow and the tests, see [CONTRIBUTING.md](CONTRIBUTING.md).

## Routine Maintenance

```bash
./foundry_scripts/update.sh # Node and Foundry pins from the local install, npm update with cooldown, lists majors
npm test                    # offline, deterministic, about 1 s
npm run test:live           # optional: the curated models still exist and answer
```

Dependabot opens grouped PRs (with a cooldown) for npm and GitHub Actions. It ignores `handlebars`, because `update.sh` pins it to the version Foundry ships.

## Moving to a New Foundry Generation

1. Point `FOUNDRY_LOCAL_INSTALLATION_PATH` in `.env` at the new installation and run `foundry_scripts/update.sh`. It moves `.nvmrc` and the Handlebars pin.
2. Adjust `engines` and `devEngines` in `package.json` to the new Node range.
3. Run `scripts/check-foundry-api.sh <new installation>`. It also checks that the server still sends every setting to every client, the reason the API keys are client settings (see `src/scripts/api-keys.js`).
4. Raise `compatibility.maximum` (and `verified`) in `src/module.json`. It is pinned to the tested generation on purpose.

## Updating the Curated Models

The curated models and the parameters each one accepts live in one table, `src/scripts/models.js`. Settings and actor flags store a provider and a tier (for example `anthropic:low`), never a model ID, so replacing a retired model is an edit of this table: no migration and no breaking change. The weekly live workflow fails as soon as a curated model ID disappears.

Two scripts help keep the table current (both read the API keys from `.env`):

- `scripts/list-models.sh [word ...]` lists the model IDs OpenAI, Google Gemini, Mistral and Anthropic offer today. It is free. `--details` adds Anthropic's capability data (effort levels, thinking modes).
- `scripts/probe-models.sh [<provider> <model> ...]` finds out which reasoning-effort values (UnKenny always sends the lowest) and, for the OpenAI-compatible providers, which token parameter a model accepts. Without arguments it probes every curated model. It sends about eight tiny generations per model, which costs a fraction of a cent.

After editing the table, run `LIVE_GENERATION=true npm run test:live`, which sends one tiny request per curated model through the real request code.
