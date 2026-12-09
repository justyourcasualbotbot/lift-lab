#!/usr/bin/env bash
set -euo pipefail

# shellcheck source=scripts/_in_workspace.sh
source "$(dirname "${BASH_SOURCE[0]}")/_in_workspace.sh" "$@"

usage() {
  cat <<'EOF'
Usage: scripts/lint_cpp.sh [--fix]

Checks C++ formatting (clang-format) and static analysis (clang-tidy) on project sources.
  --fix   Apply clang-format in-place instead of checking with --dry-run --Werror.
EOF
}

FIX_MODE=0
for arg in "$@"; do
  case "${arg}" in
    -h|--help)
      usage
      exit 0
      ;;
    --fix)
      FIX_MODE=1
      ;;
    *)
      echo "error: unknown argument '${arg}'" >&2
      usage >&2
      exit 2
      ;;
  esac
done

CLANG_FORMAT_STYLE='{BasedOnStyle: Google, IndentWidth: 2, ColumnLimit: 100}'
CLANG_TIDY_CHECKS='-*,bugprone-*,clang-analyzer-*,modernize-*,performance-*,readability-*,-modernize-use-trailing-return-type,-readability-magic-numbers,-readability-identifier-length,-bugprone-easily-swappable-parameters'

SEARCH_DIRS=()
for dir in app src include tests apps libs; do
  if [ -d "${dir}" ]; then
    SEARCH_DIRS+=("${dir}")
  fi
done

if [ "${#SEARCH_DIRS[@]}" -eq 0 ]; then
  echo "info: no C++ source directories found; nothing to lint."
  exit 0
fi

mapfile -t ALL_CPP_FILES < <(
  find "${SEARCH_DIRS[@]}" -type f \
    \( -name '*.cpp' -o -name '*.cc' -o -name '*.cxx' -o -name '*.h' -o -name '*.hpp' -o -name '*.hh' \) \
    ! -path '*/generated/*' \
    | sort
)

if [ "${#ALL_CPP_FILES[@]}" -eq 0 ]; then
  echo "info: no C++ files found; nothing to lint."
  exit 0
fi

echo "==> clang-format (${#ALL_CPP_FILES[@]} files)"
if [ "${FIX_MODE}" -eq 1 ]; then
  clang-format -i --style="${CLANG_FORMAT_STYLE}" "${ALL_CPP_FILES[@]}"
else
  clang-format --dry-run --Werror --style="${CLANG_FORMAT_STYLE}" "${ALL_CPP_FILES[@]}"
fi

mapfile -t TU_FILES < <(
  find "${SEARCH_DIRS[@]}" -type f \
    \( -name '*.cpp' -o -name '*.cc' -o -name '*.cxx' \) \
    ! -path '*/generated/*' \
    | sort
)

if [ "${#TU_FILES[@]}" -eq 0 ]; then
  echo "info: no C++ translation units found; skipping clang-tidy."
  exit 0
fi

TIDY_BUILD_DIR="build/clang-debug"
if [ ! -f "${TIDY_BUILD_DIR}/compile_commands.json" ]; then
  echo "==> configuring 'clang-debug' compile database for clang-tidy"
  cmake --preset clang-debug >/dev/null
fi

echo "==> generating user_types.h for clang-tidy"
cmake --build "${TIDY_BUILD_DIR}" --target lift_lab_generate_user_types >/dev/null

echo "==> clang-tidy (${#TU_FILES[@]} translation units)"
clang-tidy \
  -p "${TIDY_BUILD_DIR}" \
  --checks="${CLANG_TIDY_CHECKS}" \
  --warnings-as-errors='*' \
  --header-filter='^(app|src|include|tests|apps|libs)/' \
  --quiet \
  "${TU_FILES[@]}"

echo "C++ lint passed."
