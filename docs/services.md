# `lift-lab` — Services & Resources Register

- **Status:** Seeded & reserved in `portmap` (`2026-12-01`) — update as runtime allocations evolve.
- **Scope:** Single source of truth for services, network bindings, Docker volumes, and client storage allocations.
- **Port manager:** `portmap` (`justyourcasualbotbot/ops-toolkit`) — mandatory for all host, local, Docker-published, and SSH-tunnel TCP ports; thin wrapper installed at `scripts/portmap.sh` via `~/.ops-toolkit/portmap/install.sh --into-project` (never vendored).
- **Secrets rule:** Never record passwords, API keys, TLS private keys, or tokens here — reference env var or secret key names only.
- **MCU / hardware resources:** None (pure host-server + browser PWA project).

---

## 1. Services

| Service | Kind | Runtime / Host | Purpose | Depends on | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `caddy-proxy` | TLS reverse proxy | Docker (`deploy/compose.yaml`, Caddy) | Terminates LAN local-CA HTTPS (later Tailscale / ACME TLS), rate limits, forwards to `lift-lab-server` | `lift-lab-server` | planned (Phase 0) |
| `lift-lab-server` | C++23 HTTP/WS service | Docker (`deploy/Dockerfile.runtime`) or local dev binary | Boost.Beast HTTP/1.1 + WebSocket API, Protobuf sync, adaptive engine, static serving of `ui/dist/` and `/config/ui` | `sqlite-wal` | planned (Phase 0) |
| `sqlite-wal` | Embedded database | In-process inside `lift-lab-server` | Primary WAL-mode relational datastore (`user_id`-scoped tables, append-only session logs, backups) | `lift_lab_data` volume | planned (Phase 1) |
| `vite-dev` | Dev bundler / proxy | Dev workspace container (`scripts/dev_ui.sh`) | Local HMR UI development proxying `/api`, `/ws`, `/config/ui` to `lift-lab-server` | `lift-lab-server` *(or mocked Dexie mode)* | planned (Phase 0) |
| `ws-cpp23-web` | Ephemeral dev/build container | Docker (`$WS_ROOT/ws-workspaces/cpp23-web/`) | Isolated toolchain (GCC 15+, Clang 21+, CMake, Ninja, Emscripten, Boost, SQLite3, `protoc`/`buf`, Node 24, `pnpm`, Playwright); no persistent daemon | — | planned (Task `0.1.0`) |

---

## 2. Network, IPs & Ports

All host/local TCP ports below are **statically reserved** in `portmap` (`persistent=true, state=reserved`) as of `2026-12-01`.

| Service / Container | Portmap `--app` | Host / IP / Subnet | Host Port | Container / Bind Port | Protocol | Exposure | Notes |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `caddy-proxy` | `lift-lab-https` | `0.0.0.0` (LAN) / `172.29.0.10` (`lift-lab-net`) | `20643` | `8443` | TCP (HTTPS/WSS) | LAN *(later Tailscale/WAN)* | Docker bind `0.0.0.0:20643:8443`; reserved via `portmap claim --persistent`; optional SSH tunnel `ssh -L 20643:127.0.0.1:20643 <host>` |
| `lift-lab-server` *(Docker runtime)* | `— (internal)` | `172.29.0.11` (`lift-lab-net`) | `—` | `8080` | TCP (HTTP/WS) | internal | Never published directly to host when fronted by `caddy-proxy` |
| `lift-lab-server` *(local dev / E2E)* | `lift-lab-api` | `127.0.0.1` | `20600` | `20600` | TCP (HTTP/WS) | localhost | Direct local dev & Playwright E2E bind; reserved via `portmap claim --persistent` |
| `vite-dev` (`scripts/dev_ui.sh`) | `lift-lab-dev-ui` | `127.0.0.1` | `20610` | `20610` | TCP (HTTP) | localhost | Dev-only HMR server proxying `/api`, `/ws`, `/config/ui` → `127.0.0.1:20600`; reserved via `portmap claim --persistent` |

### Portmap Integration Contract *(Mandatory Runtime & Test Behavior)*
- **Wrapper (never vendored):** Install `scripts/portmap.sh` into the project via `~/.ops-toolkit/portmap/install.sh --into-project` (never copy `portmap.py` into the repository).
- **Static reservation (done at planning):** Concrete host ports are reserved once with `--persistent --no-prompt` (`persistent=true, state=reserved`, exempt from PID reaping).
- **Claim before bind (runtime startup):** Every entrypoint or container launcher runs:
  `./scripts/portmap.sh claim --app <lift-lab-role> --port <N> --pid $$ --no-prompt`
  before binding the socket or launching `docker compose`. Claiming under the same `--app` promotes `reserved → active` with the live PID while preserving `persistent=true` and inheriting `purpose`/`bind`/`tunnel`.
- **Collision & missing-tool handling:** Exit `1`/`2` (collision) is **fatal**—refuse to start and print `portmap`'s owner message. Exit `3` (missing `portmap`) is **non-fatal**—warn loudly on stderr that the port is unregistered.
- **Release on every exit path:** Run `./scripts/portmap.sh release --app <lift-lab-role>` on clean shutdown and error traps (idempotent). For `persistent=true` entries, `release` (and crash recovery via `doctor`) reverts the claim back to `state=reserved, pid=0` so the port remains protected; use `release --app <lift-lab-role> --unreserve` **only** when permanently retiring or moving a port.
- **Test isolation:** All automated tests exercising port claims/bindings MUST set `PORTMAP_HOME="$(mktemp -d)"` so tests never pollute `~/.portmap/registry.json`.

---

## 3. Storage, Volumes & Other Allocated Resources

| Category | Resource / Path | Assigned To | Scope | Notes |
| :--- | :--- | :--- | :--- | :--- |
| Docker bridge network | `lift-lab-net` (`172.29.0.0/24`) | `caddy-proxy`, `lift-lab-server` | Docker Compose | Isolates backend container from host interface |
| Docker named volume | `lift_lab_data` → `/var/lib/lift-lab` | `lift-lab-server` (`sqlite-wal`) | Persistent host volume | Holds `lift_lab.db` (WAL) and automated backups |
| Docker named volume | `lift_lab_caddy_data` → `/data` | `caddy-proxy` | Persistent host volume | Holds local CA / ACME TLS certificates (never committed) |
| Docker named volume | `lift_lab_caddy_config` → `/config` | `caddy-proxy` | Persistent host volume | Caddy runtime state |
| Dev container bind mount | `$PROJ` → `/work`, `$WS_ROOT` → `/ws` | `ws-cpp23-web` | Ephemeral dev run | Mounted by `$WS_ROOT/ws-workspaces/cpp23-web/run.sh` as host UID:GID |
| Browser IndexedDB | `lift_lab_v2` | Phone & Desktop PWA | Client browser | Hydrated snapshot, last $X$ history, append-only UUIDv7 queue (`≤ 10 MB` budget) |
| Service Worker Cache | `lift-lab-shell-v<build-hash>` | Custom `ui/public/sw.js` | Client browser | Versioned offline app shell & WASM binary cache |

---

## 4. Open Allocations (`TBD`)

| Item | What is Undecided | Settled In |
| :--- | :--- | :--- |
| LAN / Tailscale hostname | Exact LAN mDNS name (e.g. `lift-lab.local`) and Phase 5 Tailscale MagicDNS FQDN | Phase 0 (`deploy/Caddyfile.local`) & Phase 5 (`deploy/Caddyfile.tailscale`) |
| Dedicated host port `443` | Whether production homelab host later binds `443` directly instead of shared-host port `20643` (must verify via `portmap check`) | Phase 0 / Phase 5 deployment |
| Future multi-user DB | Internal PostgreSQL container (`5432` internal, `— (internal)` no host publish) if/when migrating off SQLite WAL | Post-Phase 5 multi-user expansion |
