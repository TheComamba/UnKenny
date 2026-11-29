#!/bin/bash
# Finds out which request parameters models accept: the valid reasoning effort values (the lowest one goes
# into the table) and, for the OpenAI-compatible providers (OpenAI, Google Gemini, Mistral), max_tokens vs.
# max_completion_tokens. Anthropic is probed through its Messages API. Use it to fill in a model's entry in
# src/scripts/models.js. Needs API keys in .env (see scripts/list-models.sh).
#
# It sends about eight tiny generations per model, so it costs a fraction of a cent per model.
#
# Usage: scripts/probe-models.sh [<openai|google|mistral|anthropic> <model> ...]
#   Without arguments, it probes every curated model of every provider that has a key.

set -e

# Change to git root directory
cd "$(git rev-parse --show-toplevel)"

node scripts/probe-models.mjs "$@"
