#ifndef LIFT_LAB_SYSTEMS_CATALOG_PROGRAM_CATALOG_PROGRAM_TYPES_HPP_
#define LIFT_LAB_SYSTEMS_CATALOG_PROGRAM_CATALOG_PROGRAM_TYPES_HPP_

#include <ws/error/error.h>

#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <lift_core/core_types.hpp>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

namespace lift_lab::catalog_program {

enum class CatalogErrorCode : std::uint8_t {
  kNone = 0,
  kInvalidArgument = 1,
  kValidationFailed = 2,
  kBenchmarkEligibilityViolation = 3,
  kImmutableViolation = 4,
  kNotFound = 5,
  kAlreadyExists = 6,
  kPersistenceError = 7,
  kNotRunning = 8,
  kVersionConflict = 9,
  kProgramHasHistory = 10,
};

using CatalogError = ws::Error<CatalogErrorCode>;

template <typename T>
using CatalogResult = ws::Result<T, CatalogErrorCode>;

[[nodiscard]] constexpr std::string_view to_string(CatalogErrorCode code) noexcept {
  switch (code) {
    case CatalogErrorCode::kNone:
      return "none";
    case CatalogErrorCode::kInvalidArgument:
      return "invalid_argument";
    case CatalogErrorCode::kValidationFailed:
      return "validation_failed";
    case CatalogErrorCode::kBenchmarkEligibilityViolation:
      return "benchmark_eligibility_violation";
    case CatalogErrorCode::kImmutableViolation:
      return "immutable_violation";
    case CatalogErrorCode::kNotFound:
      return "not_found";
    case CatalogErrorCode::kAlreadyExists:
      return "already_exists";
    case CatalogErrorCode::kPersistenceError:
      return "persistence_error";
    case CatalogErrorCode::kNotRunning:
      return "not_running";
    case CatalogErrorCode::kVersionConflict:
      return "version_conflict";
    case CatalogErrorCode::kProgramHasHistory:
      return "program_has_history";
  }
  return "unknown_catalog_error";
}

struct FieldValidationIssue {
  std::string field_path{};
  std::string code{};
  std::string message{};

  [[nodiscard]] bool operator==(const FieldValidationIssue&) const = default;
};

struct CatalogProgramOptions {
  std::filesystem::path seed_file_path = "config/master_exercises_seed.json";
  bool seed_on_start = true;
  std::uint32_t bus_request_timeout_ms = 2000;

  [[nodiscard]] bool operator==(const CatalogProgramOptions&) const = default;
};

// =============================================================================
// Bus Request / Reply Contracts (1-to-1 with schemas/proto/catalog_api.proto)
// =============================================================================

struct ListMuscleGroupsRequest {
  [[nodiscard]] bool operator==(const ListMuscleGroupsRequest&) const = default;
};

struct ListMuscleGroupsReply {
  bool ok = false;
  CatalogErrorCode error_code = CatalogErrorCode::kNone;
  std::string error_message{};
  std::vector<FieldValidationIssue> field_errors{};
  std::vector<core::MuscleGroup> muscle_groups{};

  [[nodiscard]] bool operator==(const ListMuscleGroupsReply&) const = default;
};

struct ListExercisesRequest {
  std::string user_id{};
  std::optional<std::string> muscle_group_id = std::nullopt;
  bool include_archived = false;
  std::optional<std::string> search_query = std::nullopt;

  [[nodiscard]] bool operator==(const ListExercisesRequest&) const = default;
};

struct ListExercisesReply {
  bool ok = false;
  CatalogErrorCode error_code = CatalogErrorCode::kNone;
  std::string error_message{};
  std::vector<FieldValidationIssue> field_errors{};
  std::vector<core::MasterExercise> master_exercises{};
  std::vector<core::UserExerciseOverlay> overlays{};
  std::vector<core::EquipmentSetupProfile> equipment_profiles{};
  std::vector<core::PinnedNote> pinned_notes{};

  [[nodiscard]] bool operator==(const ListExercisesReply&) const = default;
};

struct AppendMasterExerciseRequest {
  core::MasterExercise exercise{};

  [[nodiscard]] bool operator==(const AppendMasterExerciseRequest&) const = default;
};

struct AppendMasterExerciseReply {
  bool ok = false;
  CatalogErrorCode error_code = CatalogErrorCode::kNone;
  std::string error_message{};
  std::vector<FieldValidationIssue> field_errors{};
  std::optional<core::MasterExercise> exercise = std::nullopt;

  [[nodiscard]] bool operator==(const AppendMasterExerciseReply&) const = default;
};

struct UpsertUserExerciseOverlayRequest {
  core::UserExerciseOverlay overlay{};

  [[nodiscard]] bool operator==(const UpsertUserExerciseOverlayRequest&) const = default;
};

struct UpsertUserExerciseOverlayReply {
  bool ok = false;
  CatalogErrorCode error_code = CatalogErrorCode::kNone;
  std::string error_message{};
  std::vector<FieldValidationIssue> field_errors{};
  std::optional<core::UserExerciseOverlay> overlay = std::nullopt;
  // The stored row was newer: nothing was written and the stored row is returned.
  bool kept_newer = false;

  [[nodiscard]] bool operator==(const UpsertUserExerciseOverlayReply&) const = default;
};

struct SaveEquipmentSetupProfileRequest {
  core::EquipmentSetupProfile profile{};

  [[nodiscard]] bool operator==(const SaveEquipmentSetupProfileRequest&) const = default;
};

struct SaveEquipmentSetupProfileReply {
  bool ok = false;
  CatalogErrorCode error_code = CatalogErrorCode::kNone;
  std::string error_message{};
  std::vector<FieldValidationIssue> field_errors{};
  std::optional<core::EquipmentSetupProfile> profile = std::nullopt;
  // The stored row was newer: nothing was written and the stored row is returned.
  bool kept_newer = false;

  [[nodiscard]] bool operator==(const SaveEquipmentSetupProfileReply&) const = default;
};

// Note: On UpsertPinnedNoteRequest, if note.status is kUnspecified,
// CatalogProgramSystem normalizes it to PinnedNoteStatus::kActive before persisting.
struct UpsertPinnedNoteRequest {
  core::PinnedNote note{};

  [[nodiscard]] bool operator==(const UpsertPinnedNoteRequest&) const = default;
};

struct UpsertPinnedNoteReply {
  bool ok = false;
  CatalogErrorCode error_code = CatalogErrorCode::kNone;
  std::string error_message{};
  std::vector<FieldValidationIssue> field_errors{};
  std::optional<core::PinnedNote> note = std::nullopt;
  // The stored row was newer: nothing was written and the stored row is returned.
  bool kept_newer = false;

  [[nodiscard]] bool operator==(const UpsertPinnedNoteReply&) const = default;
};

struct DismissPinnedNoteRequest {
  std::string user_id{};
  std::string note_id{};
  core::TimestampMs updated_at_epoch_ms = 0;

  [[nodiscard]] bool operator==(const DismissPinnedNoteRequest&) const = default;
};

struct DismissPinnedNoteReply {
  bool ok = false;
  CatalogErrorCode error_code = CatalogErrorCode::kNone;
  std::string error_message{};
  std::vector<FieldValidationIssue> field_errors{};
  std::optional<core::PinnedNote> note = std::nullopt;

  [[nodiscard]] bool operator==(const DismissPinnedNoteReply&) const = default;
};

struct ListProgramsRequest {
  std::string user_id{};
  bool include_archived = false;

  [[nodiscard]] bool operator==(const ListProgramsRequest&) const = default;
};

struct ListProgramsReply {
  bool ok = false;
  CatalogErrorCode error_code = CatalogErrorCode::kNone;
  std::string error_message{};
  std::vector<FieldValidationIssue> field_errors{};
  std::vector<core::Program> programs{};

  [[nodiscard]] bool operator==(const ListProgramsReply&) const = default;
};

struct GetProgramRequest {
  std::string user_id{};
  std::string program_id{};

  [[nodiscard]] bool operator==(const GetProgramRequest&) const = default;
};

struct GetProgramReply {
  bool ok = false;
  CatalogErrorCode error_code = CatalogErrorCode::kNone;
  std::string error_message{};
  std::vector<FieldValidationIssue> field_errors{};
  std::optional<core::Program> program = std::nullopt;
  std::vector<core::MuscleGroupBalanceState> planned_balance{};
  // Every mesocycle of the program, ascending cycle_number.
  std::vector<core::Mesocycle> mesocycles{};

  [[nodiscard]] bool operator==(const GetProgramReply&) const = default;
};

struct CreateOrUpdateProgramRequest {
  core::Program program{};

  [[nodiscard]] bool operator==(const CreateOrUpdateProgramRequest&) const = default;
};

struct CreateOrUpdateProgramReply {
  bool ok = false;
  CatalogErrorCode error_code = CatalogErrorCode::kNone;
  std::string error_message{};
  std::vector<FieldValidationIssue> field_errors{};
  std::optional<core::Program> program = std::nullopt;
  std::vector<core::MuscleGroupBalanceState> planned_balance{};
  // Every mesocycle of the program, ascending cycle_number.
  std::vector<core::Mesocycle> mesocycles{};

  [[nodiscard]] bool operator==(const CreateOrUpdateProgramReply&) const = default;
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
  CatalogErrorCode error_code = CatalogErrorCode::kNone;
  std::string error_message{};
  std::vector<FieldValidationIssue> field_errors{};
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

struct AdvanceMesocyclePhaseReply {
  bool ok = false;
  CatalogErrorCode error_code = CatalogErrorCode::kNone;
  std::string error_message{};
  std::vector<FieldValidationIssue> field_errors{};
  std::optional<core::Mesocycle> mesocycle = std::nullopt;
  std::int64_t program_version = 0;

  [[nodiscard]] bool operator==(const AdvanceMesocyclePhaseReply&) const = default;
};

struct PreviewProgramBalanceRequest {
  core::Program program{};

  [[nodiscard]] bool operator==(const PreviewProgramBalanceRequest&) const = default;
};

struct PreviewProgramBalanceReply {
  bool ok = false;
  CatalogErrorCode error_code = CatalogErrorCode::kNone;
  std::string error_message{};
  std::vector<FieldValidationIssue> field_errors{};
  std::vector<core::MuscleGroupBalanceState> planned_balance{};

  [[nodiscard]] bool operator==(const PreviewProgramBalanceReply&) const = default;
};

// =============================================================================
// Bus Events (source: "catalog_program")
// =============================================================================

struct MasterCatalogSeeded {
  std::string seed_file_path{};
  std::size_t muscle_groups_inserted = 0;
  std::size_t muscle_groups_total = 0;
  std::size_t exercises_inserted = 0;
  std::size_t exercises_skipped = 0;
  std::size_t exercises_total = 0;
  std::size_t muscle_groups_updated = 0;
  // Seed entries that differ from the stored append-only row, which was kept.
  std::vector<std::string> conflicting_exercise_ids{};

  [[nodiscard]] bool operator==(const MasterCatalogSeeded&) const = default;
};

struct MasterExerciseAppended {
  std::string exercise_id{};
  std::string canonical_name{};
  std::string primary_muscle_group_id{};
  bool is_benchmark_eligible = false;

  [[nodiscard]] bool operator==(const MasterExerciseAppended&) const = default;
};

struct UserOverlayUpdated {
  std::string user_id{};
  std::string exercise_ref_id{};
  bool is_custom = false;
  bool is_archived = false;
  std::int64_t version = 0;

  [[nodiscard]] bool operator==(const UserOverlayUpdated&) const = default;
};

struct EquipmentProfileSaved {
  std::string user_id{};
  std::string profile_id{};
  std::string exercise_ref_id{};
  bool is_default = false;
  std::int64_t version = 0;

  [[nodiscard]] bool operator==(const EquipmentProfileSaved&) const = default;
};

struct PinnedNoteUpdated {
  std::string user_id{};
  std::string note_id{};
  std::string exercise_ref_id{};
  core::PinnedNoteStatus status{core::PinnedNoteStatus::kUnspecified};
  std::int64_t version = 0;

  [[nodiscard]] bool operator==(const PinnedNoteUpdated&) const = default;
};

struct ProgramUpdated {
  std::string user_id{};
  std::string program_id{};
  std::string name{};
  core::ProgramStatus status{core::ProgramStatus::kUnspecified};
  std::size_t split_day_count = 0;

  [[nodiscard]] bool operator==(const ProgramUpdated&) const = default;
};

struct ProgramDeleted {
  std::string user_id{};
  std::string program_id{};

  [[nodiscard]] bool operator==(const ProgramDeleted&) const = default;
};

struct MesocyclePhaseAdvanced {
  std::string user_id{};
  std::string program_id{};
  std::string mesocycle_id{};
  core::MesocyclePhase previous_phase{core::MesocyclePhase::kUnspecified};
  core::MesocyclePhase next_phase{core::MesocyclePhase::kUnspecified};

  [[nodiscard]] bool operator==(const MesocyclePhaseAdvanced&) const = default;
};

struct CatalogValidationFailed {
  std::string operation{};
  std::string user_id{};
  CatalogErrorCode error_code = CatalogErrorCode::kValidationFailed;
  std::string message{};
  std::vector<FieldValidationIssue> field_errors{};

  [[nodiscard]] bool operator==(const CatalogValidationFailed&) const = default;
};

}  // namespace lift_lab::catalog_program

#endif  // LIFT_LAB_SYSTEMS_CATALOG_PROGRAM_CATALOG_PROGRAM_TYPES_HPP_
