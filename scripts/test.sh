#!/bin/bash
# Runs the test suite.
#
# Usage: scripts/test.sh [--live]
#   --live  Also run the tests that call the real model providers (needs API keys in .env).

set -e

# Change to git root directory
cd "$(git rev-parse --show-toplevel)"

for arg in "$@"; do
    case $arg in
        --live)
            export RUN_REMOTE_TESTS=true
            ;;
        *)
            echo "Unknown argument: $arg" >&2
            exit 1
            ;;
    esac
done

npm test

if grep -r -q 'mocks' src/; then
    echo "'mocks' found in src/ files:"
    grep -r 'mocks' src/
    exit 1
fi
