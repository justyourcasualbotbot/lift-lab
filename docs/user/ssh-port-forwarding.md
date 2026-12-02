# Viewing `lift-lab` Over SSH Port Forwarding (Using `portmap`)

Use this guide when `lift-lab` is running on a remote host (such as a home server or dev box accessed over SSH) and you want to view it in a browser on your **local workstation**.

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

You can also look up a single remote port programmatically on the remote host:

```bash
./scripts/portmap.sh get --app lift-lab-dev-ui
```

---

## 2. Select & Claim a Free Local Port With `portmap`

On your **local workstation** (the machine running your browser), use `portmap` to pick a free local port and record the tunnel so no other local app or tunnel collides with it.

*If `portmap` is not yet installed on your local workstation:*
```bash
git clone git@github.com:justyourcasualbotbot/ops-toolkit.git ~/.ops-toolkit && ~/.ops-toolkit/portmap/install.sh
```

### Option A — Auto-select a guaranteed free local port (recommended for ad-hoc sessions)

```bash
REMOTE_HOST="<user>@<remote-host>"   # e.g. botnet@192.168.1.50 or your SSH config alias
REMOTE_PORT="20610"                  # 20610 = lift-lab-dev-ui (or 20600 / 20643)

# 1. Ask portmap for a free local port (checks both registry and OS kernel)
LOCAL_PORT="$(portmap check --port auto --json | python3 -c 'import json,sys; print(json.load(sys.stdin)["port"])')"

# 2. Build the exact SSH tunnel command
TUNNEL_CMD="ssh -N -L ${LOCAL_PORT}:127.0.0.1:${REMOTE_PORT} ${REMOTE_HOST}"

# 3. Claim the local tunnel port BEFORE starting ssh (refuse on collision)
portmap tunnel --app lift-lab-dev-ui-tunnel \
  --local-port "$LOCAL_PORT" \
  --pid $$ \
  --purpose "SSH tunnel to lift-lab dev UI" \
  --command "$TUNNEL_CMD"

# 4. Print URL + tunnel command together and start forwarding (Ctrl-C to stop)
echo "Open: http://127.0.0.1:${LOCAL_PORT}"
echo "Cmd:  ${TUNNEL_CMD}"
trap 'portmap release --app lift-lab-dev-ui-tunnel >/dev/null 2>&1 || true' EXIT INT TERM
$TUNNEL_CMD
```

### Option B — Reserve a fixed local tunnel port (if you reuse the same bookmark every day)

```bash
REMOTE_HOST="<user>@<remote-host>"
LOCAL_PORT="20610"   # verify free first: portmap check --port 20610
REMOTE_PORT="20610"
TUNNEL_CMD="ssh -N -L ${LOCAL_PORT}:127.0.0.1:${REMOTE_PORT} ${REMOTE_HOST}"

# Reserve once with --persistent (stays protected across start/stop cycles)
portmap tunnel --app lift-lab-dev-ui-tunnel \
  --local-port "$LOCAL_PORT" \
  --persistent \
  --purpose "SSH tunnel to lift-lab dev UI" \
  --command "$TUNNEL_CMD"

# Start forwarding (Ctrl-C to stop; later release reverts to reserved)
$TUNNEL_CMD
```

*(Only pass `--unreserve` when permanently removing a `--persistent` tunnel: `portmap release --app lift-lab-dev-ui-tunnel --unreserve`.)*

---

## 3. View & Inspect the App in Your Local Browser

1. Make sure the target service is running on the **remote host** (e.g., `./scripts/dev_ui.sh` for port `20610`).
2. On your **local workstation**, open the URL printed above:
   - Dev UI: `http://127.0.0.1:<LOCAL_PORT>`
   - HTTPS proxy (when forwarding `20643`): `https://127.0.0.1:<LOCAL_PORT>`
3. To verify both viewports and themes during Gate-4 visual checks:
   - Open browser DevTools → Toggle Device Toolbar (`Ctrl+Shift+M` / `Cmd+Shift+M`).
   - Test **Desktop (`1440×900`)** and **Mobile (`390×844`)**.
   - In DevTools Rendering / Emulation, toggle `prefers-color-scheme: light` and `prefers-color-scheme: dark` and confirm zero console errors and zero horizontal scrolling.

---

## 4. Recovering a Dropped Tunnel & Cleanup

- **Inspect active local tunnels:**
  ```bash
  portmap list
  ```
- **Re-run a dropped tunnel without retyping the command:**
  ```bash
  eval "$(portmap get --app lift-lab-dev-ui-tunnel --field tunnel_command)"
  ```
- **Clean up when finished:**
  - Press `Ctrl-C` in the SSH tunnel terminal (the `trap` above releases ephemeral claims automatically).
  - Or release manually:
    ```bash
    portmap release --app lift-lab-dev-ui-tunnel
    ```
  - Reap any dead ephemeral claims from crashed shells:
    ```bash
    portmap doctor
    ```
