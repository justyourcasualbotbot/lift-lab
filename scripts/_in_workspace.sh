#!/usr/bin/env bash
# Shared container trampoline for canonical scripts/*.sh wrappers.
# Delegates execution into ws-workspaces/cpp23-web/run.sh when invoked on the host.

_lift_lab_scripts_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "${_lift_lab_scripts_dir}/.." && pwd)"
export PROJECT_ROOT

if [ "${WS_WORKSPACE:-}" != "cpp23-web" ]; then
  _ws_root="${WS_ROOT:-${HOME}/ws}"
  _run_sh="${_ws_root}/ws-workspaces/cpp23-web/run.sh"
  if [ ! -x "${_run_sh}" ]; then
    echo "error: workspace runner not found or not executable: ${_run_sh}" >&2
    echo "hint: set WS_ROOT or build ws-workspaces/cpp23-web first." >&2
    exit 1
  fi

  _caller_path="${BASH_SOURCE[1]:-$0}"
  _caller_dir="$(cd "$(dirname "${_caller_path}")" && pwd)"
  _caller_abs="${_caller_dir}/$(basename "${_caller_path}")"
  _rel_script="${_caller_abs#"${PROJECT_ROOT}/"}"

  cd "${PROJECT_ROOT}"
  printf -v _escaped_cmd '%q ' "./${_rel_script}" "$@"
  exec "${_run_sh}" "${_escaped_cmd% }"
fi

unset _lift_lab_scripts_dir
cd "${PROJECT_ROOT}"
