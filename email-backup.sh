#!/usr/bin/env bash
# Runs the email backup tool: installs dependencies on first run, then
# passes any arguments through, e.g.
#   ./email-backup.sh              menu
#   ./email-backup.sh backup --all
#   ./email-backup.sh restore
set -euo pipefail

cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
    echo "Node.js 24 or newer is needed: https://nodejs.org" >&2
    exit 1
fi

major="$(node -p 'process.versions.node.split(".")[0]')"

if [ "$major" -lt 24 ]; then
    echo "Node.js 24 or newer is needed (found $(node --version))." >&2
    exit 1
fi

if [ ! -d node_modules ] || [ package-lock.json -nt node_modules ]; then
    npm ci --silent
fi

exec node src/cli.ts "$@"
