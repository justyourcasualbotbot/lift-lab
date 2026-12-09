#!/usr/bin/env bash
set -euo pipefail

# shellcheck source=scripts/_in_workspace.sh
source "$(dirname "${BASH_SOURCE[0]}")/_in_workspace.sh" "$@"

usage() {
  cat <<'EOF'
Usage: scripts/build_ui.sh [extra vite build args...]

Runs TypeScript typecheck (tsc --noEmit), builds the production UI bundle into
ui/dist/ via Vite, and enforces the <= 500 KiB (512000 bytes) gzipped initial
bundle budget.
EOF
}

if [ "${1:-}" = "-h" ] || [ "${1:-}" = "--help" ]; then
  usage
  exit 0
fi

export pnpm_config_store_dir="${pnpm_config_store_dir:-/tmp/.pnpm-store}"

UI_DIR="${PROJECT_ROOT}/ui"
DIST_DIR="${UI_DIR}/dist"
MAX_GZIP_BYTES="${UI_BUNDLE_MAX_GZIP_BYTES:-512000}"

if [ ! -d "${UI_DIR}/node_modules" ]; then
  pnpm --dir "${UI_DIR}" install --frozen-lockfile
fi

pnpm --dir "${UI_DIR}" exec tsc --noEmit
pnpm --dir "${UI_DIR}" exec vite build "$@"

if [ ! -d "${DIST_DIR}" ]; then
  echo "error: expected Vite output directory not found: ${DIST_DIR}" >&2
  exit 1
fi

total_gzip_bytes=0
asset_count=0

while IFS= read -r -d '' asset_path; do
  gzip_bytes="$(gzip -c -9 "${asset_path}" | wc -c)"
  rel_path="${asset_path#"${PROJECT_ROOT}/"}"
  printf '  [gzip] %7d bytes  %s\n' "${gzip_bytes}" "${rel_path}"
  total_gzip_bytes=$((total_gzip_bytes + gzip_bytes))
  asset_count=$((asset_count + 1))
done < <(find "${DIST_DIR}" -type f \( -name '*.js' -o -name '*.css' -o -name '*.html' \) ! -name '*.map' -print0 | sort -z)

if [ "${asset_count}" -eq 0 ]; then
  echo "error: no built JS/CSS/HTML assets found in ${DIST_DIR}" >&2
  exit 1
fi

total_kib="$(awk -v b="${total_gzip_bytes}" 'BEGIN { printf "%.2f", b / 1024 }')"
max_kib="$(awk -v b="${MAX_GZIP_BYTES}" 'BEGIN { printf "%.2f", b / 1024 }')"
echo "UI gzipped bundle total: ${total_gzip_bytes} bytes (${total_kib} KiB) / budget ${MAX_GZIP_BYTES} bytes (${max_kib} KiB)"

if [ "${total_gzip_bytes}" -gt "${MAX_GZIP_BYTES}" ]; then
  echo "error: gzipped UI bundle (${total_gzip_bytes} bytes) exceeds budget (${MAX_GZIP_BYTES} bytes)" >&2
  exit 1
fi
