#!/bin/bash
# Lists the model IDs that OpenAI, Google Gemini, Mistral and Anthropic currently offer, to choose or update
# the curated models in src/scripts/models.js. Listing models costs nothing. Needs API keys in .env
# (OPENAI_API_KEY, ANTHROPIC_API_KEY, GEMINI_API_KEY or GOOGLE_API_KEY, MISTRAL_API_KEY); providers without a
# key are skipped.
#
# Usage: scripts/list-models.sh [--details] [word ...]
#   word       Only list IDs that contain one of these words, e.g. "gpt-6 gemini claude mistral".
#   --details  Also print Anthropic's capability object for each model (effort levels, thinking types).

set -e

# Change to git root directory
cd "$(git rev-parse --show-toplevel)"

node scripts/list-models.mjs "$@"
