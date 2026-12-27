#ifndef LIFT_LAB_SYSTEMS_PERSISTENCE_SQLITE_STORE_HPP_
#define LIFT_LAB_SYSTEMS_PERSISTENCE_SQLITE_STORE_HPP_

#include <cstdint>
#include <filesystem>
#include <mutex>
#include <string>
#include <string_view>
#include <vector>

#include "systems/persistence/persistence_types.hpp"

struct sqlite3;

namespace lift_lab::persistence {

struct AppliedMigrationRecord {
  std::string version{};
  core::TimestampMs applied_at_epoch_ms = 0;

  [[nodiscard]] bool operator==(const AppliedMigrationRecord&) const = default;
};

struct MigrationRunResult {
  std::vector<AppliedMigrationRecord> newly_applied{};
  std::string latest_version{};
  std::size_t total_applied = 0;

  [[nodiscard]] bool operator==(const MigrationRunResult&) const = default;
};

struct WalCheckpointResult {
  std::int32_t log_frames = 0;
  std::int32_t checkpointed_frames = 0;

  [[nodiscard]] bool operator==(const WalCheckpointResult&) const = default;
};

class SqliteStore {
 public:
  SqliteStore() = default;
  ~SqliteStore();

  SqliteStore(const SqliteStore&) = delete;
  SqliteStore& operator=(const SqliteStore&) = delete;
  SqliteStore(SqliteStore&&) = delete;
  SqliteStore& operator=(SqliteStore&&) = delete;

  [[nodiscard]] PersistenceResult<void> open(const PersistenceOptions& options);
  [[nodiscard]] PersistenceResult<void> close();
  [[nodiscard]] bool is_open() const;

  [[nodiscard]] PersistenceResult<MigrationRunResult> run_migrations(
      const std::filesystem::path& migrations_dir);

  [[nodiscard]] PersistenceResult<std::string> pragma_string(std::string_view pragma_name);
  [[nodiscard]] PersistenceResult<std::int64_t> pragma_int(std::string_view pragma_name);

  [[nodiscard]] SeedMuscleGroupsReply seed_muscle_groups(const SeedMuscleGroupsRequest& request);
  [[nodiscard]] ListMuscleGroupsReply list_muscle_groups();

  [[nodiscard]] SeedMasterExercisesReply seed_master_exercises(
      const SeedMasterExercisesRequest& request);
  [[nodiscard]] MasterExerciseReply append_master_exercise(
      const AppendMasterExerciseRequest& request);
  [[nodiscard]] MasterExerciseReply get_master_exercise(const GetMasterExerciseRequest& request);
  [[nodiscard]] ListMasterExercisesReply list_master_exercises(
      const ListMasterExercisesRequest& request);

  [[nodiscard]] UserExerciseOverlayReply upsert_user_exercise_overlay(
      const UpsertUserExerciseOverlayRequest& request);
  [[nodiscard]] ListUserExerciseOverlaysReply list_user_exercise_overlays(
      const ListUserExerciseOverlaysRequest& request);

  [[nodiscard]] EquipmentSetupProfileReply save_equipment_setup_profile(
      const SaveEquipmentSetupProfileRequest& request);
  [[nodiscard]] ListEquipmentSetupProfilesReply list_equipment_setup_profiles(
      const ListEquipmentSetupProfilesRequest& request);

  [[nodiscard]] PinnedNoteReply upsert_pinned_note(const UpsertPinnedNoteRequest& request);
  [[nodiscard]] PinnedNoteReply dismiss_pinned_note(const DismissPinnedNoteRequest& request);
  [[nodiscard]] ListPinnedNotesReply list_pinned_notes(const ListPinnedNotesRequest& request);

  [[nodiscard]] ProgramReply save_program(const SaveProgramRequest& request);
  [[nodiscard]] ProgramReply get_program(const GetProgramRequest& request);
  [[nodiscard]] ListProgramsReply list_programs(const ListProgramsRequest& request);
  [[nodiscard]] DeleteProgramReply delete_program(const DeleteProgramRequest& request);
  [[nodiscard]] MesocycleReply advance_mesocycle_phase(const AdvanceMesocyclePhaseRequest& request);

  [[nodiscard]] WorkoutSessionReply append_workout_session(
      const AppendWorkoutSessionRequest& request);
  [[nodiscard]] ScheduleAdjustmentReply append_schedule_adjustment(
      const AppendScheduleAdjustmentRequest& request);
  [[nodiscard]] QueryExerciseHistoryReply query_exercise_history(
      const QueryExerciseHistoryRequest& request);
  [[nodiscard]] QueryLastWorkingSessionsReply query_last_working_sessions(
      const QueryLastWorkingSessionsRequest& request);
  [[nodiscard]] QueryLatestMesocycleRecordsReply query_latest_mesocycle_records(
      const QueryLatestMesocycleRecordsRequest& request);
  [[nodiscard]] QuerySessionsWindowReply query_sessions_window(
      const QuerySessionsWindowRequest& request);

  [[nodiscard]] PersistenceResult<WalCheckpointResult> checkpoint_wal(bool truncate);
  [[nodiscard]] ExportUserDataReply export_user_data(const ExportUserDataRequest& request);

 private:
  [[nodiscard]] PersistenceResult<void> exec_unlocked(const std::string& sql);
  [[nodiscard]] PersistenceResult<std::optional<core::MasterExercise>> get_master_exercise_unlocked(
      const std::string& exercise_id);
  [[nodiscard]] PersistenceResult<std::optional<core::Program>> get_program_unlocked(
      const std::string& user_id, const std::string& program_id);
  [[nodiscard]] PersistenceResult<std::vector<core::Mesocycle>> list_mesocycles_unlocked(
      const std::string& user_id, const std::string& program_id);
  [[nodiscard]] PersistenceResult<std::vector<core::Program>> list_programs_unlocked(
      const std::string& user_id, bool include_archived);
  [[nodiscard]] PersistenceResult<std::optional<core::Mesocycle>> get_mesocycle_unlocked(
      const std::string& user_id, const std::string& program_id, const std::string& mesocycle_id);
  [[nodiscard]] PersistenceResult<std::vector<core::WorkoutSession>> query_sessions_window_unlocked(
      const std::string& user_id, core::TimestampMs since_epoch_ms,
      core::TimestampMs until_epoch_ms);
  [[nodiscard]] PersistenceResult<std::optional<core::WorkoutSession>> load_session_unlocked(
      const std::string& user_id, const std::string& session_id);
  [[nodiscard]] PersistenceResult<std::string> latest_migration_version_unlocked();

  mutable std::mutex mutex_;
  sqlite3* db_ = nullptr;
  std::filesystem::path db_path_{};
};

}  // namespace lift_lab::persistence

#endif  // LIFT_LAB_SYSTEMS_PERSISTENCE_SQLITE_STORE_HPP_
