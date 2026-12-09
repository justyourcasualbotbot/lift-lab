# Viewing `lift-lab` Over SSH Port Forwarding (Using `~/.ssh/config` + `portmap`)

Use this guide when `lift-lab` is running on a remote host (such as a home server or dev box accessed over SSH) and you want to view it in a browser on your **local workstation**.

---

## Prerequisites — Install `portmap` (One-Time Setup)

Verify `portmap` is installed on your **local workstation** (and on the remote host if not already installed):

```bash
portmap --version
```

If `portmap` is not installed yet, run the one-time setup:

```bash
git clone git@github.com:justyourcasualbotbot/ops-toolkit.git ~/.ops-toolkit && ~/.ops-toolkit/portmap/install.sh
```

*(Ensure `~/.local/bin` is on your `PATH`, then re-run `portmap --version` to confirm.)*

---

## 1. Remote Host Ports Reference

Check the active port assignments on the **remote host** (from the `lift-lab` repo root):

```bash
./scripts/portmap.sh list
```

Default statically reserved remote ports (see `docs/services.md`):

| Service | Remote `portmap --app` | Remote Bind | Purpose |
| :--- | :--- | :--- | :--- |
| Vite Dev UI (`./scripts/dev_ui.sh`) | `lift-lab-dev-ui` | `127.0.0.1:20610` | Local HMR UI dev server (proxies `/api`, `/ws`, `/config/ui` to `20600`) |
| C++23 Server (local dev / E2E) | `lift-lab-api` | `127.0.0.1:20600` | Backend HTTP/WS server |
| Caddy LAN HTTPS Reverse Proxy | `lift-lab-https` | `0.0.0.0:20643` | HTTPS/WSS entry point for Docker Compose runtime |

---

## 2. Recommended: Reserve Local Ports in `portmap` + Save in `~/.ssh/config`

When you reserve fixed local ports once with `portmap --persistent` and save them in `~/.ssh/config`, you never have to set environment variables or retype `-L` flags.

### Step 1 — Pick & persistently reserve local tunnel port(s) on your workstation

Verify `20610` is free locally (or run `portmap check --port auto` to pick another free port in `20000..29999`), then reserve it with `--persistent`:

```bash
portmap check --port 20610
portmap tunnel --app lift-lab-dev-ui-tunnel \
  --local-port 20610 \
  --persistent \
  --purpose "SSH tunnel to lift-lab dev UI" \
  --command "ssh -N lift-lab-dev"
```

*(Optional — also reserve `20600` for direct API access and `20643` for the Caddy HTTPS proxy if you forward them too:)*
```bash
portmap check --port 20600 && portmap tunnel --app lift-lab-api-tunnel \
  --local-port 20600 --persistent --purpose "SSH tunnel to lift-lab API" --command "ssh -N lift-lab-dev"

portmap check --port 20643 && portmap tunnel --app lift-lab-https-tunnel \
  --local-port 20643 --persistent --purpose "SSH tunnel to lift-lab Caddy HTTPS" --command "ssh -N lift-lab-dev"
```

### Step 2 — Add the host block to `~/.ssh/config` on your workstation

Add this stanza to `~/.ssh/config` (ensure permissions are `chmod 600 ~/.ssh/config`; replace `<remote-ip-or-hostname>` and `<remote-user>`, and adjust any local port if you picked a different one in Step 1):

```sshconfig
Host lift-lab-dev
    HostName <remote-ip-or-hostname>
    User <remote-user>
    LocalForward 127.0.0.1:20610 127.0.0.1:20610
    # Optional extra forwards (only uncomment ports you reserved in portmap):
    # LocalForward 127.0.0.1:20600 127.0.0.1:20600
    # LocalForward 127.0.0.1:20643 127.0.0.1:20643
    ExitOnForwardFailure yes
    ServerAliveInterval 30
    ServerAliveCountMax 3
```

- `ExitOnForwardFailure yes` makes SSH fail loudly if anything unexpected is holding a forwarded local port.
- `ServerAliveInterval` / `ServerAliveCountMax` keeps idle dev tunnels alive across NATs and detects dead connections quickly.

### Step 3 — Start the tunnel & view the app

1. On the **remote host** (from the `lift-lab` project root), start the dev UI:
   ```bash
   ./scripts/dev_ui.sh
   ```
2. On your **local workstation**, open the tunnel (no env vars or flags needed):
   ```bash
   ssh -N lift-lab-dev
   ```
   *(Or run `ssh lift-lab-dev` if you want an interactive shell on the remote host with the port forwards active in the same session.)*
3. Open your local browser to **`http://127.0.0.1:20610`** (or your chosen local port).
4. For Gate-4 visual checks: open DevTools → Toggle Device Toolbar (`Ctrl+Shift+M` / `Cmd+Shift+M`), verify **Desktop (`1440×900`)** and **Mobile (`390×844`)**, and toggle `prefers-color-scheme: light` and `dark` confirming zero console errors and zero horizontal overflow.
5. Press `Ctrl-C` to close the tunnel when done (`--persistent` reservations stay protected in `portmap`).

---

## 3. Alternative: One-Off Ephemeral Tunnel (Without Editing `~/.ssh/config`)

If you only need a temporary tunnel on another workstation and don't want to touch `~/.ssh/config`:

```bash
LOCAL_PORT="$(portmap check --port auto --json | python3 -c 'import json,sys; print(json.load(sys.stdin)["port"])')"
portmap tunnel --app lift-lab-dev-ui-tmp --local-port "$LOCAL_PORT" --pid $$ \
  --purpose "Temporary SSH tunnel to lift-lab dev UI" \
  --command "ssh -N -L ${LOCAL_PORT}:127.0.0.1:20610 <user>@<remote-host>"
echo "Open: http://127.0.0.1:${LOCAL_PORT}"
trap 'portmap release --app lift-lab-dev-ui-tmp >/dev/null 2>&1 || true' EXIT INT TERM
ssh -N -L "${LOCAL_PORT}:127.0.0.1:20610" <user>@<remote-host>
```

---

## 4. Recovery & Retiring Reservations

- **List active local reservations/tunnels:**
  ```bash
  portmap list
  ```
- **Re-run a recorded tunnel command after a disconnect:**
  ```bash
  eval "$(portmap get --app lift-lab-dev-ui-tunnel --field tunnel_command)"
  ```
- **Permanently retire a reserved local tunnel port** *(and remove the matching `LocalForward` line from `~/.ssh/config`)*:
  ```bash
  portmap release --app lift-lab-dev-ui-tunnel --unreserve
  ```
- **Reap stale ephemeral claims:**
  ```bash
  portmap doctor
  ```
