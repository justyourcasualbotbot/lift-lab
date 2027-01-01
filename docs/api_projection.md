# API Schema Projection (`liftlab` Protobuf Wire Contract)

> **Auto-generated — DO NOT HAND-EDIT.**
> Regenerate via `./scripts/gen_proto.sh` from `schemas/proto/*.proto`.

## Schema & Generated Artifact Map

| Schema File | Package | Syntax | C++ Header (`generated/cpp/`) | TypeScript Module (`ui/src/generated/proto/`) |
| :--- | :--- | :--- | :--- | :--- |
| `schemas/proto/catalog_api.proto` | `liftlab.v1` | `proto3` | `generated/cpp/catalog_api.pb.h` | `ui/src/generated/proto/catalog_api_pb.ts` |
| `schemas/proto/common.proto` | `liftlab.v1` | `proto3` | `generated/cpp/common.pb.h` | `ui/src/generated/proto/common_pb.ts` |
| `schemas/proto/domain.proto` | `liftlab.v1` | `proto3` | `generated/cpp/domain.pb.h` | `ui/src/generated/proto/domain_pb.ts` |
| `schemas/proto/sync_api.proto` | `liftlab.v1` | `proto3` | `generated/cpp/sync_api.pb.h` | `ui/src/generated/proto/sync_api_pb.ts` |

---

## `schemas/proto/catalog_api.proto` (`liftlab.v1`)

- **Imports:** `common.proto`, `domain.proto`

### Messages

#### Message `liftlab.v1.AdvanceMesocyclePhaseRequest`

Request to transition an active mesocycle to the next periodization phase.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `user_id` | `userId` | `string` | singular | — |
| `2` | `program_id` | `programId` | `string` | singular | — |
| `3` | `mesocycle_id` | `mesocycleId` | `string` | singular | — |
| `4` | `next_phase` | `nextPhase` | `liftlab.v1.MesocyclePhase` | singular | — |

#### Message `liftlab.v1.AdvanceMesocyclePhaseResponse`

Response returning the updated mesocycle after phase transition.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `mesocycle` | `mesocycle` | `liftlab.v1.Mesocycle` | singular | — |
| `2` | `program_version` | `programVersion` | `int64` | singular | Program version after the advance; the next program save must send it. |

#### Message `liftlab.v1.AppendMasterExerciseRequest`

Request to append a new immutable exercise to the global master registry.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `exercise` | `exercise` | `liftlab.v1.MasterExercise` | singular | — |

#### Message `liftlab.v1.AppendMasterExerciseResponse`

Response returning the newly appended global master exercise.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `exercise` | `exercise` | `liftlab.v1.MasterExercise` | singular | — |

#### Message `liftlab.v1.CatalogApiErrorResponse`

Structured catalog API error envelope combining a top-level error with field-level violations.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `error` | `error` | `liftlab.v1.ErrorPayload` | singular | — |
| `2` | `field_errors` | `fieldErrors` | `liftlab.v1.FieldValidationError` | repeated | — |

#### Message `liftlab.v1.CreateOrUpdateProgramRequest`

Request to create or update a user-owned training program.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `program` | `program` | `liftlab.v1.Program` | singular | — |

#### Message `liftlab.v1.CreateOrUpdateProgramResponse`

Response returning the persisted training program and its planned rolling muscle group balance.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `program` | `program` | `liftlab.v1.Program` | singular | — |
| `2` | `planned_balance` | `plannedBalance` | `liftlab.v1.MuscleGroupBalanceState` | repeated | — |
| `3` | `mesocycles` | `mesocycles` | `liftlab.v1.Mesocycle` | repeated | Every mesocycle of the program, ascending cycle_number. |

#### Message `liftlab.v1.DeleteProgramRequest`

Request to permanently delete a training program that has no logged workouts.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `user_id` | `userId` | `string` | singular | — |
| `2` | `program_id` | `programId` | `string` | singular | — |
| `3` | `version` | `version` | `int64` | singular | The stored version the user saw; a mismatch is a version conflict. |

#### Message `liftlab.v1.DeleteProgramResponse`

Response naming the deleted training program.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `program_id` | `programId` | `string` | singular | — |

#### Message `liftlab.v1.DismissPinnedNoteRequest`

Request to dismiss an active user-scoped pinned exercise note.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `user_id` | `userId` | `string` | singular | — |
| `2` | `note_id` | `noteId` | `string` | singular | — |

#### Message `liftlab.v1.DismissPinnedNoteResponse`

Response returning the dismissed pinned exercise note.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `note` | `note` | `liftlab.v1.PinnedNote` | singular | — |

#### Message `liftlab.v1.FieldValidationError`

Field-level domain validation error identifying an offending path and reason.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `field_path` | `fieldPath` | `string` | singular | — |
| `2` | `code` | `code` | `string` | singular | — |
| `3` | `message` | `message` | `string` | singular | — |

#### Message `liftlab.v1.GetProgramRequest`

Request to fetch a single training program with its computed planned muscle balance.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `user_id` | `userId` | `string` | singular | — |
| `2` | `program_id` | `programId` | `string` | singular | — |

#### Message `liftlab.v1.GetProgramResponse`

Response returning a training program and its planned rolling muscle group balance.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `program` | `program` | `liftlab.v1.Program` | singular | — |
| `2` | `planned_balance` | `plannedBalance` | `liftlab.v1.MuscleGroupBalanceState` | repeated | — |
| `3` | `mesocycles` | `mesocycles` | `liftlab.v1.Mesocycle` | repeated | Every mesocycle of the program, ascending cycle_number. |

#### Message `liftlab.v1.ListExercisesRequest`

Request to list the exercise catalog and user-scoped overlays, equipment profiles, and pinned notes.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `user_id` | `userId` | `string` | singular | — |
| `2` | `muscle_group_id` | `muscleGroupId` | `string` | optional | — |
| `3` | `include_archived` | `includeArchived` | `bool` | singular | — |
| `4` | `search_query` | `searchQuery` | `string` | optional | — |

#### Message `liftlab.v1.ListExercisesResponse`

Response containing the global master exercises merged with user-scoped catalog state.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `master_exercises` | `masterExercises` | `liftlab.v1.MasterExercise` | repeated | — |
| `2` | `overlays` | `overlays` | `liftlab.v1.UserExerciseOverlay` | repeated | — |
| `3` | `equipment_profiles` | `equipmentProfiles` | `liftlab.v1.EquipmentSetupProfile` | repeated | — |
| `4` | `pinned_notes` | `pinnedNotes` | `liftlab.v1.PinnedNote` | repeated | — |

#### Message `liftlab.v1.ListMuscleGroupsRequest`

Request to list all global muscle group definitions.

_No fields._

#### Message `liftlab.v1.ListMuscleGroupsResponse`

Response containing all global muscle group definitions.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `muscle_groups` | `muscleGroups` | `liftlab.v1.MuscleGroup` | repeated | — |

#### Message `liftlab.v1.ListProgramsRequest`

Request to list training programs owned by a user.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `user_id` | `userId` | `string` | singular | — |
| `2` | `include_archived` | `includeArchived` | `bool` | singular | — |

#### Message `liftlab.v1.ListProgramsResponse`

Response containing the matching user-owned training programs.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `programs` | `programs` | `liftlab.v1.Program` | repeated | — |

#### Message `liftlab.v1.PreviewProgramBalanceRequest`

Request to compute planned muscle group balance without persisting a program.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `program` | `program` | `liftlab.v1.Program` | singular | — |

#### Message `liftlab.v1.PreviewProgramBalanceResponse`

Response returning computed planned rolling muscle group balance for a draft program.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `planned_balance` | `plannedBalance` | `liftlab.v1.MuscleGroupBalanceState` | repeated | — |

#### Message `liftlab.v1.SaveEquipmentSetupProfileRequest`

Request to create or update a user-scoped equipment setup profile.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `profile` | `profile` | `liftlab.v1.EquipmentSetupProfile` | singular | — |

#### Message `liftlab.v1.SaveEquipmentSetupProfileResponse`

Response returning the persisted equipment setup profile.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `profile` | `profile` | `liftlab.v1.EquipmentSetupProfile` | singular | — |
| `2` | `kept_newer` | `keptNewer` | `bool` | singular | True when the stored row was newer: the request was not applied and the stored row is returned. |

#### Message `liftlab.v1.UpsertPinnedNoteRequest`

Request to create or update a user-scoped pinned exercise note.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `note` | `note` | `liftlab.v1.PinnedNote` | singular | — |

#### Message `liftlab.v1.UpsertPinnedNoteResponse`

Response returning the persisted pinned exercise note.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `note` | `note` | `liftlab.v1.PinnedNote` | singular | — |
| `2` | `kept_newer` | `keptNewer` | `bool` | singular | True when the stored row was newer: the request was not applied and the stored row is returned. |

#### Message `liftlab.v1.UpsertUserExerciseOverlayRequest`

Request to create or update a user-scoped exercise overlay.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `overlay` | `overlay` | `liftlab.v1.UserExerciseOverlay` | singular | — |

#### Message `liftlab.v1.UpsertUserExerciseOverlayResponse`

Response returning the persisted user-scoped exercise overlay.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `overlay` | `overlay` | `liftlab.v1.UserExerciseOverlay` | singular | — |
| `2` | `kept_newer` | `keptNewer` | `bool` | singular | True when the stored row was newer: the request was not applied and the stored row is returned. |

---

## `schemas/proto/common.proto` (`liftlab.v1`)

### Enums

#### Enum `liftlab.v1.ErrorCode`

Machine-readable error codes shared across HTTP and WebSocket responses.

| Value | Number | Description |
| :--- | ---: | :--- |
| `ERROR_CODE_UNSPECIFIED` | `0` | — |
| `ERROR_CODE_INVALID_ARGUMENT` | `1` | — |
| `ERROR_CODE_NOT_FOUND` | `2` | — |
| `ERROR_CODE_ALREADY_EXISTS` | `3` | — |
| `ERROR_CODE_CONFLICT` | `4` | — |
| `ERROR_CODE_UNAUTHENTICATED` | `5` | — |
| `ERROR_CODE_PERMISSION_DENIED` | `6` | — |
| `ERROR_CODE_PRECONDITION_FAILED` | `7` | — |
| `ERROR_CODE_RATE_LIMITED` | `8` | — |
| `ERROR_CODE_INTERNAL` | `9` | — |
| `ERROR_CODE_UNAVAILABLE` | `10` | — |

#### Enum `liftlab.v1.HealthStatus`

Coarse operational health state of a service or dependency.

| Value | Number | Description |
| :--- | ---: | :--- |
| `HEALTH_STATUS_UNSPECIFIED` | `0` | — |
| `HEALTH_STATUS_OK` | `1` | — |
| `HEALTH_STATUS_DEGRADED` | `2` | — |
| `HEALTH_STATUS_UNAVAILABLE` | `3` | — |

#### Enum `liftlab.v1.WeightUnit`

Mass display and input unit. Canonical storage and computation always use kilograms.

| Value | Number | Description |
| :--- | ---: | :--- |
| `WEIGHT_UNIT_UNSPECIFIED` | `0` | — |
| `WEIGHT_UNIT_KG` | `1` | — |
| `WEIGHT_UNIT_LB` | `2` | — |

### Messages

#### Message `liftlab.v1.ErrorPayload`

Structured error envelope returned by backend endpoints.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `code` | `code` | `liftlab.v1.ErrorCode` | singular | — |
| `2` | `message` | `message` | `string` | singular | — |
| `3` | `request_id` | `requestId` | `string` | singular | — |
| `4` | `details` | `details` | `map<string, string>` | map | — |

#### Message `liftlab.v1.ServiceHealth`

Health check response payload for service liveness and readiness probes.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `status` | `status` | `liftlab.v1.HealthStatus` | singular | — |
| `2` | `service` | `service` | `string` | singular | — |
| `3` | `version` | `version` | `string` | singular | — |
| `4` | `checked_at` | `checkedAt` | `liftlab.v1.TimestampMs` | singular | — |
| `5` | `detail` | `detail` | `string` | singular | — |

#### Message `liftlab.v1.TimestampMs`

UTC wall-clock timestamp in milliseconds since the Unix epoch.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `epoch_ms` | `epochMs` | `int64` | singular | — |

#### Message `liftlab.v1.Uuid`

Canonical lowercase UUID string wrapper (RFC 9562).

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `value` | `value` | `string` | singular | — |

---

## `schemas/proto/domain.proto` (`liftlab.v1`)

- **Imports:** `common.proto`

### Enums

#### Enum `liftlab.v1.EquipmentCategory`

Broad equipment modality used to execute an exercise.

| Value | Number | Description |
| :--- | ---: | :--- |
| `EQUIPMENT_CATEGORY_UNSPECIFIED` | `0` | — |
| `EQUIPMENT_CATEGORY_BARBELL` | `1` | — |
| `EQUIPMENT_CATEGORY_DUMBBELL` | `2` | — |
| `EQUIPMENT_CATEGORY_CABLE` | `3` | — |
| `EQUIPMENT_CATEGORY_MACHINE` | `4` | — |
| `EQUIPMENT_CATEGORY_BODYWEIGHT` | `5` | — |
| `EQUIPMENT_CATEGORY_SMITH_MACHINE` | `6` | — |
| `EQUIPMENT_CATEGORY_KETTLEBELL` | `7` | — |
| `EQUIPMENT_CATEGORY_BAND` | `8` | — |
| `EQUIPMENT_CATEGORY_SPECIALTY` | `9` | — |

#### Enum `liftlab.v1.ExerciseStructuralType`

Execution structure governing how sets of an exercise slot are organized.

| Value | Number | Description |
| :--- | ---: | :--- |
| `EXERCISE_STRUCTURAL_TYPE_UNSPECIFIED` | `0` | — |
| `EXERCISE_STRUCTURAL_TYPE_STANDARD` | `1` | — |
| `EXERCISE_STRUCTURAL_TYPE_GIANT_SET` | `2` | — |
| `EXERCISE_STRUCTURAL_TYPE_MYOREP_MATCH` | `3` | — |
| `EXERCISE_STRUCTURAL_TYPE_SUPERSET` | `4` | — |

#### Enum `liftlab.v1.IntensifierType`

Default set-level intensification technique applied to working sets.

| Value | Number | Description |
| :--- | ---: | :--- |
| `INTENSIFIER_TYPE_UNSPECIFIED` | `0` | — |
| `INTENSIFIER_TYPE_NONE` | `1` | — |
| `INTENSIFIER_TYPE_DROPSET` | `2` | — |
| `INTENSIFIER_TYPE_MYOREP` | `3` | — |
| `INTENSIFIER_TYPE_LONG_LENGTH_PARTIALS` | `4` | — |

#### Enum `liftlab.v1.JointFlag`

Post-exercise joint comfort feedback.

| Value | Number | Description |
| :--- | ---: | :--- |
| `JOINT_FLAG_UNSPECIFIED` | `0` | — |
| `JOINT_FLAG_OK` | `1` | — |
| `JOINT_FLAG_TIGHT` | `2` | — |
| `JOINT_FLAG_PAIN` | `3` | — |

#### Enum `liftlab.v1.MesocyclePhase`

Periodization phase within a mesocycle.

| Value | Number | Description |
| :--- | ---: | :--- |
| `MESOCYCLE_PHASE_UNSPECIFIED` | `0` | — |
| `MESOCYCLE_PHASE_INITIAL` | `1` | — |
| `MESOCYCLE_PHASE_INTENSE` | `2` | — |
| `MESOCYCLE_PHASE_DELOAD` | `3` | — |
| `MESOCYCLE_PHASE_BENCHMARK` | `4` | — |

#### Enum `liftlab.v1.MovementPattern`

Primary biomechanical movement classification for an exercise.

| Value | Number | Description |
| :--- | ---: | :--- |
| `MOVEMENT_PATTERN_UNSPECIFIED` | `0` | — |
| `MOVEMENT_PATTERN_HORIZONTAL_PUSH` | `1` | — |
| `MOVEMENT_PATTERN_VERTICAL_PUSH` | `2` | — |
| `MOVEMENT_PATTERN_HORIZONTAL_PULL` | `3` | — |
| `MOVEMENT_PATTERN_VERTICAL_PULL` | `4` | — |
| `MOVEMENT_PATTERN_SQUAT` | `5` | — |
| `MOVEMENT_PATTERN_HINGE` | `6` | — |
| `MOVEMENT_PATTERN_LUNGE` | `7` | — |
| `MOVEMENT_PATTERN_ISOLATION` | `8` | — |
| `MOVEMENT_PATTERN_CARRY` | `9` | — |
| `MOVEMENT_PATTERN_CORE` | `10` | — |

#### Enum `liftlab.v1.MuscleGuardrailStatus`

Volume and recovery guardrail classification for a muscle group.

| Value | Number | Description |
| :--- | ---: | :--- |
| `MUSCLE_GUARDRAIL_STATUS_UNSPECIFIED` | `0` | — |
| `MUSCLE_GUARDRAIL_STATUS_UNDER_TRAINED` | `1` | — |
| `MUSCLE_GUARDRAIL_STATUS_OPTIMAL` | `2` | — |
| `MUSCLE_GUARDRAIL_STATUS_APPROACHING_LIMIT` | `3` | — |
| `MUSCLE_GUARDRAIL_STATUS_OVER_TRAINED` | `4` | — |

#### Enum `liftlab.v1.MuscleRegion`

Coarse anatomical grouping for muscle groups and volume balance rollups.

| Value | Number | Description |
| :--- | ---: | :--- |
| `MUSCLE_REGION_UNSPECIFIED` | `0` | — |
| `MUSCLE_REGION_UPPER_PUSH` | `1` | — |
| `MUSCLE_REGION_UPPER_PULL` | `2` | — |
| `MUSCLE_REGION_LOWER_QUAD` | `3` | — |
| `MUSCLE_REGION_LOWER_HINGE` | `4` | — |
| `MUSCLE_REGION_CORE` | `5` | — |
| `MUSCLE_REGION_ARMS` | `6` | — |
| `MUSCLE_REGION_CALVES_FOREARMS` | `7` | — |
| `MUSCLE_REGION_FULL_BODY` | `8` | — |

#### Enum `liftlab.v1.PinnedNoteStatus`

Visibility lifecycle state of a pinned exercise note.

| Value | Number | Description |
| :--- | ---: | :--- |
| `PINNED_NOTE_STATUS_UNSPECIFIED` | `0` | — |
| `PINNED_NOTE_STATUS_ACTIVE` | `1` | — |
| `PINNED_NOTE_STATUS_DISMISSED` | `2` | — |

#### Enum `liftlab.v1.ProgramStatus`

Lifecycle status of a user-authored training program.

| Value | Number | Description |
| :--- | ---: | :--- |
| `PROGRAM_STATUS_UNSPECIFIED` | `0` | — |
| `PROGRAM_STATUS_DRAFT` | `1` | — |
| `PROGRAM_STATUS_ACTIVE` | `2` | — |
| `PROGRAM_STATUS_COMPLETED` | `3` | — |
| `PROGRAM_STATUS_ARCHIVED` | `4` | — |

#### Enum `liftlab.v1.ReadinessTag`

Pre-session subjective readiness classification.

| Value | Number | Description |
| :--- | ---: | :--- |
| `READINESS_TAG_UNSPECIFIED` | `0` | — |
| `READINESS_TAG_LOW` | `1` | — |
| `READINESS_TAG_NORMAL` | `2` | — |
| `READINESS_TAG_HIGH` | `3` | — |

#### Enum `liftlab.v1.RecommendationKind`

Type of human-in-the-loop adaptive training recommendation.

| Value | Number | Description |
| :--- | ---: | :--- |
| `RECOMMENDATION_KIND_UNSPECIFIED` | `0` | — |
| `RECOMMENDATION_KIND_SWAP_EXERCISE` | `1` | — |
| `RECOMMENDATION_KIND_ADD_VOLUME` | `2` | — |
| `RECOMMENDATION_KIND_REDUCE_VOLUME` | `3` | — |
| `RECOMMENDATION_KIND_TRIGGER_DELOAD` | `4` | — |
| `RECOMMENDATION_KIND_REDISTRIBUTE_AFTER_SKIP` | `5` | — |

#### Enum `liftlab.v1.RecommendationStatus`

Resolution state of an adaptive recommendation.

| Value | Number | Description |
| :--- | ---: | :--- |
| `RECOMMENDATION_STATUS_UNSPECIFIED` | `0` | — |
| `RECOMMENDATION_STATUS_PENDING` | `1` | — |
| `RECOMMENDATION_STATUS_ACCEPTED` | `2` | — |
| `RECOMMENDATION_STATUS_REJECTED` | `3` | — |
| `RECOMMENDATION_STATUS_DEFERRED` | `4` | — |

#### Enum `liftlab.v1.ScheduleAdjustmentKind`

Category of schedule deviation recorded against a planned split day.

| Value | Number | Description |
| :--- | ---: | :--- |
| `SCHEDULE_ADJUSTMENT_KIND_UNSPECIFIED` | `0` | — |
| `SCHEDULE_ADJUSTMENT_KIND_SKIPPED_DAY` | `1` | — |
| `SCHEDULE_ADJUSTMENT_KIND_MUSCLE_GROUP_OVERRIDE` | `2` | — |

#### Enum `liftlab.v1.ScheduleResolutionMode`

Strategy applied to resolve a skipped day or muscle group override.

| Value | Number | Description |
| :--- | ---: | :--- |
| `SCHEDULE_RESOLUTION_MODE_UNSPECIFIED` | `0` | — |
| `SCHEDULE_RESOLUTION_MODE_SHIFT_SCHEDULE` | `1` | — |
| `SCHEDULE_RESOLUTION_MODE_SKIP_AND_CONTINUE` | `2` | — |
| `SCHEDULE_RESOLUTION_MODE_REDISTRIBUTE_UNDERTRAINED` | `3` | — |
| `SCHEDULE_RESOLUTION_MODE_REPLACE_MUSCLE_GROUP` | `4` | — |

#### Enum `liftlab.v1.SessionSyncStatus`

Synchronization state of a locally captured workout session.

| Value | Number | Description |
| :--- | ---: | :--- |
| `SESSION_SYNC_STATUS_UNSPECIFIED` | `0` | — |
| `SESSION_SYNC_STATUS_LOCAL_DRAFT` | `1` | — |
| `SESSION_SYNC_STATUS_PENDING_SYNC` | `2` | — |
| `SESSION_SYNC_STATUS_SYNCED` | `3` | — |

#### Enum `liftlab.v1.SetClusterType`

Role of an individual cluster entry within a unified PerformedSet.

| Value | Number | Description |
| :--- | ---: | :--- |
| `SET_CLUSTER_TYPE_UNSPECIFIED` | `0` | — |
| `SET_CLUSTER_TYPE_PRIMARY` | `1` | — |
| `SET_CLUSTER_TYPE_DROPSET` | `2` | — |
| `SET_CLUSTER_TYPE_MYOREP_MINI` | `3` | — |
| `SET_CLUSTER_TYPE_MYOREP_MATCH_MINI` | `4` | — |
| `SET_CLUSTER_TYPE_LONG_LENGTH_PARTIAL` | `5` | — |

#### Enum `liftlab.v1.SetKind`

Distinguishes preparatory warmup sets from counted working sets.

| Value | Number | Description |
| :--- | ---: | :--- |
| `SET_KIND_UNSPECIFIED` | `0` | — |
| `SET_KIND_WARMUP` | `1` | — |
| `SET_KIND_WORKING` | `2` | — |

#### Enum `liftlab.v1.StimulusRating`

Post-exercise subjective target-muscle stimulus rating.

| Value | Number | Description |
| :--- | ---: | :--- |
| `STIMULUS_RATING_UNSPECIFIED` | `0` | — |
| `STIMULUS_RATING_LOW` | `1` | — |
| `STIMULUS_RATING_MED` | `2` | — |
| `STIMULUS_RATING_HIGH` | `3` | — |

### Messages

#### Message `liftlab.v1.EquipmentSetupAttributes`

Physical machine, rack, bench, and attachment coordinates for repeatable setup.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `bench_angle_deg` | `benchAngleDeg` | `double` | optional | — |
| `2` | `j_hook_height` | `jHookHeight` | `string` | optional | — |
| `3` | `safety_pin_slot` | `safetyPinSlot` | `string` | optional | — |
| `4` | `cable_pulley_height` | `cablePulleyHeight` | `string` | optional | — |
| `5` | `seat_slot` | `seatSlot` | `string` | optional | — |
| `6` | `attachment` | `attachment` | `string` | optional | — |
| `7` | `grip_width` | `gripWidth` | `string` | optional | — |
| `8` | `custom_kv` | `customKv` | `map<string, string>` | map | — |

#### Message `liftlab.v1.EquipmentSetupProfile`

User-owned mutable LWW saved equipment configuration and load step for an exercise.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `id` | `id` | `string` | singular | — |
| `2` | `user_id` | `userId` | `string` | singular | — |
| `3` | `exercise_ref_id` | `exerciseRefId` | `string` | singular | — |
| `4` | `profile_name` | `profileName` | `string` | singular | — |
| `5` | `is_default` | `isDefault` | `bool` | singular | — |
| `6` | `attributes` | `attributes` | `liftlab.v1.EquipmentSetupAttributes` | singular | — |
| `7` | `load_increment_kg` | `loadIncrementKg` | `double` | singular | — |
| `8` | `updated_at` | `updatedAt` | `liftlab.v1.TimestampMs` | singular | — |
| `9` | `version` | `version` | `int64` | singular | — |

#### Message `liftlab.v1.FollowupClusterTarget`

Live intra-set target guiding a subsequent dropset or myorep mini-cluster.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `next_cluster_type` | `nextClusterType` | `liftlab.v1.SetClusterType` | singular | — |
| `2` | `target_weight_kg` | `targetWeightKg` | `double` | singular | — |
| `3` | `target_reps` | `targetReps` | `int32` | singular | — |

#### Message `liftlab.v1.MasterExercise`

Global, append-only canonical exercise definition shared across all users.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `id` | `id` | `string` | singular | — |
| `2` | `canonical_name` | `canonicalName` | `string` | singular | — |
| `3` | `movement_pattern` | `movementPattern` | `liftlab.v1.MovementPattern` | singular | — |
| `4` | `equipment_category` | `equipmentCategory` | `liftlab.v1.EquipmentCategory` | singular | — |
| `5` | `primary_muscle_group_id` | `primaryMuscleGroupId` | `string` | singular | — |
| `6` | `secondary_muscles` | `secondaryMuscles` | `liftlab.v1.SecondaryMuscleWeight` | repeated | — |
| `7` | `is_benchmark_eligible` | `isBenchmarkEligible` | `bool` | singular | — |
| `8` | `biomechanical_profile` | `biomechanicalProfile` | `string` | singular | — |
| `9` | `created_at` | `createdAt` | `liftlab.v1.TimestampMs` | singular | — |

#### Message `liftlab.v1.Mesocycle`

User-owned training mesocycle instance tracking phase progression over a program.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `id` | `id` | `string` | singular | — |
| `2` | `program_id` | `programId` | `string` | singular | — |
| `3` | `user_id` | `userId` | `string` | singular | — |
| `4` | `cycle_number` | `cycleNumber` | `int32` | singular | — |
| `5` | `current_phase` | `currentPhase` | `liftlab.v1.MesocyclePhase` | singular | — |
| `6` | `phase_week_plan` | `phaseWeekPlan` | `liftlab.v1.PhaseWeekPlan` | singular | — |
| `7` | `start_date` | `startDate` | `liftlab.v1.TimestampMs` | singular | — |
| `8` | `end_date_epoch_ms` | `endDateEpochMs` | `int64` | optional | — |
| `9` | `benchmark_discontinuous` | `benchmarkDiscontinuous` | `bool` | singular | — |

#### Message `liftlab.v1.MuscleGroup`

Global shared anatomical muscle group definition with recovery and frequency defaults.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `id` | `id` | `string` | singular | — |
| `2` | `name` | `name` | `string` | singular | — |
| `3` | `region` | `region` | `liftlab.v1.MuscleRegion` | singular | — |
| `4` | `default_recovery_hours` | `defaultRecoveryHours` | `int32` | singular | — |
| `5` | `default_min_freq_per_week` | `defaultMinFreqPerWeek` | `int32` | singular | — |
| `6` | `default_max_freq_per_week` | `defaultMaxFreqPerWeek` | `int32` | singular | — |

#### Message `liftlab.v1.MuscleGroupBalanceState`

Rolling 7-day frequency, effective-set, and guardrail state for one muscle group.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `user_id` | `userId` | `string` | singular | — |
| `2` | `muscle_group_id` | `muscleGroupId` | `string` | singular | — |
| `3` | `rolling_7d_sessions` | `rolling7dSessions` | `int32` | singular | — |
| `4` | `days_since_last_hit` | `daysSinceLastHit` | `int32` | singular | Full days since a counted set, 0 for today; -1 when never trained. |
| `5` | `rolling_7d_effective_sets` | `rolling7dEffectiveSets` | `double` | singular | — |
| `6` | `rolling_7d_effective_load` | `rolling7dEffectiveLoad` | `double` | optional | — |
| `7` | `guardrail_status` | `guardrailStatus` | `liftlab.v1.MuscleGuardrailStatus` | singular | — |
| `8` | `guardrail_reason` | `guardrailReason` | `string` | singular | — |

#### Message `liftlab.v1.PerformedExercise`

Executed exercise record within a workout session including equipment snapshot and sets.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `id` | `id` | `string` | singular | — |
| `2` | `session_id` | `sessionId` | `string` | singular | — |
| `3` | `program_slot_id` | `programSlotId` | `string` | optional | — |
| `4` | `planned_exercise_ref_id` | `plannedExerciseRefId` | `string` | singular | — |
| `5` | `actual_exercise_ref_id` | `actualExerciseRefId` | `string` | singular | — |
| `6` | `swap_reason` | `swapReason` | `string` | optional | — |
| `7` | `superset_group_id` | `supersetGroupId` | `string` | optional | — |
| `8` | `execution_order` | `executionOrder` | `int32` | singular | Position in the workout, counted from 0. |
| `9` | `structural_type` | `structuralType` | `liftlab.v1.ExerciseStructuralType` | singular | — |
| `10` | `equipment_profile_snapshot` | `equipmentProfileSnapshot` | `liftlab.v1.EquipmentSetupProfile` | singular | — |
| `11` | `rep_target_established` | `repTargetEstablished` | `int32` | optional | — |
| `12` | `total_rep_pool_target` | `totalRepPoolTarget` | `int32` | optional | — |
| `13` | `timer_enabled` | `timerEnabled` | `bool` | singular | — |
| `14` | `joint_flag` | `jointFlag` | `liftlab.v1.JointFlag` | optional | — |
| `15` | `stimulus_rating` | `stimulusRating` | `liftlab.v1.StimulusRating` | optional | — |
| `16` | `sets` | `sets` | `liftlab.v1.PerformedSet` | repeated | — |

#### Message `liftlab.v1.PerformedSet`

Unified performed set containing timing telemetry, target snapshot, and ordered clusters.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `id` | `id` | `string` | singular | — |
| `2` | `performed_exercise_id` | `performedExerciseId` | `string` | singular | — |
| `3` | `set_index` | `setIndex` | `int32` | singular | Position in the exercise, counted from 0. |
| `4` | `set_kind` | `setKind` | `liftlab.v1.SetKind` | singular | — |
| `5` | `rest_before_sec` | `restBeforeSec` | `int32` | optional | — |
| `6` | `set_duration_sec` | `setDurationSec` | `int32` | optional | — |
| `7` | `avg_rep_time_sec` | `avgRepTimeSec` | `double` | optional | — |
| `8` | `prescribed_target_snapshot` | `prescribedTargetSnapshot` | `liftlab.v1.PrescribedSetTarget` | singular | — |
| `9` | `clusters` | `clusters` | `liftlab.v1.SetClusterEntry` | repeated | — |

#### Message `liftlab.v1.PhaseWeekPlan`

Planned week counts per periodization phase within a mesocycle.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `initial_weeks` | `initialWeeks` | `int32` | singular | — |
| `2` | `intense_weeks` | `intenseWeeks` | `int32` | singular | — |
| `3` | `deload_weeks` | `deloadWeeks` | `int32` | singular | — |
| `4` | `benchmark_weeks` | `benchmarkWeeks` | `int32` | singular | — |

#### Message `liftlab.v1.PinnedNote`

User-owned mutable LWW persistent cue or constraint pinned to an exercise.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `id` | `id` | `string` | singular | — |
| `2` | `user_id` | `userId` | `string` | singular | — |
| `3` | `exercise_ref_id` | `exerciseRefId` | `string` | singular | — |
| `4` | `program_id` | `programId` | `string` | optional | — |
| `5` | `content` | `content` | `string` | singular | — |
| `6` | `status` | `status` | `liftlab.v1.PinnedNoteStatus` | singular | — |
| `7` | `updated_at` | `updatedAt` | `liftlab.v1.TimestampMs` | singular | — |
| `8` | `version` | `version` | `int64` | singular | — |

#### Message `liftlab.v1.PlannedWarmupSet`

Planned warmup ramp prescription attached to a program exercise slot.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `sets` | `sets` | `int32` | singular | — |
| `2` | `reps` | `reps` | `int32` | singular | — |
| `3` | `weight_kg` | `weightKg` | `double` | optional | — |
| `4` | `weight_unit` | `weightUnit` | `liftlab.v1.WeightUnit` | singular | — |

#### Message `liftlab.v1.PrescribedSetTarget`

Snapshot of the adaptive target prescribed for a set before execution.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `target_weight_kg` | `targetWeightKg` | `double` | singular | — |
| `2` | `target_reps` | `targetReps` | `int32` | singular | — |
| `3` | `target_rir` | `targetRir` | `double` | optional | — |
| `4` | `policy_version` | `policyVersion` | `string` | singular | — |

#### Message `liftlab.v1.Program`

User-owned training program definition, split days, and optional active mesocycle.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `id` | `id` | `string` | singular | — |
| `2` | `user_id` | `userId` | `string` | singular | — |
| `3` | `name` | `name` | `string` | singular | — |
| `4` | `goal` | `goal` | `string` | singular | — |
| `5` | `status` | `status` | `liftlab.v1.ProgramStatus` | singular | — |
| `6` | `history_window_x` | `historyWindowX` | `int32` | singular | — |
| `7` | `created_at` | `createdAt` | `liftlab.v1.TimestampMs` | singular | — |
| `8` | `updated_at` | `updatedAt` | `liftlab.v1.TimestampMs` | singular | — |
| `9` | `split_days` | `splitDays` | `liftlab.v1.WorkoutSplitDay` | repeated | — |
| `10` | `active_mesocycle` | `activeMesocycle` | `liftlab.v1.Mesocycle` | optional | — |
| `11` | `version` | `version` | `int64` | singular | Optimistic-lock version. A create sends 0 and is stored as 1; an update sends the stored version. |

#### Message `liftlab.v1.ProgramExerciseSlot`

Ordered exercise prescription within a workout split day.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `id` | `id` | `string` | singular | — |
| `2` | `split_day_id` | `splitDayId` | `string` | singular | — |
| `3` | `order_index` | `orderIndex` | `int32` | singular | — |
| `4` | `exercise_ref_id` | `exerciseRefId` | `string` | singular | — |
| `5` | `equipment_profile_id` | `equipmentProfileId` | `string` | optional | — |
| `6` | `structural_type` | `structuralType` | `liftlab.v1.ExerciseStructuralType` | singular | — |
| `7` | `superset_group_id` | `supersetGroupId` | `string` | optional | — |
| `8` | `is_benchmark` | `isBenchmark` | `bool` | singular | — |
| `9` | `planned_warmups` | `plannedWarmups` | `liftlab.v1.PlannedWarmupSet` | repeated | — |
| `10` | `target_sets` | `targetSets` | `int32` | singular | — |
| `11` | `target_rep_spec` | `targetRepSpec` | `liftlab.v1.TargetRepSpec` | singular | — |
| `12` | `starting_weight_kg` | `startingWeightKg` | `double` | optional | — |
| `13` | `weight_unit` | `weightUnit` | `liftlab.v1.WeightUnit` | singular | — |
| `14` | `default_intensifier` | `defaultIntensifier` | `liftlab.v1.IntensifierType` | singular | — |
| `15` | `program_comments` | `programComments` | `string` | singular | — |

#### Message `liftlab.v1.Recommendation`

User-owned human-in-the-loop adaptive recommendation with supporting evidence.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `id` | `id` | `string` | singular | — |
| `2` | `user_id` | `userId` | `string` | singular | — |
| `3` | `program_id` | `programId` | `string` | singular | — |
| `4` | `program_slot_id` | `programSlotId` | `string` | optional | — |
| `5` | `kind` | `kind` | `liftlab.v1.RecommendationKind` | singular | — |
| `6` | `status` | `status` | `liftlab.v1.RecommendationStatus` | singular | — |
| `7` | `title` | `title` | `string` | singular | — |
| `8` | `rationale` | `rationale` | `string` | singular | — |
| `9` | `evidence` | `evidence` | `map<string, string>` | map | — |
| `10` | `created_at` | `createdAt` | `liftlab.v1.TimestampMs` | singular | — |
| `11` | `resolved_at_epoch_ms` | `resolvedAtEpochMs` | `int64` | optional | — |

#### Message `liftlab.v1.RepRange`

Inclusive lower and upper repetition bounds for standard working sets.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `min_reps` | `minReps` | `int32` | singular | — |
| `2` | `max_reps` | `maxReps` | `int32` | singular | — |

#### Message `liftlab.v1.ScheduleAdjustment`

User-owned append-only record of a skipped day or muscle group override.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `id` | `id` | `string` | singular | — |
| `2` | `user_id` | `userId` | `string` | singular | — |
| `3` | `mesocycle_id` | `mesocycleId` | `string` | singular | — |
| `4` | `planned_split_day_id` | `plannedSplitDayId` | `string` | singular | — |
| `5` | `occurred_date` | `occurredDate` | `string` | singular | Calendar date in YYYY-MM-DD format. |
| `6` | `kind` | `kind` | `liftlab.v1.ScheduleAdjustmentKind` | singular | — |
| `7` | `resolution_mode` | `resolutionMode` | `liftlab.v1.ScheduleResolutionMode` | singular | — |
| `8` | `replaced_muscle_group_id` | `replacedMuscleGroupId` | `string` | optional | — |
| `9` | `substitute_muscle_group_id` | `substituteMuscleGroupId` | `string` | optional | — |
| `10` | `reason` | `reason` | `string` | optional | — |
| `11` | `apply_to_future_proposal_flag` | `applyToFutureProposalFlag` | `bool` | singular | — |
| `12` | `created_at` | `createdAt` | `liftlab.v1.TimestampMs` | singular | — |

#### Message `liftlab.v1.SecondaryMuscleWeight`

Fractional effective-set contribution attributed to a secondary muscle group.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `muscle_group_id` | `muscleGroupId` | `string` | singular | — |
| `2` | `volume_weight` | `volumeWeight` | `double` | singular | — |

#### Message `liftlab.v1.SessionLogNote`

User-owned append-only journal entry captured during a specific workout session.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `id` | `id` | `string` | singular | — |
| `2` | `user_id` | `userId` | `string` | singular | — |
| `3` | `session_id` | `sessionId` | `string` | singular | — |
| `4` | `performed_exercise_id` | `performedExerciseId` | `string` | optional | — |
| `5` | `content` | `content` | `string` | singular | — |
| `6` | `created_at` | `createdAt` | `liftlab.v1.TimestampMs` | singular | — |

#### Message `liftlab.v1.SetClusterEntry`

Single ordered effort cluster inside a unified PerformedSet.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `cluster_index` | `clusterIndex` | `int32` | singular | 0, 1, 2 and so on without a gap. The first cluster is the primary one. |
| `2` | `cluster_type` | `clusterType` | `liftlab.v1.SetClusterType` | singular | — |
| `3` | `weight_kg` | `weightKg` | `double` | singular | — |
| `4` | `weight_unit` | `weightUnit` | `liftlab.v1.WeightUnit` | singular | — |
| `5` | `reps_completed` | `repsCompleted` | `int32` | optional | Required: a set without it is refused. 0 is a missed lift, so a client that forgets the field must not look like one. |
| `6` | `rir` | `rir` | `double` | optional | — |
| `7` | `failure_rep_marker` | `failureRepMarker` | `int32` | optional | The rep that failed, counted from 1; a missed first rep is 1. |
| `8` | `predicted_failure_rep` | `predictedFailureRep` | `int32` | optional | — |
| `9` | `followup_target` | `followupTarget` | `liftlab.v1.FollowupClusterTarget` | singular | — |
| `10` | `intra_cluster_rest_sec` | `intraClusterRestSec` | `int32` | optional | — |

#### Message `liftlab.v1.TargetRepSpec`

Repetition prescription using either a per-set rep range or a total rep pool.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `rep_range` | `repRange` | `liftlab.v1.RepRange` | singular, oneof `spec` | — |
| `2` | `total_rep_pool` | `totalRepPool` | `int32` | singular, oneof `spec` | — |

#### Message `liftlab.v1.UserExerciseOverlay`

User-owned mutable LWW customization or custom exercise overlay on the registry.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `exercise_ref_id` | `exerciseRefId` | `string` | singular | — |
| `2` | `user_id` | `userId` | `string` | singular | — |
| `3` | `master_exercise_id` | `masterExerciseId` | `string` | optional | — |
| `4` | `is_custom` | `isCustom` | `bool` | singular | — |
| `5` | `custom_name` | `customName` | `string` | optional | — |
| `6` | `custom_primary_muscle_id` | `customPrimaryMuscleId` | `string` | optional | — |
| `7` | `custom_secondary_muscles` | `customSecondaryMuscles` | `liftlab.v1.SecondaryMuscleWeight` | repeated | — |
| `8` | `is_benchmark_eligible_override` | `isBenchmarkEligibleOverride` | `bool` | optional | — |
| `9` | `is_archived` | `isArchived` | `bool` | singular | — |
| `10` | `updated_at` | `updatedAt` | `liftlab.v1.TimestampMs` | singular | — |
| `11` | `version` | `version` | `int64` | singular | — |

#### Message `liftlab.v1.WorkoutSession`

User-owned append-only workout session ledger entry. An upload is refused (validation_failed) unless it has: id, mesocycle_id and split_day_id; phase_tag; started_at; completed_at_epoch_ms, not before started_at; at least one set; for every exercise an id, structural_type, and planned and actual exercises from the user's catalog; for every set an id, set_kind and at least one cluster. IDs are any non-blank text, unique within the workout; the app uses UUIDv7. A split day or slot that is not in the program (any more) is accepted. May be left empty on upload: user_id here and in children, session_id and performed_exercise_id in children (the parent is meant), and sync_status, which is ignored.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `id` | `id` | `string` | singular | — |
| `2` | `user_id` | `userId` | `string` | singular | — |
| `3` | `mesocycle_id` | `mesocycleId` | `string` | singular | — |
| `4` | `split_day_id` | `splitDayId` | `string` | singular | — |
| `5` | `phase_tag` | `phaseTag` | `liftlab.v1.MesocyclePhase` | singular | — |
| `6` | `started_at` | `startedAt` | `liftlab.v1.TimestampMs` | singular | — |
| `7` | `completed_at_epoch_ms` | `completedAtEpochMs` | `int64` | optional | Required on upload. Absent only while the workout is still running on the phone. |
| `8` | `device_id` | `deviceId` | `string` | singular | — |
| `9` | `sync_status` | `syncStatus` | `liftlab.v1.SessionSyncStatus` | singular | — |
| `10` | `readiness_tag` | `readinessTag` | `liftlab.v1.ReadinessTag` | optional | — |
| `11` | `context_tags` | `contextTags` | `string` | repeated | — |
| `12` | `exercises` | `exercises` | `liftlab.v1.PerformedExercise` | repeated | — |
| `13` | `notes` | `notes` | `liftlab.v1.SessionLogNote` | repeated | — |

#### Message `liftlab.v1.WorkoutSplitDay`

Single training day within a program split containing ordered exercise slots.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `id` | `id` | `string` | singular | — |
| `2` | `program_id` | `programId` | `string` | singular | — |
| `3` | `day_index` | `dayIndex` | `int32` | singular | — |
| `4` | `name` | `name` | `string` | singular | — |
| `5` | `target_muscle_group_ids` | `targetMuscleGroupIds` | `string` | repeated | — |
| `6` | `slots` | `slots` | `liftlab.v1.ProgramExerciseSlot` | repeated | — |

---

## `schemas/proto/sync_api.proto` (`liftlab.v1`)

- **Imports:** `common.proto`, `domain.proto`

### Enums

#### Enum `liftlab.v1.IngestItemStatus`

Outcome of one uploaded item.

| Value | Number | Description |
| :--- | ---: | :--- |
| `INGEST_ITEM_STATUS_UNSPECIFIED` | `0` | — |
| `INGEST_ITEM_STATUS_STORED` | `1` | The item was written. |
| `INGEST_ITEM_STATUS_ALREADY_STORED` | `2` | The server already holds the same content. |
| `INGEST_ITEM_STATUS_KEPT_NEWER` | `3` | The stored row is newer, so the item was not applied. |
| `INGEST_ITEM_STATUS_REJECTED` | `4` | Final: a retry can never succeed. The item leaves the send queue but stays on the phone, shown with its reason. |

### Messages

#### Message `liftlab.v1.ActiveProgramSummary`

Name and id of one active program.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `program_id` | `programId` | `string` | singular | — |
| `2` | `name` | `name` | `string` | singular | — |

#### Message `liftlab.v1.ExerciseHistory`

History of one exercise across all programs and cycles. Sent for every covered exercise, even without entries; a missing one means its history was not downloaded.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `actual_exercise_ref_id` | `actualExerciseRefId` | `string` | singular | — |
| `2` | `entries` | `entries` | `liftlab.v1.ExerciseHistoryEntry` | repeated | Newest first. At most Program.history_window_x for an exercise in the program, and 2 for another non-archived exercise that shares a primary muscle with one. |

#### Message `liftlab.v1.ExerciseHistoryEntry`

One past performance of an exercise. PerformedExercise.session_id, PerformedSet.id and PerformedSet.performed_exercise_id are cleared.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `session_id` | `sessionId` | `string` | singular | — |
| `2` | `mesocycle_id` | `mesocycleId` | `string` | singular | — |
| `3` | `split_day_id` | `splitDayId` | `string` | singular | — |
| `4` | `phase_tag` | `phaseTag` | `liftlab.v1.MesocyclePhase` | singular | — |
| `5` | `started_at` | `startedAt` | `liftlab.v1.TimestampMs` | singular | — |
| `6` | `exercise` | `exercise` | `liftlab.v1.PerformedExercise` | singular | — |
| `7` | `notes` | `notes` | `liftlab.v1.SessionLogNote` | repeated | Notes on this exercise and notes on the whole session; notes on other exercises are left out. |

#### Message `liftlab.v1.HydrationBundle`

Everything the phone needs to run a workout offline.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `hydration_epoch` | `hydrationEpoch` | `liftlab.v1.TimestampMs` | singular | Server time at which the bundle was built. |
| `2` | `active_programs` | `activePrograms` | `liftlab.v1.ActiveProgramSummary` | repeated | Every active program of the user. |
| `3` | `program` | `program` | `liftlab.v1.Program` | optional | The program named by a usable program_id, else the only active one, with all split days and its active mesocycle. Absent when there is no usable program_id and none or several programs are active. |
| `4` | `next_split_day_id` | `nextSplitDayId` | `string` | optional | Absent when there is no program or the program has no active mesocycle. Days follow each other by day_index and wrap around: it is the day after the one trained last, or after a day skipped with "continue"; a day skipped with "shift" stays next. The first day when nothing is recorded yet, or when the last recorded day is not in the program (any more). |
| `5` | `master_exercises` | `masterExercises` | `liftlab.v1.MasterExercise` | repeated | — |
| `6` | `overlays` | `overlays` | `liftlab.v1.UserExerciseOverlay` | repeated | Archived overlays are included, so old history keeps its names. |
| `7` | `equipment_profiles` | `equipmentProfiles` | `liftlab.v1.EquipmentSetupProfile` | repeated | — |
| `8` | `pinned_notes` | `pinnedNotes` | `liftlab.v1.PinnedNote` | repeated | Active notes only. |
| `9` | `muscle_groups` | `muscleGroups` | `liftlab.v1.MuscleGroup` | repeated | — |
| `10` | `exercise_history` | `exerciseHistory` | `liftlab.v1.ExerciseHistory` | repeated | Empty when there is no program. |
| `11` | `history_truncated` | `historyTruncated` | `bool` | singular | True when the oldest history entries were dropped to keep the bundle within 512 KB. The newest entry of each exercise goes last. Nothing else is ever dropped. |
| `12` | `muscle_group_balance` | `muscleGroupBalance` | `liftlab.v1.MuscleGroupBalanceState` | repeated | Current balance, computed at hydration. |
| `13` | `micro_policy` | `microPolicy` | `liftlab.v1.MicroPolicyArtifact` | optional | — |
| `14` | `recent_sessions` | `recentSessions` | `liftlab.v1.RecentSession` | repeated | Workouts started in the last 8 days, of all programs and also without a program choice, newest first, at most 50. With a wrong phone clock one may be dated up to 24 hours after hydration_epoch. |

#### Message `liftlab.v1.HydrationRequest`

Request for the pre-session hydration bundle: POST /api/v1/sync/hydrate, answered with a HydrationBundle. Calling both sync routes: send Content-Type application/x-protobuf (what the app uses) or application/json; the answer comes in the same format, or in the one named by Accept. There is no login yet: leave user_id empty, it means the single local user; another one is HTTP 403. JSON follows the Protobuf rules: camelCase names, 64-bit numbers as strings, enums by name, and fields with their default value (0, false, empty) left out of answers. Errors of a whole request carry a CatalogApiErrorResponse: 400 unreadable or over a limit, 403 wrong user or origin, 405 not POST, 415 wrong Content-Type, 421 host not allowed, 5xx temporary fault. 413, body over 1 MiB, is always plain JSON: go by the status, do not decode the body. After a 4xx nothing was stored; after a 5xx some items may be, and sending everything again is safe.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `user_id` | `userId` | `string` | singular | — |
| `2` | `program_id` | `programId` | `string` | optional | The program picked on the phone. It is usable when it names an active program. |

#### Message `liftlab.v1.IngestItemResult`

Result for one uploaded item.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `id` | `id` | `string` | singular | Id of the uploaded item. |
| `2` | `status` | `status` | `liftlab.v1.IngestItemStatus` | singular | — |
| `3` | `code` | `code` | `string` | singular | Empty unless rejected: content_conflict, mesocycle_not_found or validation_failed. |
| `4` | `message` | `message` | `string` | singular | Readable reason, empty unless rejected. |

#### Message `liftlab.v1.IngestSessionBundleRequest`

Upload of queued offline records: POST /api/v1/sync/upload, answered with an IngestSessionBundleResponse. HTTP 200 only says that every item was handled: read each result, a refused item is REJECTED there. An empty upload is allowed. At most 20 sessions, 100 adjustments and 100 metadata deltas (notes and profiles together); more is HTTP 400. A temporary fault fails the whole request with 5xx: keep the queue and send it all again.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `user_id` | `userId` | `string` | singular | — |
| `2` | `device_id` | `deviceId` | `string` | singular | The uploading device, for diagnostics. Each session keeps its own device_id. |
| `3` | `sessions` | `sessions` | `liftlab.v1.WorkoutSession` | repeated | See WorkoutSession for what an uploaded workout must contain. |
| `4` | `schedule_adjustments` | `scheduleAdjustments` | `liftlab.v1.ScheduleAdjustment` | repeated | — |
| `5` | `metadata_deltas` | `metadataDeltas` | `liftlab.v1.MetadataDeltaBatch` | singular | — |

#### Message `liftlab.v1.IngestSessionBundleResponse`

One result per uploaded item. Each list is in request order.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `session_results` | `sessionResults` | `liftlab.v1.IngestItemResult` | repeated | — |
| `2` | `schedule_adjustment_results` | `scheduleAdjustmentResults` | `liftlab.v1.IngestItemResult` | repeated | — |
| `3` | `pinned_note_results` | `pinnedNoteResults` | `liftlab.v1.IngestItemResult` | repeated | — |
| `4` | `equipment_profile_results` | `equipmentProfileResults` | `liftlab.v1.IngestItemResult` | repeated | — |

#### Message `liftlab.v1.LiveSetDelta`

One set sent during a workout. With 8 full clusters it stays within 1 KB. It has no route yet.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `session_id` | `sessionId` | `string` | singular | — |
| `2` | `performed_exercise_id` | `performedExerciseId` | `string` | singular | — |
| `3` | `actual_exercise_ref_id` | `actualExerciseRefId` | `string` | singular | — |
| `4` | `structural_type` | `structuralType` | `liftlab.v1.ExerciseStructuralType` | singular | — |
| `5` | `device_id` | `deviceId` | `string` | singular | — |
| `6` | `sequence_number` | `sequenceNumber` | `uint32` | singular | Order of the delta within its session. |
| `7` | `set` | `set` | `liftlab.v1.PerformedSet` | singular | — |

#### Message `liftlab.v1.MetadataDeltaBatch`

Newest-wins metadata changes. A row is newer when its (version, updated_at) is greater. A dismissed note is sent with status dismissed.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `pinned_notes` | `pinnedNotes` | `liftlab.v1.PinnedNote` | repeated | — |
| `2` | `equipment_profiles` | `equipmentProfiles` | `liftlab.v1.EquipmentSetupProfile` | repeated | — |

#### Message `liftlab.v1.MicroPolicyArtifact`

Placeholder for a compiled on-device policy.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `policy_version` | `policyVersion` | `string` | singular | — |
| `2` | `compiled_at` | `compiledAt` | `liftlab.v1.TimestampMs` | singular | — |
| `3` | `payload` | `payload` | `bytes` | singular | — |

#### Message `liftlab.v1.RecentSession`

Totals of one finished workout, for an overview.

| # | Field | JSON Name | Proto Type | Cardinality / Notes | Description |
| ---: | :--- | :--- | :--- | :--- | :--- |
| `1` | `session_id` | `sessionId` | `string` | singular | — |
| `2` | `mesocycle_id` | `mesocycleId` | `string` | singular | — |
| `3` | `split_day_id` | `splitDayId` | `string` | singular | — |
| `4` | `split_day_name` | `splitDayName` | `string` | singular | Empty when the day is not in a program any more. |
| `5` | `program_name` | `programName` | `string` | singular | Also empty when the day was removed from the program and the mesocycle of the workout has ended. |
| `6` | `started_at` | `startedAt` | `liftlab.v1.TimestampMs` | singular | — |
| `7` | `completed_at` | `completedAt` | `liftlab.v1.TimestampMs` | singular | — |
| `8` | `exercise_count` | `exerciseCount` | `int32` | singular | Exercises with at least one set. |
| `9` | `working_set_count` | `workingSetCount` | `int32` | singular | Working sets with at least one completed rep; warm-ups and missed lifts do not count. |
