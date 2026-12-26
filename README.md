# lift-lab

Self-hosted, LAN-first strength training, workout logging, and analytics web application.

## Architecture Overview

- **Backend & Core Engine (C++23):** Native C++23 server (Boost.Beast HTTP/WebSocket + SQLite3) with a shared domain/analytics core compiled both natively (GCC 15 / Clang 21) and to WebAssembly (Emscripten) for offline client parity.
- **Schema Single Source of Truth (Protobuf):** `schemas/proto/` defines the wire and storage contracts, generating offline C++ (`generated/cpp/`) and TypeScript (`ui/src/generated/proto/`) bindings alongside a deterministic `docs/api_projection.md` reference.
- **Frontend PWA (`ui/`):** Strict TypeScript 5 + React 19 + Vite 8 + Tailwind CSS v4 + TanStack Router + Zustand + Dexie (IndexedDB) + uPlot, linted and formatted by Biome and tested with Vitest and Playwright.
- **Deployment (`deploy/`):** Multi-stage minimal runtime container (`ubuntu:26.04` with zero compilers or Node/Emscripten) fronted by Caddy v2 on a dedicated Docker bridge network with local-CA LAN HTTPS (`tls internal`) for PWA/Service Worker support.

## Prerequisites

### 1. Isolated Dev/Build Workspace Container

All compilation, codegen, linting, bundling, and test commands execute inside the pinned Docker workspace image `ws-workspaces-cpp23-web:latest` (`WS_WORKSPACE=cpp23-web`), built from `$WS_ROOT/ws-workspaces/cpp23-web/`:

```bash
export WS_ROOT="${WS_ROOT:-$HOME/ws}"
~/skills/memory-guard/scripts/memguard run --need 11G -- docker build --resource memory=11g -t ws-workspaces-cpp23-web:latest "$WS_ROOT/ws-workspaces/cpp23-web"
```

Every build/test/lint wrapper under `scripts/` sources `scripts/_in_workspace.sh`, which transparently trampolines host invocations into `ws-workspaces-cpp23-web:latest` via `$WS_ROOT/ws-workspaces/cpp23-web/run.sh` (running as your host UID:GID) and runs inline when `WS_WORKSPACE=cpp23-web` is already set.

### Memory Guard

Run heavy commands (builds, test suites, sanitizers, linters, benchmarks) through `memory-guard`, which waits until the requested memory is free and applies a hard limit:

```bash
~/skills/memory-guard/scripts/memguard run --need <11G|8G|4G> -- ./scripts/...
```

`cpp23-web/run.sh` honors the `WS_MEMORY_LIMIT` that `memguard` sets. Docker does not: pass `--resource memory=...` to `docker build` and `--memory` to runtime `docker run`. Exit code `86` means the memory limit was hit, not that a test failed.

### 2. Host Port Management (`portmap`)

This repository uses the shared host `portmap` CLI via `./scripts/portmap.sh`. Do not hardcode ad-hoc ports.

| Service / App | Portmap App Name | Host Bind | Container / Network | Volumes |
| :--- | :--- | :--- | :--- | :--- |
| LAN HTTPS Reverse Proxy | `lift-lab-https` | `0.0.0.0:20643` | `172.29.0.10:8443` (`lift-lab-net`, `172.29.0.0/24`) | `lift_lab_caddy_data` (`/data`), `lift_lab_caddy_config` (`/config`) |
| Runtime Server | *(internal only)* | *(unpublished)* | `172.29.0.11:8080` (`lift-lab-net`) | `lift_lab_data` (`/var/lib/lift-lab`) |
| Local Dev / E2E API | `lift-lab-api` | `127.0.0.1:20600` | host loopback | — |
| Local Vite Dev UI | `lift-lab-dev-ui` | `127.0.0.1:20610` | host loopback (managed by `./scripts/dev_ui.sh`) | — |

## Canonical Command Set

Always use these canonical `scripts/` wrappers (both locally and in CI). Do not invoke raw `cmake`, `g++`, `clang++`, `emcc`, `buf`, `protoc`, `vite`, `biome`, `vitest`, or `playwright` flags directly.

```bash
./scripts/gen_proto.sh
./scripts/portmap.sh
./scripts/build.sh <preset>
./scripts/test.sh <preset>
./scripts/test.sh integration
./scripts/lint_cpp.sh
./scripts/build_ui.sh
./scripts/test_ui.sh [unit|e2e]
./scripts/lint_ui.sh
./scripts/dev_ui.sh
./scripts/dev_server.sh
./scripts/test_wasm_parity.sh
```

Supported `<preset>` values for `./scripts/build.sh` and `./scripts/test.sh`:

- `debug` — GCC C++23 debug build + Catch2 tests
- `release` — GCC C++23 optimized release build + Catch2 tests
- `asan` — GCC C++23 AddressSanitizer + UndefinedBehaviorSanitizer
- `tsan` — GCC C++23 ThreadSanitizer
- `clang-debug` — Clang C++23 debug build + Catch2 tests
- `wasm` — Emscripten C++23 WebAssembly build (`test.sh wasm` skips host Catch2 binaries; use `./scripts/test_wasm_parity.sh` for WASM checks)

### Local Fast-Gate Check

Run the exact Fast Gate sequence before pushing:

```bash
./scripts/gen_proto.sh && \
  ./scripts/build.sh debug && \
  ./scripts/test.sh debug && \
  ./scripts/build.sh wasm && \
  ./scripts/lint_cpp.sh && \
  ./scripts/lint_ui.sh && \
  ./scripts/build_ui.sh && \
  ./scripts/test_ui.sh unit
```

## Runtime Container & LAN HTTPS Deployment

The production-style runtime stack is defined in `deploy/Dockerfile.runtime`, `deploy/compose.yaml`, and `deploy/Caddyfile.local`.

### Build the Minimal Runtime Image

```bash
~/skills/memory-guard/scripts/memguard run --need 11G -- docker build --resource memory=11g --build-arg CMAKE_BUILD_PARALLEL_LEVEL=4 -f deploy/Dockerfile.runtime -t lift-lab-runtime:latest .
```

- **Builder stage (`ws-workspaces-cpp23-web:latest`):** runs `./scripts/gen_proto.sh`, `./scripts/build.sh release`, and `./scripts/build_ui.sh` with `WS_WORKSPACE=cpp23-web`.
- **Runtime stage (`ubuntu:26.04`):** installs only minimal runtime shared libraries (`ca-certificates`, `libsqlite3-0`, `libprotobuf32t64`), runs as non-root user `liftlab`, serves static UI assets from `/app/ui/dist`, stores persistent data in `/var/lib/lift-lab`, and contains zero compilers or Node/Emscripten toolchains.

### Start and Stop with `portmap`

Build the image first with the command above (`docker compose up --build` cannot cap build memory). Claim the reserved LAN HTTPS port before bringing up the Compose stack, and release the active claim when tearing it down:

```bash
./scripts/portmap.sh claim --app lift-lab-https --port 20643
docker compose -f deploy/compose.yaml up -d --no-build
```

When stopping the stack:

```bash
docker compose -f deploy/compose.yaml down
./scripts/portmap.sh release --app lift-lab-https --port 20643
```

Access over LAN HTTPS at `https://<host-lan-ip>:20643`. Caddy generates a local CA (`tls internal`) persisted in the `lift_lab_caddy_data` volume; export `/data/caddy/pki/authorities/local/root.crt` from `lift-lab-caddy` to trust the certificate on LAN phones and browsers for full PWA installation.

## CI Workflows

All CI jobs execute inside `ws-workspaces-cpp23-web:latest` (`WS_WORKSPACE=cpp23-web`) and invoke only canonical `scripts/` wrappers:

- **Fast Gate (`.github/workflows/ci-fast.yml`):** triggers on pushes to non-`main` branches; runs Protobuf codegen + clean `docs/api_projection.md` diff check, `debug` build & test, `wasm` build, C++ lint, and UI lint/build/unit tests.
- **Deep Gate (`.github/workflows/ci-deep.yml`):** triggers on PRs to `main`, `phase/*` tags, and `workflow_dispatch`; runs all Fast Gate jobs plus `clang-debug`, `asan`, `tsan`, WASM parity tests, Playwright E2E tests, and the `deploy/Dockerfile.runtime` build & zero-compiler verification.
