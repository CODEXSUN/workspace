#!/usr/bin/env bash
# codexsun developer setup — Linux / WSL.
# First time on a new machine:
#   git clone https://github.com/CODEXSUN/workspace ~/workspace
#   bash ~/workspace/tools/setup/linux/setup.sh --profile tconnect
# Profiles: core | texlabs | tconnect | lead   (see ~/workspace/repos.json)
# Options: --path <dir> (default ~/workspace) · --install-tools (Node 26 via nvm, Git via apt) · --no-build · --no-worktree
set -euo pipefail

PROFILE=""
WORKSPACE="$HOME/workspace"
INSTALL_TOOLS=0
CORE_FLAGS=()
while [ $# -gt 0 ]; do
  case "$1" in
    --profile) PROFILE="${2:-}"; shift 2 ;;
    --path) WORKSPACE="${2:-}"; shift 2 ;;
    --install-tools) INSTALL_TOOLS=1; shift ;;
    --no-build|--no-worktree) CORE_FLAGS+=("$1"); shift ;;
    *) echo "unknown option: $1"; exit 1 ;;
  esac
done
case "$PROFILE" in core|texlabs|tconnect|lead) ;; *) echo "choose a profile: --profile core|texlabs|tconnect|lead"; exit 1 ;; esac

echo "== codexsun setup (Linux) — profile $PROFILE, folder $WORKSPACE"

# 1. Node 26 and Git (the only things needed before the shared steps).
need_node=0
if ! command -v node >/dev/null 2>&1; then need_node=1
elif [ "$(node --version | sed 's/^v//; s/\..*//')" -lt 26 ]; then need_node=1; fi
need_git=0
command -v git >/dev/null 2>&1 || need_git=1

if [ $need_node -eq 1 ] || [ $need_git -eq 1 ]; then
  if [ $INSTALL_TOOLS -eq 1 ]; then
    if [ $need_git -eq 1 ]; then sudo apt-get update && sudo apt-get install -y git; fi
    if [ $need_node -eq 1 ]; then
      export NVM_DIR="$HOME/.nvm"
      [ -s "$NVM_DIR/nvm.sh" ] || curl -fsSL https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh | bash
      # shellcheck disable=SC1091
      . "$NVM_DIR/nvm.sh"
      nvm install 26 && nvm alias default 26
    fi
  else
    [ $need_git -eq 1 ] && echo "Missing: git  → sudo apt-get install -y git"
    [ $need_node -eq 1 ] && echo "Missing: Node 26  → install nvm, then: nvm install 26"
    echo "Or run again with --install-tools."
    exit 1
  fi
fi

# 2. The workspace repo itself.
if [ ! -d "$WORKSPACE/.git" ]; then
  echo "Cloning the workspace into $WORKSPACE"
  git clone https://github.com/CODEXSUN/workspace.git "$WORKSPACE"
fi

# 3. Shared steps: clone the profile's repos, pnpm install, .env (asks the DB login once), build, worktree.
cd "$WORKSPACE"
node tools/setup/core.mjs setup --profile "$PROFILE" "${CORE_FLAGS[@]}"
