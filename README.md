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
ip route get 1.1.1.1 | grep -oP 'src \K\S+'   # Linux: prints this machine's LAN address
```

Use the address it prints in place of the example `192.168.1.50`:

```bash
cat > deploy/.env <<'EOF'
LIFT_LAB_LAN_HOST=192.168.1.50
LIFT_LAB_EXTRA_SITES=lift-lab.local
EOF
```

| Variable | Required | Meaning |
| :--- | :--- | :--- |
| `LIFT_LAB_LAN_HOST` | yes | LAN IPv4 address or host name of this machine, without scheme or port. IPv6 addresses are not supported. Use the IP address if any device connects by IP: it is also the certificate served to clients that send no server name. |
| `LIFT_LAB_EXTRA_SITES` | no | More host names, separated by spaces, without scheme or port. Not for extra IP addresses: browsers send no server name for those, so they get the `LIFT_LAB_LAN_HOST` certificate and show a warning. |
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

For a phone or tablet, follow [Set Up a Phone](#set-up-a-phone). For another computer, [copy the file over SSH](#copy-the-certificate-to-another-computer-over-ssh), then import it there:

| Device | Where to import it |
| :--- | :--- |
| macOS | Keychain Access → System keychain → import, then set the certificate to "Always Trust". |
| Windows | `certutil -addstore -user Root lift-lab-root.crt` |
| Linux | Chromium: `chrome://certificate-manager`. Firefox: Settings → Certificates → View Certificates → Authorities. System tools such as `curl` (Debian, Ubuntu): `sudo install -m 644 lift-lab-root.crt /usr/local/share/ca-certificates/ && sudo update-ca-certificates`. Browsers need their own import. |

Anyone who has the CA private key in that volume can impersonate any site to your devices: never copy it off the host, and remove the CA from your devices if you stop using the app. Deleting the volume creates a new CA, which devices must trust again.

### Copy the Certificate to Another Computer over SSH

`scp` copies files over SSH and comes with Linux, macOS and Windows 10 or later (use PowerShell). Use the option that matches the direction in which you can already connect with `ssh`. In both, replace the parts in `<...>`: the user is your login name on the computer you connect **to**, and the computer is its name or IP address. Only copy `lift-lab-root.crt`, never the private key.

**Option A: fetch it from the other computer.** Use this if you can `ssh` from the other computer to the one that runs the app.

1. On the app computer, in the project folder where you exported the file, print its full path:
   ```bash
   realpath lift-lab-root.crt
   ```
2. On the other computer (Linux or macOS), use that path. This keeps certificates together in one folder of your own:
   ```bash
   mkdir -p ~/.local/share/ca-certificates
   cd ~/.local/share/ca-certificates
   scp "<user>@<app-computer>:<full-path>" .
   ```
   The dot at the end means "into the current folder". On Windows, run `cd ~/Downloads` and then the `scp` line.

**Option B: send it from the app computer.** Use this if you can `ssh` from the app computer to the other one. In the project folder, run this (the colon at the end is required; it means "into my home folder there"):

```bash
scp lift-lab-root.crt <user>@<other-computer>:
```

The first connection asks whether you trust the computer: type `yes`. Then enter the password for that login. If SSH uses a different port, add `-P <port>` after `scp`.

**Check the copy.** Run this on both computers, in the folder that holds the file. The two codes must match:

| System | Command |
| :--- | :--- |
| Linux | `sha256sum lift-lab-root.crt` |
| macOS | `shasum -a 256 lift-lab-root.crt` |
| Windows (PowerShell) | `Get-FileHash lift-lab-root.crt` (capital letters are fine) |

Then import the file as shown in the table above, and close and reopen the browser. "Connection refused" means that no SSH server is running on the computer you connect to; use the other option. "Permission denied" with `open local` means that you cannot write to the current folder: switch to a folder of your own, as in option A, and copy again.

In a browser's file window on Linux, press **Ctrl+L** and type the path, because `.local` is hidden. Browsers and system tools keep their own copy, so you can delete the file after importing it.

### Set Up a Phone

You do this once per phone. The file `lift-lab-root.crt` tells the phone to trust your own `lift-lab` server. Your computer made it, and every installation has a different one, so it is not on GitHub and nobody else's copy will work.

**1. Offer the file on your Wi-Fi.** The phone must be on the same home Wi-Fi as the computer. Do not do this on public or shared Wi-Fi.

If the computer runs the `ufw` firewall (Ubuntu's usual one; `sudo ufw status` says `active`), first let your home network reach port `20644`. Step 4 closes it again. This assumes the usual home network size (`/24`):

```bash
LAN_IP=$(ip route get 1.1.1.1 | grep -oP 'src \K\S+')
sudo ufw allow from "${LAN_IP%.*}.0/24" to any port 20644 proto tcp
```

Then, in the project folder where you exported the file:

```bash
LAN_IP=$(ip route get 1.1.1.1 | grep -oP 'src \K\S+')
mkdir -p tmp/phone-cert && cp lift-lab-root.crt tmp/phone-cert/
openssl x509 -in lift-lab-root.crt -noout -fingerprint -sha256
echo "On the phone, open: http://$LAN_IP:20644/lift-lab-root.crt"
python3 -m http.server 20644 --bind "$LAN_IP" --directory tmp/phone-cert
```

Leave it running. Only that one file is offered. The long code after `Fingerprint=` is used in step 3.

**2. Download and install it on the phone.** Type the printed address in full, starting with `http://` (not `https://`).

*iPhone or iPad (use Safari):*

1. Open the address in Safari. When it asks about downloading a configuration profile, tap **Allow**, then **Close**.
2. Open **Settings** and tap **Profile Downloaded** near the top. Do this within 8 minutes, or iOS deletes the download and you have to repeat it. If you don't see it, look in **General → VPN & Device Management**.
3. Tap **Install**, enter your passcode, and confirm. The "not verified" warning is expected, because you made this certificate yourself.
4. Go to **Settings → General → About → Certificate Trust Settings** and switch on **Caddy Local Authority**. Without this step the browser still shows a warning.

*Android (use Chrome):*

1. Open the address in Chrome. If Chrome warns about the download, tap **Keep**. The file goes to **Downloads**. If the phone tries to open it and shows an error, ignore that: it has to be installed from Settings.
2. Open **Settings**, search for `CA certificate`, and open the result. Without search:
   - Pixel and similar: **Security & privacy → More security settings → Encryption & credentials → Install a certificate → CA certificate**.
   - Samsung: **Security and privacy** (or **Biometrics and security**) **→ Other/More security settings → Install from phone/device storage → CA certificate**.
3. Tap **Install anyway** and enter your PIN. Android asks you to set a screen lock if you have none.
4. Open **Downloads** and pick `lift-lab-root.crt`. Choose **CA certificate** only, not "VPN & app user certificate" or "Wi-Fi certificate".

Android may then say that your network may be monitored. It shows this for any certificate you add yourself. Firefox on Android may not use certificates added this way; use Chrome.

**3. Check that it is the right file.** Its SHA-256 fingerprint on the phone should match the code from step 1. If it differs, remove the certificate.

- **iPhone or iPad:** **Settings → General → VPN & Device Management →** the Caddy profile **→ More Details →** the certificate.
- **Android:** search Settings for `Trusted credentials`, open the **User** tab, and tap the Caddy entry.

**4. Finish.** On the computer, press **Ctrl+C** to stop offering the file, then clean up. Skip the `ufw` line if you did not open the port:

```bash
rm -r tmp/phone-cert
LAN_IP=$(ip route get 1.1.1.1 | grep -oP 'src \K\S+')
sudo ufw delete allow from "${LAN_IP%.*}.0/24" to any port 20644 proto tcp
```

On the phone, close the old tab and open `https://<LIFT_LAB_LAN_HOST>:20643`. There should be no warning.

| Problem | What to do |
| :--- | :--- |
| The download page does not open or times out | Most often the computer's firewall: do the `ufw` step in part 1, or allow port `20644` in the firewall you use. Then check that the phone is on the same Wi-Fi (not mobile data or a guest network), that a VPN is not on, and that the command is still running. |
| The app still shows a certificate warning | iPhone: check **Certificate Trust Settings**. Android: check that you chose **CA certificate**. Then close the browser fully and try again. |
| The app opens but the header says **Offline • Not connected to server** | You see the copy saved on the phone; the phone cannot reach the computer. Turn off mobile data and any VPN and join the same Wi-Fi as the computer. If your router has separate 2.4 GHz and 5 GHz networks, use the same one as the computer, because some routers keep them apart. To test, open `https://<LIFT_LAB_LAN_HOST>:20643/health`: it skips the saved copy and shows the real answer or error. The app reconnects by itself within a few seconds. |
| It worked before and now does not | The computer's address may have changed. Update `deploy/.env` and run `docker compose -f deploy/compose.yaml up -d --no-build`. The phone does not need the file again unless you deleted the `lift_lab_caddy_data` volume. |

**To remove it later:** on iPhone, **Settings → General → VPN & Device Management →** the Caddy profile **→ Remove Profile**. On Android, open the entry under **Trusted credentials → User** and tap **Remove** or **Uninstall**.

### Use the App Through an SSH Tunnel

Trust is needed on the device whose **browser** opens the app, not on machines that only pass the traffic along.

1. Add `localhost` to `LIFT_LAB_EXTRA_SITES` in `deploy/.env` and run `docker compose -f deploy/compose.yaml up -d --no-build`.
2. On the other computer, [copy](#copy-the-certificate-to-another-computer-over-ssh) and trust `lift-lab-root.crt`, then run `ssh -L 20643:127.0.0.1:20643 <host>`.
3. Open `https://localhost:20643` there. `https://127.0.0.1:20643` does not work, because the certificate is for the name `localhost`.

Do not forward the port from your router to the internet: the app has no login yet, so anyone who finds it could read and change your data.

## CI Workflows

Build and test jobs run in `ghcr.io/ws-workspaces/cpp23-web:latest` (`WS_WORKSPACE=cpp23-web`) and use the `scripts/` wrappers:

- **Fast Gate (`.github/workflows/ci-fast.yml`):** triggers on pushes to non-`main` branches; runs Protobuf codegen with a clean `docs/api_projection.md` diff check, `debug` build and test, `wasm` build, C++ lint, and UI lint, build and unit tests.
- **Deep Gate (`.github/workflows/ci-deep.yml`):** triggers on PRs to `main`, `phase/*` tags, and `workflow_dispatch`; runs the Fast Gate jobs plus `clang-debug`, `asan`, `tsan`, WASM parity, Playwright E2E, and the runtime image job. That job runs on the runner: it builds `deploy/Dockerfile.runtime`, checks the image contents, and starts it read-only until `/health` reports `ok`.
