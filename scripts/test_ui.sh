#!/usr/bin/env bash
set -euo pipefail

# shellcheck source=scripts/_in_workspace.sh
source "$(dirname "${BASH_SOURCE[0]}")/_in_workspace.sh" "$@"

usage() {
  cat <<'EOF'
Usage: scripts/test_ui.sh [unit|e2e] [extra runner args...]

Modes:
  unit  Run Vitest unit/component tests (default)
  e2e   Run Playwright browser E2E tests
EOF
}

MODE="${1:-unit}"
if [ "${MODE}" = "-h" ] || [ "${MODE}" = "--help" ]; then
  usage
  exit 0
fi

if [ "$#" -gt 0 ]; then
  shift
fi

export pnpm_config_store_dir="${pnpm_config_store_dir:-/tmp/.pnpm-store}"

UI_DIR="${PROJECT_ROOT}/ui"

if [ ! -d "${UI_DIR}/node_modules" ]; then
  pnpm --dir "${UI_DIR}" install --frozen-lockfile
fi

case "${MODE}" in
  unit)
    pnpm --dir "${UI_DIR}" exec vitest run "$@"
    ;;
  e2e)
    pnpm --dir "${UI_DIR}" exec playwright test "$@"
    ;;
  *)
    echo "error: unknown UI test mode '${MODE}'" >&2
    usage >&2
    exit 2
    ;;
esac
