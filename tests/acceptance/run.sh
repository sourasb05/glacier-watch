#!/bin/sh
# Runs the whole acceptance suite (server + analysis + browser UI). Usage: sh tests/acceptance/run.sh
cd "$(dirname "$0")/../.." || exit 1
GW_ACCEPTANCE=1 node --test --test-concurrency=1 tests/acceptance/*.test.mjs
