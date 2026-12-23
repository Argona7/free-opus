#!/bin/sh
set -eu
cd "$(dirname "$0")"
node -e 'if (parseInt(process.versions.node) < 20) throw Error("Requires Node 20+")'
node --test test.cjs >&2
node audit.cjs < example.md
