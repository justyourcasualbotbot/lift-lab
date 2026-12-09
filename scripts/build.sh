#!/usr/bin/env bash
set -euo pipefail

# shellcheck source=scripts/_in_workspace.sh
source "$(dirname "${BASH_SOURCE[0]}")/_in_workspace.sh" "$@"

usage() {
  cat <<'EOF'
Usage: scripts/build.sh [preset] [extra cmake --build args...]

Presets: debug (default), release, asan, tsan, clang-debug, wasm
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
  debug|release|asan|tsan|clang-debug|wasm)
    ;;
  *)
    echo "error: unknown CMake preset '${PRESET}'" >&2
    usage >&2
    exit 2
    ;;
esac

cmake --preset "${PRESET}"
cmake --build --preset "${PRESET}" "$@"
