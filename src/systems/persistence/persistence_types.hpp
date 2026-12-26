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
  }
  return "unknown_persistence_error";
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

struct SaveWorkoutSessionRequest {
  core::WorkoutSession session{};

  [[nodiscard]] bool operator==(const SaveWorkoutSessionRequest&) const = default;
};

struct WorkoutSessionReply {
  bool ok = false;
  PersistenceErrorCode error_code = PersistenceErrorCode::kNone;
  std::string error_message{};
  std::optional<core::WorkoutSession> session = std::nullopt;

  [[nodiscard]] bool operator==(const WorkoutSessionReply&) const = default;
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
