#!/bin/bash
# Runs the test suite.
#
# Usage: scripts/test.sh [--live]
#   --live  Also check the real model providers (needs API keys in .env). Set LIVE_GENERATION=true to
#           additionally run one tiny, paid generation per curated model.

set -e

# Change to git root directory
cd "$(git rev-parse --show-toplevel)"

live=false
for arg in "$@"; do
    case $arg in
        --live)
            live=true
            ;;
        *)
            echo "Unknown argument: $arg" >&2
            exit 1
            ;;
    esac
done

npm test

if [ "$live" = true ]; then
    npm run test:live
fi
