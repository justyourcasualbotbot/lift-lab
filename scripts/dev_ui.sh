#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: scripts/dev_ui.sh [extra vite args...]

Claims lift-lab-dev-ui on 127.0.0.1:20610 via scripts/portmap.sh on the host,
forwards 127.0.0.1:20610 into ws-workspaces/cpp23-web via WS_DOCKER_ARGS, starts
the Vite dev server, and releases the portmap claim on exit.
EOF
}

if [ "${1:-}" = "-h" ] || [ "${1:-}" = "--help" ]; then
  usage
  exit 0
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
DEV_PORT="${VITE_PORT:-20610}"
DEV_BIND="127.0.0.1"

if [ "${WS_WORKSPACE:-}" != "cpp23-web" ]; then
  PORTMAP_CLAIMED=0
  CONTAINER_NAME="lift-lab-dev-ui-$$"
  CHILD_PID=""

  stop_child() {
    if [ -n "${CHILD_PID}" ] && kill -0 "${CHILD_PID}" 2>/dev/null; then
      docker stop -t 2 "${CONTAINER_NAME}" >/dev/null 2>&1 || true
      kill -TERM "${CHILD_PID}" 2>/dev/null || true
      wait "${CHILD_PID}" 2>/dev/null || true
    fi
  }

  cleanup() {
    stop_child
    if [ "${PORTMAP_CLAIMED}" -eq 1 ]; then
      "${PROJECT_ROOT}/scripts/portmap.sh" release --app lift-lab-dev-ui --port "${DEV_PORT}" >/dev/null 2>&1 || true
      PORTMAP_CLAIMED=0
    fi
  }
  trap cleanup EXIT
  trap 'stop_child; exit 130' INT
  trap 'stop_child; exit 143' TERM

  set +e
  "${PROJECT_ROOT}/scripts/portmap.sh" claim \
    --app lift-lab-dev-ui \
    --port "${DEV_PORT}" \
    --purpose "Vite dev server (lift-lab UI)" \
    --bind "${DEV_BIND}" \
    --pid "$$" \
    --no-prompt
  pm_rc=$?
  set -e

  if [ "${pm_rc}" -eq 0 ]; then
    PORTMAP_CLAIMED=1
  elif [ "${pm_rc}" -ne 3 ]; then
    echo "error: portmap claim failed for lift-lab-dev-ui on ${DEV_BIND}:${DEV_PORT} (exit ${pm_rc})" >&2
    exit "${pm_rc}"
  fi

  WS_DOCKER_ARGS="${WS_DOCKER_ARGS:+${WS_DOCKER_ARGS} }--name ${CONTAINER_NAME} -p ${DEV_BIND}:${DEV_PORT}:${DEV_PORT}"
  export WS_DOCKER_ARGS

  # Run trampoline in a backgrounded subshell and wait so SIGINT/SIGTERM traps fire immediately.
  (
    # shellcheck source=scripts/_in_workspace.sh
    source "${SCRIPT_DIR}/_in_workspace.sh" "$@"
  ) &
  CHILD_PID=$!

  set +e
  wait "${CHILD_PID}"
  child_rc=$?
  set -e
  CHILD_PID=""
  exit "${child_rc}"
fi

# shellcheck source=scripts/_in_workspace.sh
source "${SCRIPT_DIR}/_in_workspace.sh" "$@"

export pnpm_config_store_dir="${pnpm_config_store_dir:-/tmp/.pnpm-store}"

UI_DIR="${PROJECT_ROOT}/ui"
if [ ! -d "${UI_DIR}/node_modules" ]; then
  pnpm --dir "${UI_DIR}" install --frozen-lockfile
fi

exec pnpm --dir "${UI_DIR}" exec vite \
  --host "${VITE_HOST:-0.0.0.0}" \
  --port "${DEV_PORT}" \
  --strictPort \
  "$@"
