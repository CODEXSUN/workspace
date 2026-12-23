#!/usr/bin/env bash
# Check this machine's codexsun workspace: tools, repos, install, .env, database — with the fix for each problem.
#   bash ~/workspace/tools/setup/linux/doctor.sh [--path <dir>]
set -euo pipefail
WORKSPACE="$HOME/workspace"
[ "${1:-}" = "--path" ] && WORKSPACE="${2:-$WORKSPACE}"
cd "$WORKSPACE"
node tools/setup/core.mjs doctor
