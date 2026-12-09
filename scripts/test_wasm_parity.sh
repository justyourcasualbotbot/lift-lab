#!/usr/bin/env bash
set -euo pipefail

# shellcheck source=scripts/_in_workspace.sh
source "$(dirname "${BASH_SOURCE[0]}")/_in_workspace.sh" "$@"

usage() {
  cat <<'EOF'
Usage: scripts/test_wasm_parity.sh [extra vitest args...]

Verifies the C++23 Emscripten WASM build tree (build/wasm/) and Node/Vitest
parity harness invocation. Runs Phase 3 WASM parity tests once present under
ui/tests/wasm/, or verifies the placeholder harness cleanly.
EOF
}

if [ "${1:-}" = "-h" ] || [ "${1:-}" = "--help" ]; then
  usage
  exit 0
fi

export pnpm_config_store_dir="${pnpm_config_store_dir:-/tmp/.pnpm-store}"

UI_DIR="${PROJECT_ROOT}/ui"
WASM_BUILD_DIR="${PROJECT_ROOT}/build/wasm"

if [ ! -d "${WASM_BUILD_DIR}" ] || [ ! -f "${WASM_BUILD_DIR}/build.ninja" ]; then
  echo "build/wasm/ not configured yet; building C++23 wasm preset..."
  "${PROJECT_ROOT}/scripts/build.sh" wasm
fi

if [ ! -d "${WASM_BUILD_DIR}" ]; then
  echo "error: expected WASM build directory missing: ${WASM_BUILD_DIR}" >&2
  exit 1
fi

if [ ! -d "${UI_DIR}/node_modules" ]; then
  pnpm --dir "${UI_DIR}" install --frozen-lockfile
fi

node_ver="$(node -v)"
vitest_ver="$(pnpm --dir "${UI_DIR}" exec vitest --version)"
echo "WASM parity harness environment: node=${node_ver}, ${vitest_ver}, wasm_dir=build/wasm"

shopt -s nullglob
parity_tests=("${UI_DIR}"/tests/wasm/*.test.ts "${UI_DIR}"/tests/*parity*.test.ts)
shopt -u nullglob

if [ "${#parity_tests[@]}" -gt 0 ]; then
  rel_tests=()
  for test_file in "${parity_tests[@]}"; do
    rel_tests+=("${test_file#"${UI_DIR}/"}")
  done
  pnpm --dir "${UI_DIR}" exec vitest run "${rel_tests[@]}" "$@"
else
  echo "No Phase 3 WASM parity fixtures present yet; running placeholder Node/Vitest verification."
  node --input-type=module -e '
    import { existsSync } from "node:fs";
    if (!existsSync("build/wasm/build.ninja")) {
      throw new Error("build/wasm/build.ninja missing");
    }
    console.log("Node ESM check passed: build/wasm/build.ninja verified.");
  '
  pnpm --dir "${UI_DIR}" exec vitest run tests/smoke.test.ts "$@"
fi
