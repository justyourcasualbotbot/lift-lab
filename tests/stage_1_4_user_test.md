# Stage `1.4` User-Test Checklist (hand test)

- **Stage:** `1.4` — Pre-Phase-2 audit remediation: LAN HTTPS, offline app and updates, data integrity, and the program builder and registry fixes.
- **Who:** the lead, by hand, on one computer and one real phone on the same network.
- **Precondition:** Stage `1.4` Gates 1–3 passed on `dev`. This list does not repeat the automated suites.

Run every command from the `lift-lab` project root (the folder with `CMakeLists.txt`). The **computer** is the machine that runs the app. **`192.168.1.50` is only an example:** use the address that Setup step 2 prints instead, everywhere in this list.

---

## Setup

1. Build the runtime image:
   ```bash
   ~/skills/memory-guard/scripts/memguard run --need 11G -- docker build --resource memory=11g --build-arg CMAKE_BUILD_PARALLEL_LEVEL=4 -f deploy/Dockerfile.runtime -t lift-lab-runtime:latest .
   ```
2. Set the address. Skip this if `deploy/.env` already holds it.
   ```bash
   echo "LIFT_LAB_LAN_HOST=$(ip route get 1.1.1.1 | grep -oP 'src \K\S+')" > deploy/.env
   cat deploy/.env
   ```
   **Expected:** this computer's own LAN address, for example `LIFT_LAB_LAN_HOST=192.168.1.50`.
3. Start:
   ```bash
   ./scripts/portmap.sh claim --app lift-lab-https --port 20643
   docker compose -f deploy/compose.yaml up -d --no-build
   ```
4. Export the certificate authority and check it:
   ```bash
   docker cp lift-lab-caddy:/data/caddy/pki/authorities/local/root.crt ./lift-lab-root.crt
   LAN_HOST=$(sed -n 's/^LIFT_LAB_LAN_HOST=//p' deploy/.env)
   curl --cacert lift-lab-root.crt "https://$LAN_HOST:20643/health"
   ```
   **Expected:** JSON with `"status":"ok"` and `"healthy_systems":4`. No certificate error.

---

## 1. HTTPS on a real phone

1. [ ] Open `https://192.168.1.50:20643` on the phone **before** trusting anything.
   **Expected:** the browser warns that the certificate is not trusted. Do not continue past the warning.
2. [ ] Put `lift-lab-root.crt` on the phone and install it: follow [Set Up a Phone](../README.md#set-up-a-phone) in `README.md`. It has every step for iPhone and Android. The file comes from your computer, not from GitHub.
   **Expected:** the certificate is installed and its fingerprint matches the one shown on the computer.
3. [ ] Close the tab and open `https://192.168.1.50:20643` again.
   **Expected:** no warning. Within a few seconds the header shows **Online • Offline Ready**.
4. [ ] Optional: add the app to the Home Screen and open it from there.
   **Expected:** it opens without the browser's address bar.

## 2. Offline use

1. [ ] On the phone, online: tap **Plans** → **+ New Program**. Enter the name `Offline check`, tap **+ Add Split Day**, choose a **Muscle Group** and an **Exercise**, tap **Save Program**, then **Open Saved Program →**.
2. [ ] Tap **Lifts** and wait for the list. Tap **Plans** and wait for the list.
3. [ ] Switch on **airplane mode**. Reload the page.
   **Expected:** the app loads. The header shows **Offline • No network** with a red dot.
4. [ ] Tap **Lifts**.
   **Expected:** badge **Cached Snapshot**, and the exercises are listed.
5. [ ] Tap **Plans**.
   **Expected:** badge **Cached Snapshot**, and `Offline check` is listed.
6. [ ] Tap **Open Builder** on `Offline check`.
   **Expected:** badge **Cached Snapshot**; the notice "This is a saved copy from this device. You can read it, but not change it."; the line "Cached exercise list. It is a saved copy and may be out of date."; **Save Changes** and **Advance to Intense** are greyed out, each with its reason written beside or under it.
7. [ ] Tap **Try again**.
   **Expected:** "The server could not be reached." The program stays on screen.
8. [ ] Switch airplane mode off and wait for the Wi-Fi.
   **Expected:** within about 10 seconds, without a tap, the header says **Online**, the cached badge and notice disappear, and **Save Changes** can be tapped.
9. [ ] Switch Wi-Fi off and leave mobile data on.
   **Expected:** within about half a minute the header shows **Offline • Not connected to server** with a red dot. Switch Wi-Fi on again: it returns to **Online** by itself.

## 3. Update banner

Use the phone's **browser** (not the Home Screen app), because this needs two tabs.

**A. Nothing unsaved**

1. [ ] With the app open on the phone, run on the computer (this makes a different build):
   ```bash
   printf '\n' >> ui/public/manifest.webmanifest
   ~/skills/memory-guard/scripts/memguard run --need 11G -- docker build --resource memory=11g --build-arg CMAKE_BUILD_PARALLEL_LEVEL=4 -f deploy/Dockerfile.runtime -t lift-lab-runtime:latest .
   docker compose -f deploy/compose.yaml up -d --no-build
   ```
2. [ ] Reload the page on the phone.
   **Expected:** a banner under the header: **Update ready.** with **Update now**. The page does not reload by itself.
3. [ ] Tap **Update now**.
   **Expected:** one reload, and the banner is gone.

**B. With unsaved changes**

4. [ ] Tap **Plans** → **+ New Program** and type a name. Do **not** save.
5. [ ] Put the original build back:
   ```bash
   truncate -s -1 ui/public/manifest.webmanifest
   git diff --stat ui/public/manifest.webmanifest   # must print nothing
   ~/skills/memory-guard/scripts/memguard run --need 11G -- docker build --resource memory=11g --build-arg CMAKE_BUILD_PARALLEL_LEVEL=4 -f deploy/Dockerfile.runtime -t lift-lab-runtime:latest .
   docker compose -f deploy/compose.yaml up -d --no-build
   ```
6. [ ] On the phone, open the app in a **second tab** (this makes the browser look for the new build). Go back to the first tab.
   **Expected:** **Update ready.** and your typed name is still there.
7. [ ] Tap **Update now**.
   **Expected:** "You have unsaved changes. Reloading now discards them." with **Keep editing** and **Discard and reload**. Nothing has reloaded.
8. [ ] Tap **Keep editing**.
   **Expected:** the name is still there.
9. [ ] Tap **Update now** → **Discard and reload**.
   **Expected:** one reload, and **no** second warning from the browser. The draft is gone. Close the second tab.

## 4. Builder and registry fixes

Do these on the computer, at `https://192.168.1.50:20643` (or `./scripts/dev_server.sh` and `http://127.0.0.1:20600`). Set the header unit button to **KG**.

### Numbers

1. [ ] **Programs** → **+ New Program**. Click in **Intense weeks**, select all, type `9`.
   **Expected:** it shows `9`. It does not jump back to `4`.
2. [ ] Name the program `Fixes`, click **+ Add Split Day**, choose **Quadriceps** and **Barbell Back Squat**. In **Min Reps** (shows `6`), press Backspace, then type `8`.
   **Expected:** Min Reps shows `8` (not `18`). Max Reps stays `10`.
3. [ ] Type `25` in **Working Sets** and press Enter.
   **Expected:** nothing is saved; you leave the field; red border and "Enter a whole number from 1 to 20." Click in the field again: one blue border, and the message stays.
4. [ ] Set Min Reps to `12` and click **Save Program**.
   **Expected:** nothing is saved. A "There is a problem" box lists both errors. The cursor is in the first wrong field. Clicking a line in the box jumps to its field.
5. [ ] Set Working Sets `3`, Min Reps `8`. Click **Save Program**.
   **Expected:** "Saved: Fixes".

### Leaving with unsaved changes

6. [ ] **Open Saved Program →**. Change the **Program Name**.
   **Expected:** **Advance to Intense** is greyed out, with "Save or discard your changes before you advance."
7. [ ] Click **Registry** in the top bar.
   **Expected:** a box "Discard unsaved changes?". Press **Esc**: you stay, and your text is there.
8. [ ] Press the browser's **Back** button, then **Keep editing**.
   **Expected:** the same box; you stay.
9. [ ] Press **F5** (reload).
   **Expected:** the browser's own "leave site?" warning. Cancel it.
   *(iPhone and iPad Safari show no warning on reload or tab close. That is a Safari limit.)*
10. [ ] Put the name back exactly as it was.
    **Expected:** **Advance to Intense** can be clicked again, and leaving asks nothing.
11. [ ] **Programs** → **+ New Program**, type a name, click **Hide Program Builder**.
    **Expected:** the box appears. **Discard changes** closes the builder.
12. [ ] **Registry** → **+ New Custom Exercise**, type a name, click **Hide Custom Form**.
    **Expected:** the same box.

### No setup profile

13. [ ] **Registry**, search `Barbell Back Squat`, open **Setup & Notes**. Enter **Profile Name** `Home rack`, tick **Set as default setup profile**, click **Save Setup Profile**.
14. [ ] **Programs** → `Fixes` → **Open Builder**. Click **Setup profile ▾**, choose **Home rack**, click **Save Changes**, then **Open Saved Program →**.
    **Expected:** the slot says **Setup: Home rack**.
15. [ ] Click **Setup profile ▾**, choose **No setup profile**, click **Save Changes**, then **Open Saved Program →**.
    **Expected:** the slot says **Setup: No setup profile**. The default does not come back.

### Archive, restore and delete

16. [ ] **Registry**: click **Archive** on any exercise, then tick **Show archived** and click **Restore**.
    **Expected:** it is hidden while archived (with the box unticked) and returns after Restore.
17. [ ] **Programs**: make a program named `Old`. On its card click **Archive**, then tick **Show archived** and click **Restore**.
    **Expected:** it is hidden while archived and returns after Restore.
18. [ ] Archive `Old` again and click **Delete**.
    **Expected:** a box asks first. **Keep it** changes nothing; **Delete program** removes it for good. Delete is only offered for archived programs.

## 5. Two-tab conflict

1. [ ] Open `Fixes` in **two tabs** (or on the computer and the phone).
2. [ ] Tab 1: add ` one` to the name and click **Save Changes**.
   **Expected:** you are back on the programs page, with "Saved: Fixes one".
3. [ ] Tab 2: add ` two` to the name and click **Save Changes**.
   **Expected:** "Program changed elsewhere … your save was not applied. Your changes are still on this screen." The name still ends in `two`.
4. [ ] Tab 2: click **Load latest** → **Keep my changes**.
   **Expected:** nothing changes.
5. [ ] Tab 2: click **Load latest** → **Load latest**.
   **Expected:** the name ends in `one`. Saving works again.
6. [ ] **Setup profile in two tabs.** Open **Registry** → `Barbell Back Squat` → **Setup & Notes** in both tabs and click **Edit** on `Home rack` in both. Tab 1: change the name to `Home rack 1`, **Update Setup Profile**. Tab 2: change the name to `Home rack 2`, **Update Setup Profile**.
   **Expected:** tab 2 asks "This profile was changed somewhere else" and names `Home rack 1`. **Do not save** keeps `Home rack 1`. Saving again with **Replace it** stores `Home rack 2`.

## 6. Full mesocycle into cycle 2

1. [ ] Open `Fixes`. Click **Advance to Intense**, then **Advance to Deload**, then **Advance to Benchmark**.
   **Expected:** the phase badge follows each click.
2. [ ] Click **Advance to Initial**.
   **Expected:** "Cycle 1 finished. Cycle 2 started in the Initial phase." The badge reads **Cycle 2**.
3. [ ] Look under **Cycles**, then reload.
   **Expected:** Cycle 1 with a start and end date and its week plan; Cycle 2 marked **Current** with a start date. Both are still there after the reload.

## 7. Supersets

1. [ ] In `Fixes`, set the first exercise's **Structure** to **Superset**.
   **Expected:** group `A` and a grey hint "A superset needs 2 or more exercises…". No red yet.
2. [ ] Click **Save Changes**.
   **Expected:** not saved; the hint turns into a red error on **Superset Group ID**.
3. [ ] Click **+ Add Exercise Slot**, pick an exercise, set it to **Superset**.
   **Expected:** it also gets `A`; both show **Superset A · Paired (2)**; the error is gone.
4. [ ] Add a third exercise, pick it, leave it **Standard**, and click its **↑** arrow once.
   **Expected:** it jumps over the whole superset to the top. It never lands between the two. The numbers read **#1**, **#2.1**, **#2.2**.
5. [ ] Look at the arrows of the superset: only **#2.1** has **↑** and only **#2.2** has **↓**. Click **↑** on **#2.1**.
   **Expected:** both move up together and become **#1.1** and **#1.2**. On **#1.2**, set **Order in Superset** to **1.1**: the two swap places. Click **Save Changes**, then **Open Saved Program →**: the pair and the order are kept.
6. [ ] Set the third exercise's **Structure** to **Giant Set**.
   **Expected:** **Rep Target Mode** changes to **Total Rep Pool**. Changing back to **Standard** brings the rep range back.

## 8. kg and lb

1. [ ] Unit **KG**: set the first exercise's **Starting Weight** to `100`, **Save Changes**, then open the program again.
2. [ ] Click the unit button to **LB**.
   **Expected:** the field reads `220.46`, the label says `(lb)`, and **Advance** stays available (switching units is not a change).
3. [ ] Click back to **KG**.
   **Expected:** exactly `100`.
4. [ ] Switch to **LB**, type `225`, **Save Changes**, open the program again, then switch to **KG**.
   **Expected:** `225` in LB and `102.058` in KG.
5. [ ] In **LB**, type `4410`.
   **Expected:** after Tab, "Enter a weight from 0 to 4409.24 lb, or leave it empty." Then click **Discard changes** and confirm with **Discard changes**.
6. [ ] In **LB**, add a warm-up with weight `45`, save, open the program again, switch to **KG**.
   **Expected:** `20.412`.

## 9. Seed file edits do not stop the server

This uses a throw-away container and volume. Your app and its data are not touched.

```bash
mkdir -p ~/lift-lab-seed-test
sed -e 's/"Barbell Back Squat"/"Barbell Back Squat EDITED"/' -e 's/"name": "Calves"/"name": "Calves EDITED"/' config/master_exercises_seed.json > ~/lift-lab-seed-test/seed.json
chmod 644 ~/lift-lab-seed-test/seed.json

# First start with the real seed file fills the database.
docker run -d --memory 512m --name ll-seed -p 127.0.0.1:18080:8080 -v ll_seed_data:/var/lib/lift-lab lift-lab-runtime:latest
sleep 2; docker rm -f ll-seed

# Second start with the edited seed file.
docker run -d --memory 512m --name ll-seed -p 127.0.0.1:18080:8080 -v ll_seed_data:/var/lib/lift-lab -v "$HOME/lift-lab-seed-test/seed.json:/app/config/master_exercises_seed.json:ro" lift-lab-runtime:latest
sleep 2
docker logs ll-seed
curl -fsS http://127.0.0.1:18080/health
curl -fsS -H 'Accept: application/json' http://127.0.0.1:18080/api/v1/registry/exercises | grep -o 'Barbell Back Squat[^"]*'
curl -fsS -H 'Accept: application/json' http://127.0.0.1:18080/api/v1/registry/muscle-groups | grep -o 'Calves[^"]*'
```

1. [ ] **Expected:**
   - the log has `catalog_program: seed entry for master exercise 'ex-barbell-back-squat' differs from the stored append-only row; keeping the stored row`;
   - `/health` is `ok` with 4 healthy systems;
   - the exercise is still `Barbell Back Squat` (stored row kept);
   - the muscle group is now `Calves EDITED` (muscle groups follow the seed).

Clean up:

```bash
docker rm -f ll-seed && docker volume rm ll_seed_data && rm -r ~/lift-lab-seed-test
```

## 10. Phone layout

1. [ ] On the phone, open **Plans**, a program, and **Lifts** with one **Setup & Notes** open, in both the light and dark theme.
   **Expected:** no sideways scrolling; buttons are easy to tap, with **Save** and **Try again** on the right; greyed-out buttons are clearly darker than the others; tapping a field does not zoom the page.

---

## Stop

```bash
docker compose -f deploy/compose.yaml down
./scripts/portmap.sh release --app lift-lab-https --port 20643
rm lift-lab-root.crt
```

Remove the certificate authority from the phone if you stop using the app.

## Sign-off

- [ ] 1 HTTPS on a phone
- [ ] 2 Offline use
- [ ] 3 Update banner
- [ ] 4 Builder and registry fixes
- [ ] 5 Two-tab conflict
- [ ] 6 Cycle 2
- [ ] 7 Supersets
- [ ] 8 kg and lb
- [ ] 9 Seed file
- [ ] 10 Phone layout
- [ ] Lead confirmation before Phase 2
