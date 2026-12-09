#!/usr/bin/env bash
set -euo pipefail

# shellcheck source=scripts/_in_workspace.sh
source "$(dirname "${BASH_SOURCE[0]}")/_in_workspace.sh" "$@"

usage() {
  cat <<'EOF'
Usage: scripts/lint_ui.sh [--fix]

Runs Biome lint/format checks and TypeScript typechecking (tsc --noEmit) on ui/.
Pass --fix to auto-apply safe Biome formatting/lint fixes before typechecking.
EOF
}

FIX_MODE=0
while [ "$#" -gt 0 ]; do
  case "$1" in
    -h|--help)
      usage
      exit 0
      ;;
    --fix)
      FIX_MODE=1
      shift
      ;;
    *)
      echo "error: unknown option '$1'" >&2
      usage >&2
      exit 2
      ;;
  esac
done

export pnpm_config_store_dir="${pnpm_config_store_dir:-/tmp/.pnpm-store}"

UI_DIR="${PROJECT_ROOT}/ui"

if [ ! -d "${UI_DIR}/node_modules" ]; then
  pnpm --dir "${UI_DIR}" install --frozen-lockfile
fi

if [ "${FIX_MODE}" -eq 1 ]; then
  pnpm --dir "${UI_DIR}" exec biome check --write .
else
  pnpm --dir "${UI_DIR}" exec biome check .
fi

pnpm --dir "${UI_DIR}" exec tsc --noEmit
