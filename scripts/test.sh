#!/usr/bin/env bash
set -euo pipefail

# shellcheck source=scripts/_in_workspace.sh
source "$(dirname "${BASH_SOURCE[0]}")/_in_workspace.sh" "$@"

usage() {
  cat <<'EOF'
Usage: scripts/test.sh [preset|integration] [extra ctest args...]

Presets: debug (default), release, asan, tsan, clang-debug, integration
  integration   Shortcut running CTest integration tests (-L integration) on debug preset
EOF
}

PRESET="${1:-debug}"
if [ "${PRESET}" = "-h" ] || [ "${PRESET}" = "--help" ]; then
  usage
  exit 0
fi

if [ "$#" -gt 0 ]; then
  shift
fi

case "${PRESET}" in
  debug|release|asan|tsan|clang-debug)
    ;;
  integration)
    if [ ! -f "build/debug/CTestTestfile.cmake" ]; then
      echo "error: build/debug is not configured; run './scripts/build.sh debug' first." >&2
      exit 1
    fi
    ctest --preset debug -L integration --output-on-failure "$@"
    exit 0
    ;;
  wasm)
    echo "info: preset 'wasm' skips host Catch2 tests (use scripts/test_wasm_parity.sh for WASM checks)."
    exit 0
    ;;
  *)
    echo "error: unknown CTest preset '${PRESET}'" >&2
    usage >&2
    exit 2
    ;;
esac

if [ ! -f "build/${PRESET}/CTestTestfile.cmake" ]; then
  echo "error: build/${PRESET} is not configured; run './scripts/build.sh ${PRESET}' first." >&2
  exit 1
fi

ctest --preset "${PRESET}" --output-on-failure "$@"
