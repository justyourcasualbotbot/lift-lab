# Stage 2.1 User Test Checklist: Phone Sync (Hydration and Upload)

- **Stage ID:** `2.1`
- **What this checks:** the two routes the phone uses. `POST /api/v1/sync/hydrate` downloads what a
  workout needs. `POST /api/v1/sync/upload` sends the workouts done offline.
- **How:** plain `curl` commands with JSON against a throwaway server with its own data directory and
  its own port. Your real data is not touched.

---

## Prerequisites & Setup

Run everything from the `lift-lab` repository root. You need Docker, `curl`, `jq`, the `memory-guard`
skill (`~/skills/memory-guard`) and the `cpp23-web` workspace
(`~/ws/ws-workspaces/cpp23-web`, or under `$WS_ROOT`).

### Build and run the automated checks

```bash
MG=~/skills/memory-guard/scripts/memguard
$MG run --need 11G -- ./scripts/build.sh debug
$MG run --need 8G -- ./scripts/test.sh debug
$MG run --need 8G -- ./scripts/test.sh integration
```

**Expected:**
- [ ] The build ends without an error (a warning would be one) and every test passes. "No work to do"
      is fine: it was already built.

### Start a throwaway server (terminal 1)

Leave this running. Port `20699` must be free.

```bash
rm -rf tmp/stage_2_1_data
WS_DOCKER_ARGS="--name lift-lab-stage-2-1 -p 127.0.0.1:20699:20699 -e LIFT_LAB_HOST=0.0.0.0 -e LIFT_LAB_PORT=20699 -e LIFT_LAB_DATA_DIR=/work/tmp/stage_2_1_data" \
  "${WS_ROOT:-$HOME/ws}/ws-workspaces/cpp23-web/run.sh" "./build/debug/lift-lab-server"
```

The server prints little. It is ready when this answers, in terminal 2:

```bash
curl -s --retry 20 --retry-connrefused --retry-delay 1 http://127.0.0.1:20699/health
```

### Helpers (terminal 2)

Paste this once. All later commands use it, in the same terminal.

```bash
BASE=http://127.0.0.1:20699
NOW=$(date +%s%3N)
HOUR=3600000
DAY=86400000

post() { curl -sS -H 'Content-Type: application/json' -d "$2" "$BASE$1"; echo; }
upload() { post /api/v1/sync/upload "$1" | jq -c .; }
hydrate() { post /api/v1/sync/hydrate "${1:-{\}}"; }

# What the phone would show: next day, history per exercise, chest sets.
summary() {
  hydrate | jq '{program: .program.id, next: .nextSplitDayId,
    history: [.exerciseHistory[]? | select(.entries) | {ex: .actualExerciseRefId, n: (.entries | length)}],
    chestSets: [.muscleGroupBalance[] | select(.muscleGroupId == "chest") | .rolling7dEffectiveSets][0]}'
}

# A program with three days: bench, row, squat.  program <id>
program() {
  day() { # <program> <index> <letter> <exercise>
    echo "{\"id\":\"$1-$3\",\"programId\":\"$1\",\"dayIndex\":$2,\"name\":\"Day $3\",\"slots\":[
      {\"id\":\"$1-$3-slot\",\"splitDayId\":\"$1-$3\",\"exerciseRefId\":\"$4\",
       \"structuralType\":\"EXERCISE_STRUCTURAL_TYPE_STANDARD\",\"targetSets\":3,
       \"targetRepSpec\":{\"repRange\":{\"minReps\":6,\"maxReps\":10}},
       \"weightUnit\":\"WEIGHT_UNIT_KG\",\"defaultIntensifier\":\"INTENSIFIER_TYPE_NONE\"}]}"
  }
  post /api/v1/programs "{\"program\":{\"id\":\"$1\",\"name\":\"Program $1\",\"status\":\"PROGRAM_STATUS_ACTIVE\",
    \"historyWindowX\":6,\"createdAt\":{\"epochMs\":\"$NOW\"},\"updatedAt\":{\"epochMs\":\"$NOW\"},
    \"splitDays\":[$(day $1 0 a ex-barbell-bench-press),$(day $1 1 b ex-barbell-bent-over-row),$(day $1 2 c ex-barbell-back-squat)],
    \"activeMesocycle\":{\"id\":\"$1-meso\",\"programId\":\"$1\",\"cycleNumber\":1,
      \"currentPhase\":\"MESOCYCLE_PHASE_INITIAL\",
      \"phaseWeekPlan\":{\"initialWeeks\":2,\"intenseWeeks\":4,\"deloadWeeks\":1,\"benchmarkWeeks\":1},
      \"startDate\":{\"epochMs\":\"$NOW\"}}}}" | jq -c '{saved: .program.id, error: .error.message}'
}

# One workout with one set.  session <id> <program> <day letter> <finish ms> [exercise] [reps]
session() {
  echo "{\"id\":\"$1\",\"mesocycleId\":\"$2-meso\",\"splitDayId\":\"$2-$3\",
    \"phaseTag\":\"MESOCYCLE_PHASE_INITIAL\",\"startedAt\":{\"epochMs\":\"$(($4 - HOUR))\"},
    \"completedAtEpochMs\":\"$4\",\"deviceId\":\"phone\",\"exercises\":[{\"id\":\"$1-ex\",
    \"plannedExerciseRefId\":\"${5:-ex-barbell-bench-press}\",\"actualExerciseRefId\":\"${5:-ex-barbell-bench-press}\",
    \"structuralType\":\"EXERCISE_STRUCTURAL_TYPE_STANDARD\",\"sets\":[{\"id\":\"$1-set\",\"setKind\":\"SET_KIND_WORKING\",
    \"clusters\":[{\"clusterType\":\"SET_CLUSTER_TYPE_PRIMARY\",\"weightKg\":80,\"weightUnit\":\"WEIGHT_UNIT_KG\",
    \"repsCompleted\":${6:-8}}]}]}]}"
}

# A skipped day.  skip <id> <program> <day letter> <created ms> [mode]
skip() {
  echo "{\"id\":\"$1\",\"mesocycleId\":\"$2-meso\",\"plannedSplitDayId\":\"$2-$3\",
    \"occurredDate\":\"$(date +%F)\",\"kind\":\"SCHEDULE_ADJUSTMENT_KIND_SKIPPED_DAY\",
    \"resolutionMode\":\"SCHEDULE_RESOLUTION_MODE_${5:-SKIP_AND_CONTINUE}\",\"createdAt\":{\"epochMs\":\"$4\"}}"
}

# A pinned note.  note <text> <version>
note() {
  echo "{\"id\":\"n1\",\"exerciseRefId\":\"ex-barbell-bench-press\",\"content\":\"$1\",
    \"status\":\"PINNED_NOTE_STATUS_ACTIVE\",\"version\":\"$2\",\"updatedAt\":{\"epochMs\":\"$NOW\"}}"
}
```

---

## Pillar 1: Download, upload, and sending again

### 1.1 A new program

```bash
curl -sS $BASE/health | jq '{status, healthy_systems, degraded_systems}'
program p1
summary
```

**Expected:**
- [ ] `healthy_systems` is `5`, `degraded_systems` is `0`.
- [ ] `{"saved":"p1","error":null}`.
- [ ] `program` is `p1`, `next` is `p1-a`, `history` is empty, `chestSets` is `null` (no sets yet).

### 1.2 Upload a workout, then send the same thing again

The second upload is what the phone does when the first answer got lost.

```bash
FIRST="{\"sessions\":[$(session s1 p1 a $((NOW - 5 * HOUR)))],
  \"metadataDeltas\":{\"pinnedNotes\":[$(note 'Brace first' 2)]}}"
upload "$FIRST"
upload "$FIRST"
summary
```

**Expected:**
- [ ] First upload: the session and the note are `INGEST_ITEM_STATUS_STORED`.
- [ ] Second upload: the session is `INGEST_ITEM_STATUS_ALREADY_STORED`. The note is `STORED` again
      (the same row is written once more).
- [ ] `next` is `p1-b`; bench has `1` history entry, not two; `chestSets` is `1`.

### 1.3 The same ID with other content

```bash
upload "{\"sessions\":[$(session s1 p1 a $((NOW - 5 * HOUR)) ex-barbell-bench-press 12)]}"
hydrate | jq '.exerciseHistory[] | select(.entries) | .entries[0].exercise.sets[0].clusters[0].repsCompleted'
```

**Expected:**
- [ ] `INGEST_ITEM_STATUS_REJECTED` with code `content_conflict`.
- [ ] The stored workout still has `8` reps.

### 1.4 The newest note wins

```bash
upload "{\"metadataDeltas\":{\"pinnedNotes\":[$(note 'Old text' 1)]}}"
hydrate | jq -c '[.pinnedNotes[].content]'
upload "{\"metadataDeltas\":{\"pinnedNotes\":[$(note 'New text' 3)]}}"
hydrate | jq -c '[.pinnedNotes[].content]'
```

**Expected:**
- [ ] The older note is `INGEST_ITEM_STATUS_KEPT_NEWER` and the text stays `Brace first`.
- [ ] The newer note is `STORED` and the text becomes `New text`.

---

## Pillar 2: Next day, skipped days and wrong input

### 2.1 Skipped days

```bash
upload "{\"scheduleAdjustments\":[$(skip k1 p1 b $((NOW - 4 * HOUR)))]}"
summary
upload "{\"scheduleAdjustments\":[$(skip k2 p1 c $((NOW - 3 * HOUR)) SHIFT_SCHEDULE)]}"
summary
```

**Expected:**
- [ ] After skipping day b and continuing, `next` is `p1-c`.
- [ ] After skipping day c and shifting the schedule, `next` stays `p1-c`.
- [ ] No workout was made up: bench history stays `1` and `chestSets` stays `1`.

### 2.2 A phone with a wrong clock

```bash
upload "{\"sessions\":[$(session far p1 c $((NOW + 30 * DAY)))]}"
summary
```

**Expected:**
- [ ] The workout is `STORED`, so nothing is lost. It shows in the history (bench has `2` entries).
- [ ] `next` is still `p1-c` and `chestSets` is still `1`: a date more than 24 hours ahead does not
      count.

### 2.3 An exercise the server does not know

```bash
upload "{\"sessions\":[$(session bad p1 a $((NOW - HOUR)) ex-made-up),$(session good p1 a $((NOW - HOUR)))]}"
summary
```

**Expected:**
- [ ] First item `REJECTED` with code `validation_failed`, second item `STORED`.
- [ ] `summary` still works.

### 2.4 A late upload for a deleted program

```bash
program gone
post /api/v1/programs/gone/delete '{"version":1}'
upload "{\"sessions\":[$(session late gone a $((NOW - HOUR))),$(session live p1 b $((NOW - HOUR / 2)) ex-barbell-bent-over-row)],
  \"scheduleAdjustments\":[$(skip late-skip gone a $NOW)]}"
```

**Expected:**
- [ ] The delete returns `"programId":"gone"`.
- [ ] `late` and `late-skip` are `REJECTED` with code `mesocycle_not_found`.
- [ ] `live`, in the same request, is `STORED`.

### 2.5 Refused requests

```bash
curl -sS -o /dev/null -w '%{http_code}\n' $BASE/api/v1/sync/hydrate
curl -sS -o /dev/null -w '%{http_code}\n' $BASE/api/v1/sync/upload
curl -sS -w ' %{http_code}\n' -H 'Content-Type: application/json' -d '{"userId":"somebody-else"}' \
  $BASE/api/v1/sync/upload
MANY=$(seq 1 21 | sed 's/.*/{"id":"m&"}/' | paste -sd,)
curl -sS -w ' %{http_code}\n' -H 'Content-Type: application/json' -d "{\"sessions\":[$MANY]}" \
  $BASE/api/v1/sync/upload
```

**Expected:**
- [ ] `405` and `405`.
- [ ] An error with `ERROR_CODE_PERMISSION_DENIED` and `403`.
- [ ] An error naming "at most 20 sessions" and `400`.

### 2.6 A missed lift

A set with 0 reps is a missed lift: kept, but not counted. Reps that were not sent are a mistake.

```bash
summary
upload "{\"sessions\":[$(session miss p1 a $((NOW - HOUR / 6)) ex-barbell-bench-press 0)]}"
summary
NOREPS=$(session noreps p1 a $((NOW - HOUR / 12)) | jq -c 'del(.. | .repsCompleted?)')
upload "{\"sessions\":[$NOREPS]}"
```

**Expected:**
- [ ] The workout with 0 reps is `STORED`. Bench has one more history entry, and `chestSets` does
      not change.
- [ ] It still counts as the last workout: `next` goes from `p1-c` to `p1-b`.
- [ ] The workout without reps is `REJECTED` with code `validation_failed`, and the message names
      `reps_completed`.

---

## Pillar 3: Size and speed

The integration test builds 20 weeks of a 5-day program with 7 exercises a day and measures it.

```bash
~/skills/memory-guard/scripts/memguard run --need 8G -- \
  ./scripts/test.sh debug -R "bundle size" -V | grep '\[measure\]'
```

**Expected:**
- [ ] Upload of 20 full workouts finishes well under `2000 ms`.
- [ ] Download with 6 entries per exercise is under `256000` bytes (250 KB) and `1000 ms`.
- [ ] Download with 20 entries per exercise is at most `524288` bytes (512 KB); the line
      also says that not all 700 history entries were sent. (That the oldest go first is checked by
      the test "Sync trimming drops the oldest history first".)

---

## Cleanup

Stop the server with `Ctrl+C` in terminal 1 (or `docker stop lift-lab-stage-2-1`), then:

```bash
rm -rf tmp/stage_2_1_data
```

---

## Sign-off Evidence

- [ ] Setup: build and tests green.
- [ ] Pillar 1: stored, already stored, content conflict and newest-wins behave as described.
- [ ] Pillar 2: skipped days, wrong clock, unknown exercise, deleted program, refused requests and missed lifts.
- [ ] Pillar 3: size and speed within the limits.
