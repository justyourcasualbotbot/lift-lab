#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: scripts/dev_server.sh [extra lift-lab-server args...]

Claims lift-lab-api on 127.0.0.1:20600 (or LIFT_LAB_PORT) via scripts/portmap.sh
on the host, forwards 127.0.0.1:${DEV_PORT} into ws-workspaces/cpp23-web via
WS_DOCKER_ARGS, ensures the debug server binary and ui/dist/ exist, starts
lift-lab-server, and releases the portmap claim on exit.
EOF
}

if [ "${1:-}" = "-h" ] || [ "${1:-}" = "--help" ]; then
  usage
  exit 0
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
DEV_PORT="${LIFT_LAB_PORT:-20600}"
DEV_BIND="127.0.0.1"

if [ "${WS_WORKSPACE:-}" != "cpp23-web" ]; then
  PORTMAP_CLAIMED=0
  CONTAINER_NAME="lift-lab-dev-server-$$"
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
      "${PROJECT_ROOT}/scripts/portmap.sh" release --app lift-lab-api --port "${DEV_PORT}" >/dev/null 2>&1 || true
      PORTMAP_CLAIMED=0
    fi
  }
  trap cleanup EXIT
  trap 'stop_child; exit 130' INT
  trap 'stop_child; exit 143' TERM

  set +e
  "${PROJECT_ROOT}/scripts/portmap.sh" claim \
    --app lift-lab-api \
    --port "${DEV_PORT}" \
    --purpose "lift-lab C++23 server (local dev/E2E)" \
    --bind "${DEV_BIND}" \
    --pid "$$" \
    --no-prompt
  pm_rc=$?
  set -e

  if [ "${pm_rc}" -eq 0 ]; then
    PORTMAP_CLAIMED=1
  elif [ "${pm_rc}" -ne 3 ]; then
    echo "error: portmap claim failed for lift-lab-api on ${DEV_BIND}:${DEV_PORT} (exit ${pm_rc})" >&2
    exit "${pm_rc}"
  fi

  WS_DOCKER_ARGS="${WS_DOCKER_ARGS:+${WS_DOCKER_ARGS} }--name ${CONTAINER_NAME} -p ${DEV_BIND}:${DEV_PORT}:${DEV_PORT} -e LIFT_LAB_HOST=0.0.0.0 -e LIFT_LAB_PORT=${DEV_PORT}"
  if [ -n "${LIFT_LAB_UI_DIST:-}" ]; then
    WS_DOCKER_ARGS="${WS_DOCKER_ARGS} -e LIFT_LAB_UI_DIST=${LIFT_LAB_UI_DIST}"
  fi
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

if [ ! -x "${PROJECT_ROOT}/build/debug/lift-lab-server" ]; then
  "${PROJECT_ROOT}/scripts/build.sh" debug
fi

if [ ! -f "${PROJECT_ROOT}/ui/dist/index.html" ]; then
  "${PROJECT_ROOT}/scripts/build_ui.sh"
fi

exec ./build/debug/lift-lab-server --config config/app.json "$@"
