#!/bin/bash
# Finds out which request parameters OpenAI-compatible models (OpenAI or Google Gemini) accept: the valid
# reasoning_effort values (the lowest one goes into the table) and max_tokens vs. max_completion_tokens. Use it
# to fill in a model's entry in src/scripts/models.js. Needs API keys in .env (see scripts/list-models.sh).
#
# It sends about eight tiny generations per model, so it costs a fraction of a cent per model.
#
# Usage: scripts/probe-models.sh <openai|google> <model> ...

set -e

# Change to git root directory
cd "$(git rev-parse --show-toplevel)"

node scripts/probe-models.mjs "$@"
