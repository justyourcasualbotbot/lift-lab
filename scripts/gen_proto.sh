#!/usr/bin/env bash
set -euo pipefail

# shellcheck source=scripts/_in_workspace.sh
source "$(dirname "${BASH_SOURCE[0]}")/_in_workspace.sh" "$@"

usage() {
  cat <<'EOF'
Usage: scripts/gen_proto.sh

Runs the 100% offline Protobuf schema pipeline:
  1. Validates schemas/proto/ with `buf lint`
  2. Cleanly regenerates generated/cpp/ (protoc C++) and ui/src/generated/proto/ (protoc-gen-es)
  3. Deterministically regenerates docs/api_projection.md from the FileDescriptorSet
  4. Smoke-verifies generated C++ (g++ -std=c++23 + libprotobuf) and TypeScript (tsc --noEmit)
EOF
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    -h|--help)
      usage
      exit 0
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
CPP_OUT_DIR="${PROJECT_ROOT}/generated/cpp"
TS_OUT_DIR="${PROJECT_ROOT}/ui/src/generated/proto"
PROJECTION_DOC="${PROJECT_ROOT}/docs/api_projection.md"

if [ ! -x "${UI_DIR}/node_modules/.bin/protoc-gen-es" ]; then
  echo "==> installing UI dependencies for local protoc-gen-es"
  pnpm --dir "${UI_DIR}" install --frozen-lockfile
fi

echo "==> buf lint"
buf lint

echo "==> regenerating C++ and TypeScript Protobuf bindings"
rm -rf "${CPP_OUT_DIR}" "${TS_OUT_DIR}"
mkdir -p "${CPP_OUT_DIR}" "${TS_OUT_DIR}"
buf generate

WORK_TMP_DIR="$(mktemp -d)"
trap 'rm -rf "${WORK_TMP_DIR}"' EXIT

echo "==> regenerating docs/api_projection.md"
FDS_JSON="${WORK_TMP_DIR}/fds.json"
buf build --as-file-descriptor-set --exclude-imports -o "${FDS_JSON}"
python3 - "${FDS_JSON}" "${PROJECTION_DOC}" <<'PY'
import json
import pathlib
import sys
from typing import Any

SCALAR_TYPES = {
    "TYPE_DOUBLE": "double",
    "TYPE_FLOAT": "float",
    "TYPE_INT64": "int64",
    "TYPE_UINT64": "uint64",
    "TYPE_INT32": "int32",
    "TYPE_FIXED64": "fixed64",
    "TYPE_FIXED32": "fixed32",
    "TYPE_BOOL": "bool",
    "TYPE_STRING": "string",
    "TYPE_BYTES": "bytes",
    "TYPE_UINT32": "uint32",
    "TYPE_SFIXED32": "sfixed32",
    "TYPE_SFIXED64": "sfixed64",
    "TYPE_SINT32": "sint32",
    "TYPE_SINT64": "sint64",
}


def clean_comment(raw: str | None) -> str:
    if not raw:
        return ""
    lines = [line.strip() for line in raw.strip().splitlines()]
    return " ".join(line for line in lines if line)


def md_escape(text: str) -> str:
    return text.replace("|", "\\|").replace("\n", " ")


def build_comment_map(file_desc: dict[str, Any]) -> dict[tuple[int, ...], str]:
    comments: dict[tuple[int, ...], str] = {}
    sci = file_desc.get("sourceCodeInfo") or {}
    for loc in sci.get("location") or []:
        path = tuple(loc.get("path") or [])
        comment = clean_comment(loc.get("leadingComments"))
        if path and comment:
            comments[path] = comment
    return comments


def collect_map_entries(
    messages: list[dict[str, Any]], prefix: str
) -> dict[str, tuple[dict[str, Any], dict[str, Any]]]:
    entries: dict[str, tuple[dict[str, Any], dict[str, Any]]] = {}
    for msg in messages:
        full_name = f"{prefix}.{msg['name']}" if prefix else f".{msg['name']}"
        opts = msg.get("options") or {}
        if opts.get("mapEntry"):
            fields = {f["name"]: f for f in msg.get("field") or []}
            if "key" in fields and "value" in fields:
                entries[full_name] = (fields["key"], fields["value"])
        entries.update(collect_map_entries(msg.get("nestedType") or [], full_name))
    return entries


def format_field_type(
    field: dict[str, Any],
    map_entries: dict[str, tuple[dict[str, Any], dict[str, Any]]],
) -> tuple[str, bool]:
    ftype = field.get("type", "")
    type_name = field.get("typeName", "")
    if ftype == "TYPE_MESSAGE" and type_name in map_entries:
        k_field, v_field = map_entries[type_name]
        k_type, _ = format_field_type(k_field, map_entries)
        v_type, _ = format_field_type(v_field, map_entries)
        return f"map<{k_type}, {v_type}>", True
    if ftype in SCALAR_TYPES:
        return SCALAR_TYPES[ftype], False
    if type_name:
        return type_name.lstrip("."), False
    return ftype.lower(), False


def render_enum(
    enum_desc: dict[str, Any],
    full_name: str,
    path: tuple[int, ...],
    comments: dict[tuple[int, ...], str],
    out: list[str],
) -> None:
    out.append(f"#### Enum `{full_name}`")
    out.append("")
    enum_doc = comments.get(path, "")
    if enum_doc:
        out.append(enum_doc)
        out.append("")
    out.append("| Value | Number | Description |")
    out.append("| :--- | ---: | :--- |")
    values = list(enumerate(enum_desc.get("value") or []))
    values.sort(key=lambda item: (item[1].get("number", 0), item[1].get("name", "")))
    for orig_idx, val in values:
        vdoc = md_escape(comments.get(path + (2, orig_idx), ""))
        out.append(f"| `{val['name']}` | `{val.get('number', 0)}` | {vdoc or '—'} |")
    out.append("")


def render_message(
    msg_desc: dict[str, Any],
    full_name: str,
    path: tuple[int, ...],
    comments: dict[tuple[int, ...], str],
    map_entries: dict[str, tuple[dict[str, Any], dict[str, Any]]],
    out: list[str],
) -> None:
    out.append(f"#### Message `{full_name}`")
    out.append("")
    msg_doc = comments.get(path, "")
    if msg_doc:
        out.append(msg_doc)
        out.append("")

    oneofs = msg_desc.get("oneofDecl") or []
    fields = list(enumerate(msg_desc.get("field") or []))
    fields.sort(key=lambda item: (item[1].get("number", 0), item[1].get("name", "")))

    if not fields:
        out.append("_No fields._")
        out.append("")
    else:
        out.append("| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |")
        out.append("| ---: | :--- | :--- | :--- | :--- | :--- |")
        for orig_idx, field in fields:
            num = field.get("number", 0)
            name = field["name"]
            json_name = field.get("jsonName", name)
            proto_type, is_map = format_field_type(field, map_entries)

            notes: list[str] = []
            if is_map:
                notes.append("map")
            elif field.get("label") == "LABEL_REPEATED":
                notes.append("repeated")
            elif field.get("proto3Optional"):
                notes.append("optional")
            else:
                notes.append("singular")

            if "oneofIndex" in field and not field.get("proto3Optional"):
                oneof_idx = field["oneofIndex"]
                if 0 <= oneof_idx < len(oneofs):
                    notes.append(f"oneof `{oneofs[oneof_idx]['name']}`")

            fdoc = md_escape(comments.get(path + (2, orig_idx), ""))
            out.append(
                f"| `{num}` | `{name}` | `{json_name}` | `{md_escape(proto_type)}` "
                f"| {', '.join(notes)} | {fdoc or '—'} |"
            )
        out.append("")

    nested_enums = list(enumerate(msg_desc.get("enumType") or []))
    nested_enums.sort(key=lambda item: item[1]["name"])
    for orig_idx, nested_enum in nested_enums:
        render_enum(
            nested_enum,
            f"{full_name}.{nested_enum['name']}",
            path + (4, orig_idx),
            comments,
            out,
        )

    nested_msgs = list(enumerate(msg_desc.get("nestedType") or []))
    nested_msgs.sort(key=lambda item: item[1]["name"])
    for orig_idx, nested_msg in nested_msgs:
        if (nested_msg.get("options") or {}).get("mapEntry"):
            continue
        render_message(
            nested_msg,
            f"{full_name}.{nested_msg['name']}",
            path + (3, orig_idx),
            comments,
            map_entries,
            out,
        )


def render_service(
    svc_desc: dict[str, Any],
    full_name: str,
    path: tuple[int, ...],
    comments: dict[tuple[int, ...], str],
    out: list[str],
) -> None:
    out.append(f"#### Service `{full_name}`")
    out.append("")
    svc_doc = comments.get(path, "")
    if svc_doc:
        out.append(svc_doc)
        out.append("")
    methods = list(enumerate(svc_desc.get("method") or []))
    methods.sort(key=lambda item: item[1]["name"])
    if not methods:
        out.append("_No RPC methods._")
        out.append("")
        return
    out.append("| Method | Request | Response | Streaming | Description |")
    out.append("| :--- | :--- | :--- | :--- | :--- |")
    for orig_idx, method in methods:
        req = method.get("inputType", "").lstrip(".")
        res = method.get("outputType", "").lstrip(".")
        c_stream = bool(method.get("clientStreaming"))
        s_stream = bool(method.get("serverStreaming"))
        if c_stream and s_stream:
            stream = "bidi"
        elif c_stream:
            stream = "client"
        elif s_stream:
            stream = "server"
        else:
            stream = "unary"
        mdoc = md_escape(comments.get(path + (2, orig_idx), ""))
        out.append(
            f"| `{method['name']}` | `{req}` | `{res}` | {stream} | {mdoc or '—'} |"
        )
    out.append("")


def main() -> int:
    if len(sys.argv) != 3:
        print("usage: gen_api_projection.py <fds_json_path> <output_path>", file=sys.stderr)
        return 2

    fds_path = pathlib.Path(sys.argv[1])
    output_path = pathlib.Path(sys.argv[2])
    descriptor_set = json.loads(fds_path.read_text(encoding="utf-8"))
    files = sorted(descriptor_set.get("file") or [], key=lambda f: f["name"])

    lines: list[str] = [
        "# API Schema Projection (`liftlab` Protobuf Wire Contract)",
        "",
        "> **Auto-generated — DO NOT HAND-EDIT.**",
        "> Regenerate via `./scripts/gen_proto.sh` from `schemas/proto/*.proto`.",
        "",
        "## Schema & Generated Artifact Map",
        "",
        "| Schema File | Package | Syntax | C++ Header (`generated/cpp/`) | TypeScript Module (`ui/src/generated/proto/`) |",
        "| :--- | :--- | :--- | :--- | :--- |",
    ]

    for fdesc in files:
        name = fdesc["name"]
        stem = name[:-6] if name.endswith(".proto") else name
        pkg = fdesc.get("package", "")
        syntax = fdesc.get("syntax") or "proto2"
        lines.append(
            f"| `schemas/proto/{name}` | `{pkg}` | `{syntax}` "
            f"| `generated/cpp/{stem}.pb.h` | `ui/src/generated/proto/{stem}_pb.ts` |"
        )
    lines.append("")

    for fdesc in files:
        name = fdesc["name"]
        pkg = fdesc.get("package", "")
        pkg_prefix = f".{pkg}" if pkg else ""
        comments = build_comment_map(fdesc)
        map_entries = collect_map_entries(fdesc.get("messageType") or [], pkg_prefix)

        lines.append(f"---")
        lines.append("")
        lines.append(f"## `schemas/proto/{name}` (`{pkg}`)")
        lines.append("")

        deps = sorted(fdesc.get("dependency") or [])
        if deps:
            dep_list = ", ".join(f"`{d}`" for d in deps)
            lines.append(f"- **Imports:** {dep_list}")
            lines.append("")

        enums = list(enumerate(fdesc.get("enumType") or []))
        enums.sort(key=lambda item: item[1]["name"])
        if enums:
            lines.append("### Enums")
            lines.append("")
            for orig_idx, enum_desc in enums:
                full = f"{pkg}.{enum_desc['name']}" if pkg else enum_desc["name"]
                render_enum(enum_desc, full, (5, orig_idx), comments, lines)

        messages = list(enumerate(fdesc.get("messageType") or []))
        messages.sort(key=lambda item: item[1]["name"])
        if messages:
            lines.append("### Messages")
            lines.append("")
            for orig_idx, msg_desc in messages:
                full = f"{pkg}.{msg_desc['name']}" if pkg else msg_desc["name"]
                render_message(msg_desc, full, (4, orig_idx), comments, map_entries, lines)

        services = list(enumerate(fdesc.get("service") or []))
        services.sort(key=lambda item: item[1]["name"])
        if services:
            lines.append("### Services")
            lines.append("")
            for orig_idx, svc_desc in services:
                full = f"{pkg}.{svc_desc['name']}" if pkg else svc_desc["name"]
                render_service(svc_desc, full, (6, orig_idx), comments, lines)

    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text("\n".join(lines).rstrip() + "\n", encoding="utf-8", newline="\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
PY

echo "==> smoke-compiling generated C++ against libprotobuf"
mapfile -t GEN_CPP_SRCS < <(find "${CPP_OUT_DIR}" -type f -name '*.pb.cc' | sort)
if [ "${#GEN_CPP_SRCS[@]}" -eq 0 ]; then
  echo "error: no generated C++ .pb.cc files found in generated/cpp/" >&2
  exit 1
fi

PROTOBUF_CFLAGS=()
PROTOBUF_CFLAGS_RAW="$(pkg-config --cflags protobuf)"
if [ -n "${PROTOBUF_CFLAGS_RAW// /}" ]; then
  read -r -a PROTOBUF_CFLAGS <<<"${PROTOBUF_CFLAGS_RAW}"
fi

PROTOBUF_LIBS=()
PROTOBUF_LIBS_RAW="$(pkg-config --libs protobuf)"
if [ -n "${PROTOBUF_LIBS_RAW// /}" ]; then
  read -r -a PROTOBUF_LIBS <<<"${PROTOBUF_LIBS_RAW}"
fi

VERIFY_DIR="${WORK_TMP_DIR}/cpp_smoke"
mkdir -p "${VERIFY_DIR}"

OBJ_FILES=()
for src in "${GEN_CPP_SRCS[@]}"; do
  rel="${src#"${CPP_OUT_DIR}/"}"
  obj="${VERIFY_DIR}/${rel//\//_}.o"
  g++ -std=c++23 -I"${CPP_OUT_DIR}" ${PROTOBUF_CFLAGS[@]+"${PROTOBUF_CFLAGS[@]}"} \
    -c "${src}" -o "${obj}"
  OBJ_FILES+=("${obj}")
done

cat >"${VERIFY_DIR}/proto_smoke.cpp" <<'EOF'
#include <string>

#include "common.pb.h"

int main() {
  liftlab::v1::ServiceHealth health;
  health.set_status(liftlab::v1::HEALTH_STATUS_OK);
  health.set_service("lift-lab");
  health.set_version("0.1.0");
  health.mutable_checked_at()->set_epoch_ms(1700000000000LL);

  std::string wire;
  if (!health.SerializeToString(&wire) || wire.empty()) {
    return 1;
  }

  liftlab::v1::ServiceHealth decoded;
  if (!decoded.ParseFromString(wire)) {
    return 1;
  }
  return decoded.status() == liftlab::v1::HEALTH_STATUS_OK &&
         decoded.service() == "lift-lab"
             ? 0
             : 1;
}
EOF

g++ -std=c++23 -I"${CPP_OUT_DIR}" ${PROTOBUF_CFLAGS[@]+"${PROTOBUF_CFLAGS[@]}"} \
  "${VERIFY_DIR}/proto_smoke.cpp" "${OBJ_FILES[@]}" ${PROTOBUF_LIBS[@]+"${PROTOBUF_LIBS[@]}"} \
  -o "${VERIFY_DIR}/proto_smoke"
"${VERIFY_DIR}/proto_smoke"

echo "==> smoke-typechecking generated TypeScript (tsc --noEmit)"
mapfile -t GEN_TS_SRCS < <(find "${TS_OUT_DIR}" -type f -name '*_pb.ts' | sort)
if [ "${#GEN_TS_SRCS[@]}" -eq 0 ]; then
  echo "error: no generated TypeScript *_pb.ts files found in ui/src/generated/proto/" >&2
  exit 1
fi
pnpm --dir "${UI_DIR}" exec tsc --noEmit

echo "Protobuf generation and verification succeeded (${#GEN_CPP_SRCS[@]} C++ unit(s), ${#GEN_TS_SRCS[@]} TS module(s))."
