// Shared setup for the live tests: reads `.env` (if present) and names each provider's API key.
import { existsSync } from "node:fs";

if (existsSync(".env")) process.loadEnvFile(".env");

export const keys = {
  openai: process.env.OPENAI_API_KEY,
  anthropic: process.env.ANTHROPIC_API_KEY,
  // GOOGLE_API_KEY is the name UnKenny 2.x used.
  google: process.env.GEMINI_API_KEY ?? process.env.GOOGLE_API_KEY,
  mistral: process.env.MISTRAL_API_KEY,
};

export function skipWithoutKey(provider) {
  return keys[provider]
    ? false
    : `no API key for ${provider} in the environment or .env`;
}
