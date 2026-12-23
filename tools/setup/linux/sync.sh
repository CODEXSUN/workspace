#!/usr/bin/env bash
# Pull every repo in the workspace (fast-forward only), then pnpm install.
#   bash ~/workspace/tools/setup/linux/sync.sh [--path <dir>]
set -euo pipefail
WORKSPACE="$HOME/workspace"
[ "${1:-}" = "--path" ] && WORKSPACE="${2:-$WORKSPACE}"
cd "$WORKSPACE"
node tools/setup/core.mjs sync
pnpm install
