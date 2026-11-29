// Opt-in: one tiny generation per curated model, through the real request code, so it also checks the
// capability table (token parameter, lowest reasoning effort, dropped sampling parameters). This costs (a
// little) money, so it only runs when LIVE_GENERATION=true is set, e.g. `LIVE_GENERATION=true npm run test:live`.
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { keys, skipWithoutKey } from "./env.mjs";
import { assertNoNotifications, reset } from "../helpers/foundry.mjs";
import { getModelsByType } from "../../src/scripts/models.js";
import {
  getResponseFromLlm,
  resetParameterWarnings,
} from "../../src/scripts/llm.js";

const enabled = process.env.LIVE_GENERATION === "true";

beforeEach(() => {
  reset();
  resetParameterWarnings();
});

describe(
  "curated models answer",
  { skip: !enabled && "set LIVE_GENERATION=true to run" },
  () => {
    for (const provider of ["openai", "google", "anthropic"]) {
      for (const model of getModelsByType(provider)) {
        it(
          model,
          { skip: skipWithoutKey(provider), timeout: 90_000 },
          async () => {
            const response = await getResponseFromLlm(
              {
                model,
                apiKey: keys[provider],
                maxNewTokens: 256,
                // The defaults, so a model that ignores them must not warn.
                temperature: 1.0,
                repetitionPenalty: 0,
                reasoningEffort: "lowest",
              },
              [
                { role: "system", content: "Your name is Bob." },
                { role: "user", content: 'Repeat after me: "I am Bob."' },
              ],
            );
            assertNoNotifications();
            assert.match(response, /Bob/);
          },
        );
      }
    }
  },
);
