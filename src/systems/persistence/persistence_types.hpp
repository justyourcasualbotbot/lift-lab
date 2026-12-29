#ifndef LIFT_LAB_SYSTEMS_PERSISTENCE_PERSISTENCE_TYPES_HPP_
#define LIFT_LAB_SYSTEMS_PERSISTENCE_PERSISTENCE_TYPES_HPP_

#include <ws/error/error.h>

#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <lift_core/core_types.hpp>
#include <limits>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

namespace lift_lab::persistence {

enum class PersistenceErrorCode : std::uint8_t {
  kNone = 0,
  kInvalidArgument = 1,
  kNotFound = 2,
  kAlreadyExists = 3,
  kImmutableViolation = 4,
  kConstraintViolation = 5,
  kIoError = 6,
  kDatabaseError = 7,
  kNotRunning = 8,
  kVersionConflict = 9,
  kValidationFailed = 10,
  kProgramHasHistory = 11,
  kMesocycleNotFound = 12,
  kContentConflict = 13,
};

using PersistenceError = ws::Error<PersistenceErrorCode>;

template <typename T>
using PersistenceResult = ws::Result<T, PersistenceErrorCode>;

[[nodiscard]] constexpr std::string_view to_string(PersistenceErrorCode code) noexcept {
  switch (code) {
    case PersistenceErrorCode::kNone:
      return "none";
    case PersistenceErrorCode::kInvalidArgument:
      return "invalid_argument";
    case PersistenceErrorCode::kNotFound:
      return "not_found";
    case PersistenceErrorCode::kAlreadyExists:
      return "already_exists";
    case PersistenceErrorCode::kImmutableViolation:
      return "immutable_violation";
    case PersistenceErrorCode::kConstraintViolation:
      return "constraint_violation";
    case PersistenceErrorCode::kIoError:
      return "io_error";
    case PersistenceErrorCode::kDatabaseError:
      return "database_error";
    case PersistenceErrorCode::kNotRunning:
      return "not_running";
    case PersistenceErrorCode::kVersionConflict:
      return "version_conflict";
    case PersistenceErrorCode::kValidationFailed:
      return "validation_failed";
    case PersistenceErrorCode::kProgramHasHistory:
      return "program_has_history";
    case PersistenceErrorCode::kMesocycleNotFound:
      return "mesocycle_not_found";
    case PersistenceErrorCode::kContentConflict:
      return "content_conflict";
  }
  return "unknown_persistence_error";
}

// A ledger append refused with one of these can never succeed. Any other code is a
// fault, and the same request may be sent again.
[[nodiscard]] constexpr bool is_permanent_append_refusal(PersistenceErrorCode code) noexcept {
  return code == PersistenceErrorCode::kValidationFailed ||
         code == PersistenceErrorCode::kMesocycleNotFound ||
         code == PersistenceErrorCode::kContentConflict;
}

struct PersistenceOptions {
  std::filesystem::path db_path{};
  std::filesystem::path migrations_dir = "migrations";
  bool create_parent_dirs = true;

  [[nodiscard]] bool operator==(const PersistenceOptions&) const = default;
};

// =============================================================================
// Global Catalog: Muscle Groups & Master Exercises (append-only)
// =============================================================================

struct SeedMuscleGroupsRequest {
  std::vector<core::MuscleGroup> muscle_groups{};

  [[nodiscard]] bool operator==(const SeedMuscleGroupsRequest&) const = default;
};

struct SeedMuscleGroupsReply {
  bool ok = false;
  PersistenceErrorCode error_code = PersistenceErrorCode::kNone;
  std::string error_message{};
  std::size_t inserted_count = 0;
  std::size_t total_count = 0;
  std::size_t updated_count = 0;

  [[nodiscard]] bool operator==(const SeedMuscleGroupsReply&) const = default;
};

struct ListMuscleGroupsRequest {
  [[nodiscard]] bool operator==(const ListMuscleGroupsRequest&) const = default;
};

struct ListMuscleGroupsReply {
  bool ok = false;
  PersistenceErrorCode error_code = PersistenceErrorCode::kNone;
  std::string error_message{};
  std::vector<core::MuscleGroup> muscle_groups{};

  [[nodiscard]] bool operator==(const ListMuscleGroupsReply&) const = default;
};

struct SeedMasterExercisesRequest {
  std::vector<core::MasterExercise> exercises{};

  [[nodiscard]] bool operator==(const SeedMasterExercisesRequest&) const = default;
};

struct SeedMasterExercisesReply {
  bool ok = false;
  PersistenceErrorCode error_code = PersistenceErrorCode::kNone;
  std::string error_message{};
  std::size_t inserted_count = 0;
  std::size_t skipped_count = 0;
  std::size_t total_count = 0;
  // Seed entries that differ from the stored append-only row, which was kept.
  std::vector<std::string> conflicting_ids{};

  [[nodiscard]] bool operator==(const SeedMasterExercisesReply&) const = default;
};

struct AppendMasterExerciseRequest {
  core::MasterExercise exercise{};

  [[nodiscard]] bool operator==(const AppendMasterExerciseRequest&) const = default;
};

struct GetMasterExerciseRequest {
  std::string exercise_id{};

  [[nodiscard]] bool operator==(const GetMasterExerciseRequest&) const = default;
};

struct MasterExerciseReply {
  bool ok = false;
  PersistenceErrorCode error_code = PersistenceErrorCode::kNone;
  std::string error_message{};
  std::optional<core::MasterExercise> exercise = std::nullopt;

  [[nodiscard]] bool operator==(const MasterExerciseReply&) const = default;
};

struct ListMasterExercisesRequest {
  std::optional<std::string> muscle_group_id = std::nullopt;
  std::optional<std::string> search_query = std::nullopt;

  [[nodiscard]] bool operator==(const ListMasterExercisesRequest&) const = default;
};

struct ListMasterExercisesReply {
  bool ok = false;
  PersistenceErrorCode error_code = PersistenceErrorCode::kNone;
  std::string error_message{};
  std::vector<core::MasterExercise> exercises{};

  [[nodiscard]] bool operator==(const ListMasterExercisesReply&) const = default;
};

// =============================================================================
// User-Scoped Catalog Overlays, Equipment Setup Profiles, and Pinned Notes
// =============================================================================

struct UpsertUserExerciseOverlayRequest {
  core::UserExerciseOverlay overlay{};

  [[nodiscard]] bool operator==(const UpsertUserExerciseOverlayRequest&) const = default;
};

struct UserExerciseOverlayReply {
  bool ok = false;
  PersistenceErrorCode error_code = PersistenceErrorCode::kNone;
  std::string error_message{};
  std::optional<core::UserExerciseOverlay> overlay = std::nullopt;
  // The stored row was newer: nothing was written and `overlay` is the stored row.
  bool kept_newer = false;

  [[nodiscard]] bool operator==(const UserExerciseOverlayReply&) const = default;
};

struct ListUserExerciseOverlaysRequest {
  std::string user_id{};
  bool include_archived = false;

  [[nodiscard]] bool operator==(const ListUserExerciseOverlaysRequest&) const = default;
};

struct ListUserExerciseOverlaysReply {
  bool ok = false;
  PersistenceErrorCode error_code = PersistenceErrorCode::kNone;
  std::string error_message{};
  std::vector<core::UserExerciseOverlay> overlays{};

  [[nodiscard]] bool operator==(const ListUserExerciseOverlaysReply&) const = default;
};

struct SaveEquipmentSetupProfileRequest {
  core::EquipmentSetupProfile profile{};

  [[nodiscard]] bool operator==(const SaveEquipmentSetupProfileRequest&) const = default;
};

struct EquipmentSetupProfileReply {
  bool ok = false;
  PersistenceErrorCode error_code = PersistenceErrorCode::kNone;
  std::string error_message{};
  std::optional<core::EquipmentSetupProfile> profile = std::nullopt;
  bool kept_newer = false;
  std::string error_field_path{};
  std::string error_field_code{};

  [[nodiscard]] bool operator==(const EquipmentSetupProfileReply&) const = default;
};

struct ListEquipmentSetupProfilesRequest {
  std::string user_id{};
  std::optional<std::string> exercise_ref_id = std::nullopt;

  [[nodiscard]] bool operator==(const ListEquipmentSetupProfilesRequest&) const = default;
};

struct ListEquipmentSetupProfilesReply {
  bool ok = false;
  PersistenceErrorCode error_code = PersistenceErrorCode::kNone;
  std::string error_message{};
  std::vector<core::EquipmentSetupProfile> profiles{};

  [[nodiscard]] bool operator==(const ListEquipmentSetupProfilesReply&) const = default;
};

struct UpsertPinnedNoteRequest {
  core::PinnedNote note{};

  [[nodiscard]] bool operator==(const UpsertPinnedNoteRequest&) const = default;
};

struct DismissPinnedNoteRequest {
  std::string user_id{};
  std::string note_id{};
  core::TimestampMs updated_at_epoch_ms = 0;

  [[nodiscard]] bool operator==(const DismissPinnedNoteRequest&) const = default;
};

struct PinnedNoteReply {
  bool ok = false;
  PersistenceErrorCode error_code = PersistenceErrorCode::kNone;
  std::string error_message{};
  std::optional<core::PinnedNote> note = std::nullopt;
  bool kept_newer = false;
  std::string error_field_path{};
  std::string error_field_code{};

  [[nodiscard]] bool operator==(const PinnedNoteReply&) const = default;
};

struct ListPinnedNotesRequest {
  std::string user_id{};
  std::optional<std::string> exercise_ref_id = std::nullopt;
  bool include_dismissed = false;

  [[nodiscard]] bool operator==(const ListPinnedNotesRequest&) const = default;
};

struct ListPinnedNotesReply {
  bool ok = false;
  PersistenceErrorCode error_code = PersistenceErrorCode::kNone;
  std::string error_message{};
  std::vector<core::PinnedNote> notes{};

  [[nodiscard]] bool operator==(const ListPinnedNotesReply&) const = default;
};

// =============================================================================
// User-Scoped Programs & Mesocycles
// =============================================================================

struct SaveProgramRequest {
  core::Program program{};

  [[nodiscard]] bool operator==(const SaveProgramRequest&) const = default;
};

struct GetProgramRequest {
  std::string user_id{};
  std::string program_id{};

  [[nodiscard]] bool operator==(const GetProgramRequest&) const = default;
};

struct ProgramReply {
  bool ok = false;
  PersistenceErrorCode error_code = PersistenceErrorCode::kNone;
  std::string error_message{};
  std::optional<core::Program> program = std::nullopt;
  // Every mesocycle of the program, ascending cycle_number.
  std::vector<core::Mesocycle> mesocycles{};
  std::string error_field_path{};
  std::string error_field_code{};

  [[nodiscard]] bool operator==(const ProgramReply&) const = default;
};

struct ListProgramsRequest {
  std::string user_id{};
  bool include_archived = false;

  [[nodiscard]] bool operator==(const ListProgramsRequest&) const = default;
};

struct ListProgramsReply {
  bool ok = false;
  PersistenceErrorCode error_code = PersistenceErrorCode::kNone;
  std::string error_message{};
  std::vector<core::Program> programs{};

  [[nodiscard]] bool operator==(const ListProgramsReply&) const = default;
};

struct DeleteProgramRequest {
  std::string user_id{};
  std::string program_id{};
  // The stored version the user saw.
  std::int64_t version = 0;

  [[nodiscard]] bool operator==(const DeleteProgramRequest&) const = default;
};

struct DeleteProgramReply {
  bool ok = false;
  PersistenceErrorCode error_code = PersistenceErrorCode::kNone;
  std::string error_message{};
  std::string program_id{};

  [[nodiscard]] bool operator==(const DeleteProgramReply&) const = default;
};

struct AdvanceMesocyclePhaseRequest {
  std::string user_id{};
  std::string program_id{};
  std::string mesocycle_id{};
  core::MesocyclePhase next_phase{core::MesocyclePhase::kUnspecified};
  core::TimestampMs updated_at_epoch_ms = 0;

  [[nodiscard]] bool operator==(const AdvanceMesocyclePhaseRequest&) const = default;
};

struct MesocycleReply {
  bool ok = false;
  PersistenceErrorCode error_code = PersistenceErrorCode::kNone;
  std::string error_message{};
  std::optional<core::Mesocycle> mesocycle = std::nullopt;
  std::int64_t program_version = 0;

  [[nodiscard]] bool operator==(const MesocycleReply&) const = default;
};

// =============================================================================
// User-Scoped Workout Sessions, WAL Checkpointing, and User Data Export
// =============================================================================

// The ledger is append-only: the first stored version of an id stays.
struct AppendWorkoutSessionRequest {
  core::WorkoutSession session{};

  [[nodiscard]] bool operator==(const AppendWorkoutSessionRequest&) const = default;
};

struct WorkoutSessionReply {
  bool ok = false;
  PersistenceErrorCode error_code = PersistenceErrorCode::kNone;
  std::string error_message{};
  // As stored: parent and user IDs filled in, children in stored order, synced.
  std::optional<core::WorkoutSession> session = std::nullopt;
  // False when an identical session was already stored.
  bool inserted = false;
  std::string error_field_path{};
  std::string error_field_code{};

  [[nodiscard]] bool operator==(const WorkoutSessionReply&) const = default;
};

struct AppendScheduleAdjustmentRequest {
  core::ScheduleAdjustment adjustment{};

  [[nodiscard]] bool operator==(const AppendScheduleAdjustmentRequest&) const = default;
};

struct ScheduleAdjustmentReply {
  bool ok = false;
  PersistenceErrorCode error_code = PersistenceErrorCode::kNone;
  std::string error_message{};
  std::optional<core::ScheduleAdjustment> adjustment = std::nullopt;
  // False when an identical adjustment was already stored.
  bool inserted = false;
  std::string error_field_path{};
  std::string error_field_code{};

  [[nodiscard]] bool operator==(const ScheduleAdjustmentReply&) const = default;
};

// =============================================================================
// Hydration Queries over the Workout Ledger
// =============================================================================

struct ExerciseHistoryLimit {
  std::string exercise_ref_id{};
  std::int32_t limit = 0;

  [[nodiscard]] bool operator==(const ExerciseHistoryLimit&) const = default;
};

struct QueryExerciseHistoryRequest {
  std::string user_id{};
  std::vector<ExerciseHistoryLimit> exercises{};

  [[nodiscard]] bool operator==(const QueryExerciseHistoryRequest&) const = default;
};

// One performed exercise with the header of its session.
struct ExerciseHistoryEntry {
  std::string session_id{};
  std::string mesocycle_id{};
  std::string split_day_id{};
  core::MesocyclePhase phase_tag{core::MesocyclePhase::kUnspecified};
  core::TimestampMs started_at_epoch_ms = 0;
  core::PerformedExercise exercise{};
  // Notes on this exercise and notes on the whole session.
  std::vector<core::SessionLogNote> notes{};

  [[nodiscard]] bool operator==(const ExerciseHistoryEntry&) const = default;
};

struct ExerciseHistory {
  std::string exercise_ref_id{};
  // Newest first: started_at, then session id.
  std::vector<ExerciseHistoryEntry> entries{};

  [[nodiscard]] bool operator==(const ExerciseHistory&) const = default;
};

struct QueryExerciseHistoryReply {
  bool ok = false;
  PersistenceErrorCode error_code = PersistenceErrorCode::kNone;
  std::string error_message{};
  // One per requested exercise, in request order, also without entries.
  std::vector<ExerciseHistory> exercises{};

  [[nodiscard]] bool operator==(const QueryExerciseHistoryReply&) const = default;
};

struct QueryLastWorkingSessionsRequest {
  std::string user_id{};
  // The server time, required. Sessions completed after it are left out: the
  // phone's clock was ahead.
  core::TimestampMs as_of_epoch_ms = 0;

  [[nodiscard]] bool operator==(const QueryLastWorkingSessionsRequest&) const = default;
};

struct LastWorkingSession {
  std::string exercise_ref_id{};
  std::string session_id{};

  [[nodiscard]] bool operator==(const LastWorkingSession&) const = default;
};

struct QueryLastWorkingSessionsReply {
  bool ok = false;
  PersistenceErrorCode error_code = PersistenceErrorCode::kNone;
  std::string error_message{};
  // Every exercise with a working set (at least one completed rep) on record by
  // as_of, by exercise_ref_id.
  std::vector<LastWorkingSession> exercises{};
  // The sessions named above, whole, each once, oldest first.
  std::vector<core::WorkoutSession> sessions{};

  [[nodiscard]] bool operator==(const QueryLastWorkingSessionsReply&) const = default;
};

struct QueryLatestMesocycleRecordsRequest {
  std::string user_id{};
  std::string mesocycle_id{};
  // The server time, required. Sessions completed and days skipped after it are
  // left out: the phone's clock was ahead.
  core::TimestampMs as_of_epoch_ms = 0;

  [[nodiscard]] bool operator==(const QueryLatestMesocycleRecordsRequest&) const = default;
};

struct QueryLatestMesocycleRecordsReply {
  bool ok = false;
  PersistenceErrorCode error_code = PersistenceErrorCode::kNone;
  std::string error_message{};
  // Newest by started_at.
  std::optional<core::WorkoutSession> session = std::nullopt;
  // Newest skipped_day by created_at.
  std::optional<core::ScheduleAdjustment> skipped_day = std::nullopt;

  [[nodiscard]] bool operator==(const QueryLatestMesocycleRecordsReply&) const = default;
};

struct QuerySessionsWindowRequest {
  std::string user_id{};
  core::TimestampMs since_epoch_ms = 0;
  core::TimestampMs until_epoch_ms = std::numeric_limits<core::TimestampMs>::max();

  [[nodiscard]] bool operator==(const QuerySessionsWindowRequest&) const = default;
};

struct QuerySessionsWindowReply {
  bool ok = false;
  PersistenceErrorCode error_code = PersistenceErrorCode::kNone;
  std::string error_message{};
  std::vector<core::WorkoutSession> sessions{};

  [[nodiscard]] bool operator==(const QuerySessionsWindowReply&) const = default;
};

struct CheckpointWalRequest {
  bool truncate = true;

  [[nodiscard]] bool operator==(const CheckpointWalRequest&) const = default;
};

struct CheckpointWalReply {
  bool ok = false;
  PersistenceErrorCode error_code = PersistenceErrorCode::kNone;
  std::string error_message{};
  std::int32_t log_frames = 0;
  std::int32_t checkpointed_frames = 0;

  [[nodiscard]] bool operator==(const CheckpointWalReply&) const = default;
};

struct ExportUserDataRequest {
  std::string user_id{};

  [[nodiscard]] bool operator==(const ExportUserDataRequest&) const = default;
};

struct ExportUserDataReply {
  bool ok = false;
  PersistenceErrorCode error_code = PersistenceErrorCode::kNone;
  std::string error_message{};
  std::string json_payload{};

  [[nodiscard]] bool operator==(const ExportUserDataReply&) const = default;
};

// =============================================================================
// Persistence Bus Events
// =============================================================================

struct MigrationApplied {
  std::string version{};
  core::TimestampMs applied_at_epoch_ms = 0;

  [[nodiscard]] bool operator==(const MigrationApplied&) const = default;
};

struct PersistenceStarted {
  std::string db_path{};
  std::string latest_migration{};
  std::size_t applied_migrations_count = 0;

  [[nodiscard]] bool operator==(const PersistenceStarted&) const = default;
};

struct WalCheckpointed {
  std::int32_t log_frames = 0;
  std::int32_t checkpointed_frames = 0;
  bool truncated = false;

  [[nodiscard]] bool operator==(const WalCheckpointed&) const = default;
};

}  // namespace lift_lab::persistence

#endif  // LIFT_LAB_SYSTEMS_PERSISTENCE_PERSISTENCE_TYPES_HPP_
