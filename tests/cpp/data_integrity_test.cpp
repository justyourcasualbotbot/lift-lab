// Regression tests for the data-integrity rules enforced by SqliteStore, against real SQLite.

#include <sqlite3.h>
#include <unistd.h>

#include <atomic>
#include <catch2/catch_test_macros.hpp>
#include <chrono>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <nlohmann/json.hpp>
#include <optional>
#include <stdexcept>
#include <string>
#include <system_error>
#include <vector>

#include "systems/persistence/sqlite_store.hpp"

namespace {

using namespace lift_lab;
using namespace lift_lab::persistence;

constexpr core::TimestampMs kT0 = 1700000000000LL;

class TempDir {
 public:
  TempDir() {
    static std::atomic<std::uint64_t> counter{0};
    const auto suffix =
        std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()) + "_" +
        std::to_string(++counter);
    path_ = std::filesystem::temp_directory_path() / ("lift_lab_integrity_test_" + suffix);
    std::filesystem::create_directories(path_);
  }

  ~TempDir() {
    std::error_code ec;
    std::filesystem::remove_all(path_, ec);
  }

  TempDir(const TempDir&) = delete;
  TempDir& operator=(const TempDir&) = delete;

  [[nodiscard]] const std::filesystem::path& path() const noexcept { return path_; }

 private:
  std::filesystem::path path_;
};

template <typename T>
[[nodiscard]] const T& require_present(const std::optional<T>& opt) {
  REQUIRE(opt.has_value());
  if (!opt.has_value()) {
    throw std::runtime_error("expected optional value to be present");
  }
  return *opt;
}

[[nodiscard]] std::filesystem::path migrations_dir() {
  if (std::filesystem::exists("migrations/0001_initial.sql")) {
    return {"migrations"};
  }
  return {"../../migrations"};
}

[[nodiscard]] core::MuscleGroup chest_group() {
  return core::MuscleGroup{
      .id = "chest",
      .name = "Chest",
      .region = core::MuscleRegion::kUpperPush,
      .default_recovery_hours = 48,
      .default_min_freq_per_week = 2,
      .default_max_freq_per_week = 4,
  };
}

[[nodiscard]] core::MasterExercise bench_exercise() {
  return core::MasterExercise{
      .id = "ex-bench",
      .canonical_name = "Bench Press",
      .movement_pattern = core::MovementPattern::kHorizontalPush,
      .equipment_category = core::EquipmentCategory::kBarbell,
      .primary_muscle_group_id = "chest",
      .secondary_muscles = {},
      .is_benchmark_eligible = true,
      .biomechanical_profile = "flat_press",
      .created_at_epoch_ms = kT0,
  };
}

void open_store(SqliteStore& store, const std::filesystem::path& db_path,
                const std::filesystem::path& migrations) {
  REQUIRE(
      store.open(PersistenceOptions{.db_path = db_path, .migrations_dir = migrations}).has_value());
  REQUIRE(store.run_migrations(migrations).has_value());
}

// A migrated on-disk store holding one muscle group and one master exercise.
struct Fixture {
  Fixture() {
    open_store(store, dir.path() / "integrity.db", migrations_dir());
    REQUIRE(store.seed_muscle_groups({.muscle_groups = {chest_group()}}).ok);
    REQUIRE(store.seed_master_exercises({.exercises = {bench_exercise()}}).ok);
  }

  TempDir dir;
  SqliteStore store;
};

[[nodiscard]] core::Program make_program(const std::string& program_id,
                                         const std::string& mesocycle_id) {
  core::ProgramExerciseSlot slot{
      .id = program_id + "-slot",
      .split_day_id = program_id + "-day",
      .order_index = 0,
      .exercise_ref_id = "ex-bench",
      .equipment_profile_id = std::nullopt,
      .structural_type = core::ExerciseStructuralType::kStandard,
      .superset_group_id = std::nullopt,
      .is_benchmark = false,
      .planned_warmups = {},
      .target_sets = 3,
      .target_rep_spec = core::TargetRepSpec::from_rep_range(6, 10),
      .starting_weight_kg = 80.0,
      .weight_unit = core::WeightUnit::kKg,
      .default_intensifier = core::IntensifierType::kNone,
      .program_comments = {},
  };
  return core::Program{
      .id = program_id,
      .user_id = "u1",
      .name = "Program",
      .goal = "Goal",
      .status = core::ProgramStatus::kActive,
      .history_window_x = 4,
      .created_at_epoch_ms = kT0,
      .updated_at_epoch_ms = kT0,
      .split_days = {core::WorkoutSplitDay{.id = program_id + "-day",
                                           .program_id = program_id,
                                           .day_index = 0,
                                           .name = "Day",
                                           .target_muscle_group_ids = {"chest"},
                                           .slots = {slot}}},
      .active_mesocycle =
          core::Mesocycle{
              .id = mesocycle_id,
              .program_id = program_id,
              .user_id = "u1",
              .cycle_number = 1,
              .current_phase = core::MesocyclePhase::kInitial,
              .phase_week_plan =
                  {.initial_weeks = 2, .intense_weeks = 3, .deload_weeks = 1, .benchmark_weeks = 1},
              .start_date_epoch_ms = kT0,
              .end_date_epoch_ms = std::nullopt,
              .benchmark_discontinuous = true,
          },
  };
}

[[nodiscard]] core::Program must_save(SqliteStore& store, const core::Program& program) {
  const auto reply = store.save_program({.program = program});
  REQUIRE(reply.ok);
  return require_present(reply.program);
}

// "field_path code" of a rejected save, else empty.
[[nodiscard]] std::string rejection_of(SqliteStore& store, const core::Program& program) {
  const auto reply = store.save_program({.program = program});
  return reply.ok ? std::string{} : reply.error_field_path + " " + reply.error_field_code;
}

[[nodiscard]] core::Program must_load(SqliteStore& store, const std::string& program_id) {
  const auto reply = store.get_program({.user_id = "u1", .program_id = program_id});
  REQUIRE(reply.ok);
  return require_present(reply.program);
}

[[nodiscard]] MesocycleReply advance(SqliteStore& store, const std::string& program_id,
                                     const std::string& mesocycle_id, core::MesocyclePhase next,
                                     core::TimestampMs at) {
  return store.advance_mesocycle_phase({.user_id = "u1",
                                        .program_id = program_id,
                                        .mesocycle_id = mesocycle_id,
                                        .next_phase = next,
                                        .updated_at_epoch_ms = at});
}

void advance_to_benchmark(SqliteStore& store, const std::string& program_id,
                          const std::string& mesocycle_id, core::TimestampMs at) {
  for (const auto next : {core::MesocyclePhase::kIntense, core::MesocyclePhase::kDeload,
                          core::MesocyclePhase::kBenchmark}) {
    REQUIRE(advance(store, program_id, mesocycle_id, next, at).ok);
  }
}

[[nodiscard]] core::Mesocycle& mesocycle_of(core::Program& program) {
  if (!program.active_mesocycle.has_value()) {
    throw std::runtime_error("expected an active mesocycle");
  }
  return *program.active_mesocycle;
}

[[nodiscard]] core::EquipmentSetupProfile make_profile(const std::string& id, std::int64_t version,
                                                       core::TimestampMs updated_at,
                                                       bool is_default) {
  return core::EquipmentSetupProfile{
      .id = id,
      .user_id = "u1",
      .exercise_ref_id = "ex-bench",
      .profile_name = id + " v" + std::to_string(version),
      .is_default = is_default,
      .attributes = {},
      .load_increment_kg = 2.5,
      .updated_at_epoch_ms = updated_at,
      .version = version,
  };
}

[[nodiscard]] core::PinnedNote make_note(std::int64_t version, core::TimestampMs updated_at) {
  return core::PinnedNote{
      .id = "note-1",
      .user_id = "u1",
      .exercise_ref_id = "ex-bench",
      .program_id = std::nullopt,
      .content = "cue",
      .status = core::PinnedNoteStatus::kActive,
      .updated_at_epoch_ms = updated_at,
      .version = version,
  };
}

[[nodiscard]] core::UserExerciseOverlay make_overlay(const std::string& name, std::int64_t version,
                                                     core::TimestampMs updated_at) {
  return core::UserExerciseOverlay{
      .exercise_ref_id = "ex-bench",
      .user_id = "u1",
      .master_exercise_id = "ex-bench",
      .is_custom = false,
      .custom_name = name,
      .custom_primary_muscle_id = std::nullopt,
      .custom_secondary_muscles = {},
      .is_benchmark_eligible_override = std::nullopt,
      .is_archived = false,
      .updated_at_epoch_ms = updated_at,
      .version = version,
  };
}

void copy_migration(const std::filesystem::path& target_dir, const std::string& name) {
  std::filesystem::create_directories(target_dir);
  std::filesystem::copy_file(migrations_dir() / name, target_dir / name);
}

[[nodiscard]] bool exec_sql(const std::filesystem::path& db_path, const std::string& sql) {
  sqlite3* db = nullptr;
  const bool opened = sqlite3_open(db_path.string().c_str(), &db) == SQLITE_OK;
  const bool ran = opened && sqlite3_exec(db, sql.c_str(), nullptr, nullptr, nullptr) == SQLITE_OK;
  sqlite3_close(db);
  return ran;
}

}  // namespace

TEST_CASE("Upgrading a 0001 database keeps its data and starts programs at version 1",
          "[persistence][migrations][integrity]") {
  const TempDir dir;
  const auto db_path = dir.path() / "upgrade.db";
  const auto old_migrations = dir.path() / "v1";
  copy_migration(old_migrations, "0001_initial.sql");
  {
    SqliteStore store;
    open_store(store, db_path, old_migrations);
  }
  // Rows as the 0001 build wrote them, including a one-exercise superset and
  // out-of-range values that only saving must reject.
  REQUIRE(exec_sql(
      db_path,
      "INSERT INTO programs VALUES('u1','p1','Old','',2,99,'m1',5,5);"
      "INSERT INTO mesocycles VALUES('u1','m1','p1',1,4,99,3,1,1,5,NULL,0,5);"
      "INSERT INTO workout_split_days VALUES('u1','d1','p1',0,'Day','[]');"
      "INSERT INTO program_exercise_slots VALUES('u1','s1','d1',0,'ex-bench',NULL,4,'g',0,'[]',"
      "40,1,6,500,NULL,9000.0,1,1,'');"));

  SqliteStore store;
  open_store(store, db_path, migrations_dir());
  const core::Program loaded = must_load(store, "p1");
  CHECK(loaded.version == 1);
  CHECK(loaded.history_window_x == 99);
  REQUIRE(loaded.split_days.size() == 1);
  CHECK(loaded.split_days[0].slots[0].target_sets == 40);

  const auto advanced = advance(store, "p1", "m1", core::MesocyclePhase::kInitial, kT0);
  REQUIRE(advanced.ok);
  CHECK(advanced.program_version == 2);
  CHECK(require_present(advanced.mesocycle).cycle_number == 2);
}

TEST_CASE("Program saves are compare-and-set on version", "[persistence][integrity][version]") {
  Fixture f;
  const core::Program draft = make_program("p1", "m1");
  const core::Program created = must_save(f.store, draft);
  CHECK(created.version == 1);

  // A lost create response: the same content with version 0 returns the stored program.
  CHECK(must_save(f.store, draft) == created);

  REQUIRE(advance(f.store, "p1", "m1", core::MesocyclePhase::kIntense, kT0 + 1).ok);

  // The copy loaded before the advance (updated_at 5) used to move the phase back.
  core::Program stale = created;
  stale.updated_at_epoch_ms = 5;
  const auto rejected = f.store.save_program({.program = stale});
  CHECK(!rejected.ok);
  CHECK(rejected.error_code == PersistenceErrorCode::kVersionConflict);
  const core::Program current = must_load(f.store, "p1");
  CHECK(current.version == 2);
  CHECK(require_present(current.active_mesocycle).current_phase == core::MesocyclePhase::kIntense);

  core::Program other_create = draft;
  other_create.name = "Different";
  CHECK(f.store.save_program({.program = other_create}).error_code ==
        PersistenceErrorCode::kVersionConflict);

  core::Program unknown = make_program("p-missing", "m-missing");
  unknown.version = 3;
  CHECK(f.store.save_program({.program = unknown}).error_code == PersistenceErrorCode::kNotFound);

  core::Program update = current;
  update.name = "Renamed";
  update.created_at_epoch_ms = 1;
  update.updated_at_epoch_ms = kT0 + 2;
  const core::Program updated = must_save(f.store, update);
  CHECK(updated.version == 3);
  CHECK(updated.name == "Renamed");
  CHECK(updated.created_at_epoch_ms == kT0);
}

TEST_CASE("Program saves cannot take, duplicate, or rewrite mesocycles",
          "[persistence][integrity][mesocycle]") {
  Fixture f;
  const core::Program first = must_save(f.store, make_program("p1", "m1"));

  // Another program reusing the id used to move the row and empty the first program.
  const auto stolen = f.store.save_program({.program = make_program("p2", "m1")});
  CHECK(!stolen.ok);
  CHECK(stolen.error_code == PersistenceErrorCode::kValidationFailed);
  CHECK(stolen.error_field_path == "program.active_mesocycle.id");
  CHECK(must_load(f.store, "p1").active_mesocycle.has_value());
  CHECK(!f.store.get_program({.user_id = "u1", .program_id = "p2"}).ok);

  core::Program phase = first;
  mesocycle_of(phase).current_phase = core::MesocyclePhase::kDeload;
  CHECK(f.store.save_program({.program = phase}).error_field_path ==
        "program.active_mesocycle.current_phase");

  core::Program cycle = first;
  mesocycle_of(cycle).cycle_number = 7;
  CHECK(f.store.save_program({.program = cycle}).error_field_path ==
        "program.active_mesocycle.cycle_number");

  core::Program ended = first;
  mesocycle_of(ended).end_date_epoch_ms = kT0 + 10;
  CHECK(f.store.save_program({.program = ended}).error_field_path ==
        "program.active_mesocycle.end_date_epoch_ms");

  CHECK(must_load(f.store, "p1") == first);
}

TEST_CASE("A save cannot drop or replace the active mesocycle",
          "[persistence][integrity][mesocycle]") {
  Fixture f;
  const core::Program first = must_save(f.store, make_program("p1", "m1"));

  core::Program omitted = first;
  omitted.active_mesocycle.reset();
  core::Program replaced = first;
  mesocycle_of(replaced).id = "m-other";
  mesocycle_of(replaced).cycle_number = 2;
  CHECK(rejection_of(f.store, omitted) == "program.active_mesocycle.id immutable_field");
  CHECK(rejection_of(f.store, replaced) == "program.active_mesocycle.id immutable_field");
  CHECK(must_load(f.store, "p1") == first);
}

TEST_CASE("A program without an active mesocycle receives its first as cycle 1",
          "[persistence][integrity][mesocycle]") {
  Fixture f;
  core::Program draft = make_program("p1", "m1");
  draft.active_mesocycle.reset();
  core::Program first = must_save(f.store, draft);
  first.active_mesocycle = make_program("p1", "m1").active_mesocycle;

  mesocycle_of(first).cycle_number = 2;
  CHECK(rejection_of(f.store, first) ==
        "program.active_mesocycle.cycle_number invalid_cycle_number");
  mesocycle_of(first).cycle_number = 1;
  CHECK(must_save(f.store, first).active_mesocycle == first.active_mesocycle);
}

TEST_CASE("A program with a detached cycle continues the numbering",
          "[persistence][integrity][mesocycle]") {
  Fixture f;
  core::Program next = must_save(f.store, make_program("p1", "m1"));
  // A database written before the active mesocycle became fixed may hold this.
  REQUIRE(
      exec_sql(f.dir.path() / "integrity.db", "UPDATE programs SET active_mesocycle_id = NULL;"));
  mesocycle_of(next).id = "m2";

  CHECK(rejection_of(f.store, next) ==
        "program.active_mesocycle.cycle_number duplicate_cycle_number");
  mesocycle_of(next).cycle_number = 3;
  CHECK(rejection_of(f.store, next) ==
        "program.active_mesocycle.cycle_number invalid_cycle_number");
  mesocycle_of(next).cycle_number = 2;
  CHECK(require_present(must_save(f.store, next).active_mesocycle).id == "m2");
}

TEST_CASE("Advancing past benchmark opens a new mesocycle and keeps the old one",
          "[persistence][integrity][mesocycle]") {
  Fixture f;
  const core::Program created = must_save(f.store, make_program("p1", "m1"));
  advance_to_benchmark(f.store, "p1", "m1", kT0 + 100);

  // The update is guarded on the expected current phase.
  const auto repeated = advance(f.store, "p1", "m1", core::MesocyclePhase::kBenchmark, kT0 + 150);
  CHECK(repeated.error_code == PersistenceErrorCode::kVersionConflict);

  const auto looped = advance(f.store, "p1", "m1", core::MesocyclePhase::kInitial, kT0 + 200);
  REQUIRE(looped.ok);
  const core::Mesocycle next_cycle = require_present(looped.mesocycle);
  CHECK(next_cycle.id != "m1");
  CHECK(next_cycle.id.size() == 36);
  CHECK(next_cycle.cycle_number == 2);
  CHECK(next_cycle.current_phase == core::MesocyclePhase::kInitial);
  CHECK(next_cycle.phase_week_plan == require_present(created.active_mesocycle).phase_week_plan);
  CHECK(next_cycle.start_date_epoch_ms == kT0 + 200);
  CHECK(!next_cycle.end_date_epoch_ms.has_value());
  CHECK(!next_cycle.benchmark_discontinuous);

  // A double submit must not open a third cycle.
  CHECK(!advance(f.store, "p1", "m1", core::MesocyclePhase::kInitial, kT0 + 201).ok);

  const auto reply = f.store.get_program({.user_id = "u1", .program_id = "p1"});
  REQUIRE(reply.ok);
  REQUIRE(reply.mesocycles.size() == 2);
  CHECK(reply.mesocycles[0].id == "m1");
  CHECK(reply.mesocycles[0].current_phase == core::MesocyclePhase::kBenchmark);
  CHECK(reply.mesocycles[0].end_date_epoch_ms == kT0 + 200);
  CHECK(reply.mesocycles[1] == next_cycle);
  CHECK(require_present(reply.program).active_mesocycle == next_cycle);
  CHECK(require_present(reply.program).version == 5);

  core::Program reopened = require_present(reply.program);
  reopened.active_mesocycle = reply.mesocycles[0];
  CHECK(rejection_of(f.store, reopened) == "program.active_mesocycle.id immutable_field");
  // A database written before the active mesocycle became fixed may have none set.
  REQUIRE(
      exec_sql(f.dir.path() / "integrity.db", "UPDATE programs SET active_mesocycle_id = NULL;"));
  CHECK(rejection_of(f.store, reopened) == "program.active_mesocycle.id mesocycle_closed");

  const auto exported = f.store.export_user_data({.user_id = "u1"});
  REQUIRE(exported.ok);
  const auto doc = nlohmann::json::parse(exported.json_payload);
  CHECK(doc.at("user_data").at("mesocycles").size() == 2);
}

TEST_CASE("Overlays and pinned notes keep the newest version", "[persistence][integrity][lww]") {
  Fixture f;
  REQUIRE(f.store.upsert_user_exercise_overlay({.overlay = make_overlay("nine", 9, kT0)}).ok);
  const auto old_overlay =
      f.store.upsert_user_exercise_overlay({.overlay = make_overlay("two", 2, kT0 + 50)});
  REQUIRE(old_overlay.ok);
  CHECK(old_overlay.kept_newer);
  CHECK(require_present(old_overlay.overlay).custom_name == "nine");
  CHECK(
      !f.store.upsert_user_exercise_overlay({.overlay = make_overlay("nine", 9, kT0)}).kept_newer);
  CHECK(!f.store.upsert_user_exercise_overlay({.overlay = make_overlay("later", 9, kT0 + 1)})
             .kept_newer);

  REQUIRE(f.store.upsert_pinned_note({.note = make_note(1, kT0)}).ok);
  REQUIRE(f.store
              .dismiss_pinned_note(
                  {.user_id = "u1", .note_id = "note-1", .updated_at_epoch_ms = kT0 + 5})
              .ok);
  // Re-sending version 1 used to make the dismissed note active again.
  const auto resent = f.store.upsert_pinned_note({.note = make_note(1, kT0)});
  REQUIRE(resent.ok);
  CHECK(resent.kept_newer);
  CHECK(require_present(resent.note).status == core::PinnedNoteStatus::kDismissed);
  CHECK(f.store.list_pinned_notes({.user_id = "u1"}).notes.empty());
}

TEST_CASE("Equipment profiles keep the newest version and its default flag",
          "[persistence][integrity][lww]") {
  Fixture f;
  REQUIRE(f.store.save_equipment_setup_profile({.profile = make_profile("a", 9, kT0, true)}).ok);
  REQUIRE(
      f.store.save_equipment_setup_profile({.profile = make_profile("b", 1, kT0 + 10, false)}).ok);

  const auto older =
      f.store.save_equipment_setup_profile({.profile = make_profile("a", 2, kT0 + 99, false)});
  REQUIRE(older.ok);
  CHECK(older.kept_newer);
  CHECK(require_present(older.profile).version == 9);
  CHECK(require_present(older.profile).is_default);

  // A losing write must not take the default flag from a sibling.
  const auto losing =
      f.store.save_equipment_setup_profile({.profile = make_profile("b", 0, kT0 + 99, true)});
  CHECK(losing.kept_newer);
  auto listed = f.store.list_equipment_setup_profiles({.user_id = "u1"});
  REQUIRE(listed.profiles.size() == 2);
  CHECK(listed.profiles[0].id == "a");
  CHECK(listed.profiles[0].is_default);

  // Clearing a sibling default makes that sibling newer.
  REQUIRE(
      f.store.save_equipment_setup_profile({.profile = make_profile("b", 2, kT0 + 20, true)}).ok);
  listed = f.store.list_equipment_setup_profiles({.user_id = "u1"});
  REQUIRE(listed.profiles.size() == 2);
  CHECK(listed.profiles[1].id == "a");
  CHECK(!listed.profiles[1].is_default);
  CHECK(listed.profiles[1].version == 10);
  CHECK(listed.profiles[1].updated_at_epoch_ms == kT0 + 20);
  CHECK(f.store.save_equipment_setup_profile({.profile = make_profile("a", 9, kT0, true)})
            .kept_newer);
}

TEST_CASE("Profiles and notes cannot move to another exercise", "[persistence][integrity]") {
  Fixture f;
  REQUIRE(f.store.save_equipment_setup_profile({.profile = make_profile("a", 1, kT0, false)}).ok);
  core::EquipmentSetupProfile moved = make_profile("a", 2, kT0 + 1, false);
  moved.exercise_ref_id = "ex-other";
  const auto profile_reply = f.store.save_equipment_setup_profile({.profile = moved});
  CHECK(profile_reply.error_code == PersistenceErrorCode::kValidationFailed);
  CHECK(profile_reply.error_field_path == "equipment_setup_profile.exercise_ref_id");

  REQUIRE(f.store.upsert_pinned_note({.note = make_note(1, kT0)}).ok);
  core::PinnedNote moved_note = make_note(2, kT0 + 1);
  moved_note.exercise_ref_id = "ex-other";
  const auto note_reply = f.store.upsert_pinned_note({.note = moved_note});
  CHECK(note_reply.error_code == PersistenceErrorCode::kValidationFailed);
  CHECK(note_reply.error_field_path == "pinned_note.exercise_ref_id");
}

TEST_CASE("Reseeding updates edited muscle groups and keeps edited master exercises",
          "[persistence][integrity][seed]") {
  Fixture f;
  core::MuscleGroup renamed = chest_group();
  renamed.name = "Pecs";
  renamed.default_recovery_hours = 60;
  core::MasterExercise edited = bench_exercise();
  edited.biomechanical_profile = "reworded";

  const auto groups = f.store.seed_muscle_groups({.muscle_groups = {renamed}});
  REQUIRE(groups.ok);
  CHECK(groups.inserted_count == 0);
  CHECK(groups.updated_count == 1);
  CHECK(f.store.list_muscle_groups().muscle_groups == std::vector<core::MuscleGroup>{renamed});
  CHECK(f.store.seed_muscle_groups({.muscle_groups = {renamed}}).updated_count == 0);

  const auto exercises = f.store.seed_master_exercises({.exercises = {edited}});
  REQUIRE(exercises.ok);
  CHECK(exercises.conflicting_ids == std::vector<std::string>{"ex-bench"});
  CHECK(f.store.get_master_exercise({.exercise_id = "ex-bench"}).exercise == bench_exercise());
}

TEST_CASE("Opening a store requires WAL mode", "[persistence][integrity][hardening]") {
  SqliteStore store;
  const auto opened =
      store.open(PersistenceOptions{.db_path = ":memory:", .migrations_dir = migrations_dir()});
  REQUIRE(!opened.has_value());
  CHECK(opened.error().message.value_or("").find("WAL") != std::string::npos);
  CHECK(!store.is_open());
}

TEST_CASE("An unreadable migrations directory fails the migration run",
          "[persistence][integrity][hardening]") {
  if (::geteuid() == 0) {
    SKIP("directory permissions do not restrict root");
  }
  const TempDir dir;
  const auto locked = dir.path() / "locked";
  copy_migration(locked, "0001_initial.sql");
  std::filesystem::permissions(locked, std::filesystem::perms::none);

  SqliteStore store;
  REQUIRE(
      store.open(PersistenceOptions{.db_path = dir.path() / "locked.db", .migrations_dir = locked})
          .has_value());
  const auto migrated = store.run_migrations(locked);
  std::filesystem::permissions(locked, std::filesystem::perms::owner_all);

  REQUIRE(!migrated.has_value());
  CHECK(migrated.error().code == PersistenceErrorCode::kIoError);
}

TEST_CASE("Sanitizer presets allow the sanitizer test timeouts", "[build][integrity]") {
  const auto root = migrations_dir().parent_path();
  std::ifstream in(root.empty() ? std::filesystem::path("CMakePresets.json")
                                : root / "CMakePresets.json");
  REQUIRE(in.is_open());
  const auto presets = nlohmann::json::parse(std::string(std::istreambuf_iterator<char>(in), {}));
  std::size_t checked = 0;
  for (const auto& preset : presets.at("configurePresets")) {
    const auto name = preset.at("name").get<std::string>();
    if (name != "asan" && name != "tsan") {
      continue;
    }
    ++checked;
    CHECK(preset.at("cacheVariables").value("LIFT_LAB_DEFAULT_TEST_TIMEOUT", "") == "15");
    CHECK(preset.at("cacheVariables").value("LIFT_LAB_INTEGRATION_TEST_TIMEOUT", "") == "60");
  }
  CHECK(checked == 2);
}
