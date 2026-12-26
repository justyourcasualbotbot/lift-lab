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

The two dev containers share the Docker network `lift-lab-dev`; the UI proxy reaches the API there as `lift-lab-api`.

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

### Local Development

Run the two dev scripts in separate terminals, then open `http://127.0.0.1:20610`:

```bash
./scripts/dev_server.sh   # API on 127.0.0.1:20600; builds the debug server and ui/dist if missing
./scripts/dev_ui.sh       # Vite on 127.0.0.1:20610, proxying /api, /ws and /config/ui
```

| Variable | Effect |
| :--- | :--- |
| `LIFT_LAB_PORT` | API port (default `20600`). Set it for both scripts. |
| `VITE_PORT` | Dev UI port (default `20610`). |
| `VITE_API_ORIGIN` | Proxy `dev_ui.sh` to another server. The address is resolved inside the dev container, so `127.0.0.1` means the container itself. |
| `LIFT_LAB_DATA_DIR` | Database directory for `dev_server.sh`. An absolute path is created and mounted into the container; a relative path is resolved against the project root. No spaces or `:`. |
| `LIFT_LAB_DEV_NETWORK` | Docker network the two scripts share (default `lift-lab-dev`). |
| `LIFT_LAB_ALLOWED_HOSTS` | Extra host names `dev_server.sh` accepts, for example when you reach it through a named tunnel. |

The API rejects requests that another web site could send: a write needs `Content-Type: application/x-protobuf` or `application/json`, and an `Origin` header must match `Host`.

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

The production-style runtime stack is defined in `deploy/Dockerfile.runtime`, `deploy/compose.yaml`, and `deploy/Caddyfile.local`. Run all commands below from the project root.

### Build the Minimal Runtime Image

With `memory-guard`:

```bash
~/skills/memory-guard/scripts/memguard run --need 11G -- docker build --resource memory=11g --build-arg CMAKE_BUILD_PARALLEL_LEVEL=4 -f deploy/Dockerfile.runtime -t lift-lab-runtime:latest .
```

Without it, on a machine that does not have `memguard`:

```bash
docker build --build-arg CMAKE_BUILD_PARALLEL_LEVEL=2 -f deploy/Dockerfile.runtime -t lift-lab-runtime:latest .
```

Plain `docker build` has no memory limit. Keep the job count low (about 2 GiB of free memory per job).

- **Builder stage (`ws-workspaces-cpp23-web:latest`, override with `--build-arg WORKSPACE_IMAGE=...`):** runs `./scripts/gen_proto.sh`, `./scripts/build.sh release`, and `./scripts/build_ui.sh`, then removes source maps.
- **Runtime stage (`ubuntu:26.04`, pinned by digest):** installs only runtime shared libraries (`ca-certificates`, `libsqlite3-0`, `libprotobuf32t64`), runs as non-root user `liftlab`, serves the UI from the root-owned `/app/ui/dist`, writes only to `/var/lib/lift-lab`, and contains no compilers or Node/Emscripten toolchains.

### Configure the Host Name

Compose needs to know the address your devices use, because the certificate is issued for it. Put it in `deploy/.env` (ignored by Git and by the image build):

```bash
cat > deploy/.env <<'EOF'
LIFT_LAB_LAN_HOST=192.168.1.50
LIFT_LAB_EXTRA_SITES=lift-lab.local
EOF
```

| Variable | Required | Meaning |
| :--- | :--- | :--- |
| `LIFT_LAB_LAN_HOST` | yes | LAN IPv4 address or host name of this machine, without scheme or port. IPv6 addresses are not supported. Use the IP address if any device connects by IP: it is also the certificate served to clients that send no server name. |
| `LIFT_LAB_EXTRA_SITES` | no | More host names or IPv4 addresses, separated by spaces, without scheme or port. |
| `LIFT_LAB_ALLOWED_HOSTS` | no | Extra host names the server accepts, separated by commas or spaces. IP addresses, `localhost`, and the names in the two variables above are always accepted; any other name gets `421`. Wildcards are not supported. |

Compose refuses every command, including `down`, while `LIFT_LAB_LAN_HOST` is unset. Requests for a name that is not listed fail: the TLS handshake is rejected, or the reply is `421`.

### Start and Stop with `portmap`

Build the image first with a command above (`docker compose up --build` cannot cap build memory). Claim the reserved LAN HTTPS port before bringing up the Compose stack, and release the claim after tearing it down:

```bash
./scripts/portmap.sh claim --app lift-lab-https --port 20643
docker compose -f deploy/compose.yaml up -d --no-build
```

When stopping the stack:

```bash
docker compose -f deploy/compose.yaml down
./scripts/portmap.sh release --app lift-lab-https --port 20643
```

Both containers run with a read-only root filesystem and all Linux capabilities dropped. Caddy reads `deploy/Caddyfile.local` without `CAP_DAC_OVERRIDE`, so the file must stay world-readable (`chmod 644`).

The application is at `https://<LIFT_LAB_LAN_HOST>:20643`.

### Trust the Local CA

Caddy creates its own certificate authority on first start and keeps it in the `lift_lab_caddy_data` volume. Each device must trust its root certificate once; without that, browsers warn and will not install the PWA. Export it (`*.crt` is ignored by Git):

```bash
docker cp lift-lab-caddy:/data/caddy/pki/authorities/local/root.crt ./lift-lab-root.crt
curl --cacert lift-lab-root.crt https://192.168.1.50:20643/health   # use your LIFT_LAB_LAN_HOST
```

Copy the file to each device over a channel you trust, then:

| Device | Where to import it |
| :--- | :--- |
| iOS / iPadOS | Open the file to install the profile (Settings → General → VPN & Device Management), then enable it under Settings → General → About → Certificate Trust Settings. |
| Android | Settings → Security → Encryption & credentials → Install a certificate → CA certificate (names differ by vendor). |
| macOS | Keychain Access → System keychain → import, then set the certificate to "Always Trust". |
| Windows | `certutil -addstore -user Root lift-lab-root.crt` |
| Linux | Chromium: `chrome://certificate-manager`. Firefox: Settings → Certificates → View Certificates → Authorities. System tools: copy to `/usr/local/share/ca-certificates/` and run `sudo update-ca-certificates`. |

Anyone who has the CA private key in that volume can impersonate any site to your devices: never copy it off the host, and remove the CA from your devices if you stop using the app. Deleting the volume creates a new CA, which devices must trust again.

## CI Workflows

Build and test jobs run in `ghcr.io/ws-workspaces/cpp23-web:latest` (`WS_WORKSPACE=cpp23-web`) and use the `scripts/` wrappers:

- **Fast Gate (`.github/workflows/ci-fast.yml`):** triggers on pushes to non-`main` branches; runs Protobuf codegen with a clean `docs/api_projection.md` diff check, `debug` build and test, `wasm` build, C++ lint, and UI lint, build and unit tests.
- **Deep Gate (`.github/workflows/ci-deep.yml`):** triggers on PRs to `main`, `phase/*` tags, and `workflow_dispatch`; runs the Fast Gate jobs plus `clang-debug`, `asan`, `tsan`, WASM parity, Playwright E2E, and the runtime image job. That job runs on the runner: it builds `deploy/Dockerfile.runtime`, checks the image contents, and starts it read-only until `/health` reports `ok`.
