# UnKenny - NPCs with artificial intelligence

## About

UnKenny is a module for [Foundry Virtual Tabletop](https://foundryvtt.com/) that lets players talk to non-player characters driven by a large language model. Mention a character in chat, and a short while later they answer in character. The idea arose during our Starfinder game, because we wanted to simulate the interaction with a robotic NPC. Back in those days when AI was not quite as omnipresent as it is today.

You need:

- Foundry VTT version 14.
- An API key for at least one supported provider (OpenAI, Anthropic, Google Gemini or Mistral), or any endpoint that implements the OpenAI API. Requests are billed by the provider.
- A GM logged in while players talk to UnKenny actors, because replies are generated in the GM's browser.

## Security

**Be mindful which modules you enable.**

UnKenny keeps each API key only in the browser of the GM who entered it (a Foundry client setting, stored in that browser's local storage). The key never reaches the Foundry server or the players' clients. Still, if you store an API key in UnKenny, you are entrusting it to us (that is, the module), and by extension, to FoundryVTT. The modularity of Foundry is one of its big selling points, but it is also an invitation to arbitrary code execution. Any module you install could, in principle, inject some code that steals your API key. Foundry takes some countermeasures like scoping of modules, but ultimately it is very hard to defend against attacks from within your application.

For that reason, monitor your API key usage every now and then. If you ever find a module that has stolen your key, please

- Revoke the key in your provider's console (for example [OpenAI](https://help.openai.com/en/articles/4936817-i-see-suspicious-activity-on-my-account-what-do-i-do)) and create a new one.
- [Report it to FoundryVTT.](https://foundryvtt.com/contact-us/)
- [Contact us.](mailto:thecomamba@jojoheinze.de)

## Usage

### Global Configuration

After enabling the module for a world, configure it in the module settings. Selecting a [large language model](https://en.wikipedia.org/wiki/Large_language_model) is required: a provider (OpenAI, Anthropic, Google Gemini or Mistral) and a tier. **Low** is the fastest and cheapest, **high** the most capable and the most expensive. When a provider releases a newer model, an UnKenny update moves the tier to it, so your choice stays valid.

UnKenny can also use any other endpoint that implements the OpenAI chat completions API, such as a model running locally. Choose **Custom model** as the model, enter the model's name under **Custom Model**, and its address under **Base URL for OpenAI API**.

> The request to the model is sent from the **browser of a GM** who is logged in, not from the Foundry server. This URL can therefore be `localhost` only if the model runs on that GM's computer. Otherwise the endpoint has to be reachable from the GM's browser, with an appropriate API key (the "custom endpoint" key in the **API keys** dialog described below, if it needs one).

The other parameters are set to reasonable defaults. If replies end mid-sentence, increase the **Maximum Number of New Tokens**.

![UnKenny Game Settings](img/game_settings.png)

Each provider needs its own API key, which a GM enters with the **API keys** button in UnKenny's module settings. The keys are stored only in that GM's browser, so enter them on every device a GM plays from.

The **API keys** dialog has one field per provider. Leave a field empty for any provider you do not use. Some providers only answer requests once your account has a positive balance.

![API Keys Dialog](img/api_keys.png)

### Upgrading from UnKenny 2.x

When a GM first loads a world saved by UnKenny 2.x, UnKenny updates it once: the old model IDs become a provider and tier, the prefix becomes the reply mode, removed settings and flags are deleted, and the old world API key (which every player could read) moves into that GM's browser. A chat message whispered to the GMs lists what changed. Other GMs have to enter the key again on their own devices.

### Actor Configuration

As a GM, or as a player who owns the actor, open the sheet of the actor that you want to make UnKenny, open the menu in its header (the "⋮" button) and choose "Edit UnKenniness Parameters". On systems whose actor sheets still use the older application framework, the entry is a button in the header itself.

![Actor Sheet](img/actor_sheet.png)

Provide the following two inputs:

- **Alias**: An UnKenny alias to refer to the actor in chat messages. Only alphanumeric characters and underscores are allowed here, and no two actors can share an alias (regardless of case). Clearing the alias switches UnKenny off for the actor.
- **Preamble**: A short description of what the character needs to know about themselves, and how they talk.

You may also override some global settings for this actor only, for example the model or the reply mode.

![UnKenny Sheet](img/unkenny_sheet.png)

### Addressing Actors

As long as the alias is not empty, the actor is considered _UnKenny_ and can be addressed. To speak to the actor, mention them anywhere in your message using `@<alias>`, where `<alias>` is their UnKenny alias.

Your chat message is posted, and a short while later the reply generated by the large language model is posted below it.

A GM has to be logged in: the GM's client generates every reply, whoever asked. Without a GM online, the sender gets a warning and the actor stays silent.

The **reply mode** (a world setting that each actor can override) decides who sees the reply:

- **Same audience as the request** (the default): a public message is answered publicly, a whisper is answered to the same people.
- **Everyone**, **Whisper to the requesting user**, or **GMs only**.
- **Speak with Talking Actors**: see below.

![Dialogue](img/chat_dialogue.png)

All messages previously posted to or by the actor are sent along with each request, so the actor remembers the conversation. Each of them can be removed from the conversation via its context menu (**Remove from UnKenny conversation**). Alternatively a GM can remove all messages from all conversations with **Clear conversations** in the module settings. Neither deletes any message.

Long conversations make every request more expensive, and very long ones can exceed what the model accepts. Remove messages the actor no longer needs to remember.

### Integration with Talking Actors

The module [Talking Actors](https://github.com/acd-jake/acd-talking-actors) (`acd-talking-actors`) reads replies aloud through a text-to-speech service. With it active, the reply mode **Speak with Talking Actors** appears: UnKenny hands each reply to Talking Actors as a `/talk` chat command spoken by the actor, and Talking Actors speaks it and posts it to the chat. UnKenny still recognises that message as part of the conversation.

The mode is only offered while Talking Actors is active. If it is configured and Talking Actors is later disabled, replies fall back to the default mode, and the GM gets one warning per session. The integration was written against Talking Actors 1.4.0 for Foundry 14.

### Currently Supported Languages

- English
- German

## Contributing

Bug reports, feature requests and pull requests are all welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for the workflow and the testing approach.

If you want to add a new language, add a file called `src/lang/<new-lang>.json`, where `<new-lang>` is the corresponding [two-letter ISO 639-1 language code](https://en.wikipedia.org/wiki/List_of_ISO_639-1_codes). In `src/module.json`, add a new entry in the `"languages"` array. Running `foundry_scripts/check_localizations_consistency.sh` will list all keys that are not translated into your language. It will also discover some typos.

If you develop a feature or fix a bug, please make sure that the behaviour is covered by tests. It may be necessary to expand the imitation of the Foundry client in `test/helpers/foundry.mjs`. Without thorough test coverage this module quickly becomes unmaintainable.

## Development

Development uses the Node.js version that Foundry v14 requires (pinned in `.nvmrc`) and npm 11.10 or later, which enforces the dependency cooldown configured in `.npmrc`.

```bash
nvm install
npm ci
npm test
```

`npm test` is offline and needs no API key: the tests talk to a local fake of the provider APIs (`test/helpers/llm-server.mjs`). `npm run test:live` (or `scripts/test.sh --live`) checks the real providers: it asserts that every curated model ID still exists, which costs nothing, and skips each provider without an API key. The keys are read from the environment or from a `.env` file in the repository root (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `MISTRAL_API_KEY`). With `LIVE_GENERATION=true` it also asks every curated model (every provider and tier) for one short reply, which costs a little money. The same checks run weekly on GitHub (`.github/workflows/live.yml`).

`scripts/check-foundry-api.sh <foundry installation>` checks that the hooks and APIs UnKenny uses still exist in a local Foundry installation. Run it when Foundry updates.

`foundry_scripts/setup.sh` sets up a fresh machine (nvm, Node.js, formatter and linter). `foundry_scripts/update.sh` updates the dependencies and pins the packages Foundry ships (Handlebars, jQuery) to Foundry's versions. Both read the path to a local Foundry installation from `FOUNDRY_LOCAL_INSTALLATION_PATH` in `.env`, e.g. `FOUNDRY_LOCAL_INSTALLATION_PATH=~/foundryvtt_v14`. Format the code with `foundry_scripts/format.sh` before committing; CI checks it.

## Manual Installation

To manually install UnKenny (e.g. for development), copy the `src/` folder of this repository to the `{userData}/Data/modules/` folder of Foundry, and then rename it to `unkenny` (the id declared in `src/module.json`).

On Linux and macOS you can use a symbolic link instead, so that Foundry always loads your working copy:

```bash
ln -s {folder containing git repo}/UnKenny/src {Foundry user data}/Data/modules/unkenny
```

## License

This software is distributed under the [MIT](https://choosealicense.com/licenses/mit/) license. In a nutshell, you are free to use, modify and redistribute it without charge, as long as the license notice is kept.

The models themselves are not covered by this license. Please check the terms of the provider or model you use.

## Acknowledgments

Some of the authors thank [CarinaKt](https://github.com/CarinaKt) for the ongoing fruitful discussions.

Some of the authors support #TeamEmilia.
