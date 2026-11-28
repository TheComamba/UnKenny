// Opt-in: one tiny generation per curated model. This costs (a little) money, so it only runs when
// LIVE_GENERATION=true is set, e.g. `LIVE_GENERATION=true npm run test:live`.
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { keys, skipWithoutKey } from "./env.mjs";
import { assertNoNotifications, reset } from "../helpers/foundry.mjs";
import { getModelsByType } from "../../src/scripts/models.js";
import { getResponseFromOpenAI } from "../../src/scripts/openai-api.js";

const enabled = process.env.LIVE_GENERATION === "true";

beforeEach(reset);

describe(
  "curated models answer",
  { skip: !enabled && "set LIVE_GENERATION=true to run" },
  () => {
    for (const provider of ["openai", "google"]) {
      for (const model of getModelsByType(provider)) {
        it(
          model,
          { skip: skipWithoutKey(provider), timeout: 60_000 },
          async () => {
            const response = await getResponseFromOpenAI(
              {
                model,
                apiKey: keys[provider],
                maxNewTokens: 64,
                temperature: 0,
                repetitionPenalty: 0,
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
