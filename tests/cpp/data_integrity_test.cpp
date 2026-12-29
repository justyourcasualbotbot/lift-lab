// Regression tests for the data-integrity rules enforced by SqliteStore, against real SQLite.

#include <sqlite3.h>
#include <unistd.h>

#include <algorithm>
#include <atomic>
#include <catch2/catch_test_macros.hpp>
#include <chrono>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <future>
#include <iterator>
#include <latch>
#include <limits>
#include <nlohmann/json.hpp>
#include <optional>
#include <stdexcept>
#include <string>
#include <system_error>
#include <thread>
#include <vector>

#include "systems/persistence/sqlite_store.hpp"

namespace {

using namespace lift_lab;
using namespace lift_lab::persistence;

constexpr core::TimestampMs kT0 = 1700000000000LL;
// A server time after every record the tests store, unless a test says otherwise.
constexpr core::TimestampMs kAsOf = kT0 + 1000000;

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

namespace {

[[nodiscard]] core::PerformedSet make_set(const std::string& id, std::int32_t index,
                                          core::SetKind kind = core::SetKind::kWorking) {
  return core::PerformedSet{
      .id = id,
      .performed_exercise_id = {},
      .set_index = index,
      .set_kind = kind,
      .rest_before_sec = 90,
      .set_duration_sec = std::nullopt,
      .avg_rep_time_sec = std::nullopt,
      .prescribed_target_snapshot = std::nullopt,
      .clusters = {core::SetClusterEntry{
          .cluster_index = 0,
          .cluster_type = core::SetClusterType::kPrimary,
          .weight_kg = 80.0,
          .weight_unit = core::WeightUnit::kKg,
          .reps_completed = 8,
          .rir = 1.0,
          .failure_rep_marker = std::nullopt,
          .predicted_failure_rep = std::nullopt,
          .followup_target = std::nullopt,
          .intra_cluster_rest_sec = std::nullopt,
      }},
  };
}

[[nodiscard]] core::PerformedExercise make_performed(const std::string& id,
                                                     const std::string& ref_id,
                                                     std::int32_t order = 0) {
  return core::PerformedExercise{
      .id = id,
      .session_id = {},
      .program_slot_id = std::nullopt,
      .planned_exercise_ref_id = ref_id,
      .actual_exercise_ref_id = ref_id,
      .swap_reason = std::nullopt,
      .superset_group_id = std::nullopt,
      .execution_order = order,
      .structural_type = core::ExerciseStructuralType::kStandard,
      .equipment_profile_snapshot = std::nullopt,
      .rep_target_established = std::nullopt,
      .total_rep_pool_target = std::nullopt,
      .timer_enabled = false,
      .joint_flag = std::nullopt,
      .stimulus_rating = std::nullopt,
      .sets = {make_set(id + "-s0", 0)},
  };
}

[[nodiscard]] core::SessionLogNote make_log_note(const std::string& id,
                                                 std::optional<std::string> exercise_id) {
  return core::SessionLogNote{
      .id = id,
      .user_id = {},
      .session_id = {},
      .performed_exercise_id = std::move(exercise_id),
      .content = "note " + id,
      .created_at_epoch_ms = kT0,
  };
}

// One exercise, ex-bench, with one working set. Child IDs derive from the session's.
[[nodiscard]] core::WorkoutSession make_session(const std::string& id,
                                                core::TimestampMs started_at = kT0,
                                                const std::string& mesocycle_id = "m1") {
  return core::WorkoutSession{
      .id = id,
      .user_id = "u1",
      .mesocycle_id = mesocycle_id,
      .split_day_id = "p1-day",
      .phase_tag = core::MesocyclePhase::kInitial,
      .started_at_epoch_ms = started_at,
      .completed_at_epoch_ms = started_at + 1000,
      .device_id = "phone",
      .sync_status = core::SessionSyncStatus::kPendingSync,
      .readiness_tag = std::nullopt,
      .context_tags = {},
      .exercises = {make_performed(id + "-e0", "ex-bench")},
      .notes = {},
  };
}

[[nodiscard]] core::ScheduleAdjustment make_skip(const std::string& id, core::TimestampMs at,
                                                 const std::string& mesocycle_id = "m1") {
  return core::ScheduleAdjustment{
      .id = id,
      .user_id = "u1",
      .mesocycle_id = mesocycle_id,
      .planned_split_day_id = "p1-day",
      .occurred_date = "2026-01-05",
      .kind = core::ScheduleAdjustmentKind::kSkippedDay,
      .resolution_mode = core::ScheduleResolutionMode::kSkipAndContinue,
      .replaced_muscle_group_id = std::nullopt,
      .substitute_muscle_group_id = std::nullopt,
      .reason = std::nullopt,
      .apply_to_future_proposal_flag = false,
      .created_at_epoch_ms = at,
  };
}

// A second connection, for faults and states the store cannot produce itself.
class SideConnection {
 public:
  explicit SideConnection(const std::filesystem::path& path) {
    REQUIRE(sqlite3_open(path.string().c_str(), &db_) == SQLITE_OK);
    sqlite3_busy_timeout(db_, 5000);
  }
  ~SideConnection() { sqlite3_close(db_); }

  SideConnection(const SideConnection&) = delete;
  SideConnection& operator=(const SideConnection&) = delete;

  void exec(const std::string& sql) {
    INFO(sql);
    REQUIRE(sqlite3_exec(db_, sql.c_str(), nullptr, nullptr, nullptr) == SQLITE_OK);
  }

  [[nodiscard]] std::int64_t count(const std::string& table_and_filter) {
    const std::string sql = "SELECT COUNT(*) FROM " + table_and_filter + ";";
    sqlite3_stmt* stmt = nullptr;
    REQUIRE(sqlite3_prepare_v2(db_, sql.c_str(), -1, &stmt, nullptr) == SQLITE_OK);
    REQUIRE(sqlite3_step(stmt) == SQLITE_ROW);
    const std::int64_t rows = sqlite3_column_int64(stmt, 0);
    sqlite3_finalize(stmt);
    return rows;
  }

 private:
  sqlite3* db_ = nullptr;
};

// Program p1 with mesocycle m1, master exercises ex-bench and ex-row.
struct LedgerFixture : Fixture {
  LedgerFixture() {
    core::MasterExercise row = bench_exercise();
    row.id = "ex-row";
    row.canonical_name = "Row";
    REQUIRE(store.seed_master_exercises({.exercises = {row}}).ok);
    static_cast<void>(must_save(store, make_program("p1", "m1")));
  }

  [[nodiscard]] std::filesystem::path db_path() const { return dir.path() / "integrity.db"; }

  [[nodiscard]] WorkoutSessionReply append(const core::WorkoutSession& session) {
    return store.append_workout_session({.session = session});
  }

  [[nodiscard]] ScheduleAdjustmentReply append(const core::ScheduleAdjustment& adjustment) {
    return store.append_schedule_adjustment({.adjustment = adjustment});
  }

  [[nodiscard]] core::WorkoutSession must_append(const core::WorkoutSession& session) {
    const auto reply = append(session);
    INFO(reply.error_message);
    REQUIRE(reply.ok);
    return require_present(reply.session);
  }

  void add_custom_exercise(const std::string& user_id, const std::string& ref_id, bool archived,
                           std::optional<std::string> muscle = "chest") {
    core::UserExerciseOverlay overlay = make_overlay(ref_id, 1, kT0);
    overlay.exercise_ref_id = ref_id;
    overlay.user_id = user_id;
    overlay.master_exercise_id = std::nullopt;
    overlay.is_custom = true;
    overlay.custom_primary_muscle_id = std::move(muscle);
    overlay.is_archived = archived;
    REQUIRE(store.upsert_user_exercise_overlay({.overlay = overlay}).ok);
  }

  // A second user with their own program, mesocycle "m-u2".
  void add_second_user() {
    core::Program program = make_program("p2", "m-u2");
    program.user_id = "u2";
    mesocycle_of(program).user_id = "u2";
    static_cast<void>(must_save(store, program));
  }
};

[[nodiscard]] std::vector<std::string> session_ids(const ExerciseHistory& history) {
  std::vector<std::string> ids;
  ids.reserve(history.entries.size());
  for (const auto& entry : history.entries) {
    ids.push_back(entry.session_id);
  }
  return ids;
}

[[nodiscard]] std::vector<std::string> note_ids(const std::vector<core::SessionLogNote>& notes) {
  std::vector<std::string> ids;
  ids.reserve(notes.size());
  for (const auto& note : notes) {
    ids.push_back(note.id);
  }
  return ids;
}

using Ids = std::vector<std::string>;

}  // namespace

// NOLINTNEXTLINE(readability-function-cognitive-complexity)
TEST_CASE(
    "An appended session is stored normalised and a repeat is not "
    "inserted again",
    "[persistence][integrity][ledger]") {
  LedgerFixture f;
  core::WorkoutSession session = make_session("s1");
  session.exercises.push_back(make_performed("s1-e1", "ex-row", 1));
  session.exercises[1].sets.push_back(make_set("s1-e1-s1", 1));
  session.notes = {make_log_note("n1", std::nullopt), make_log_note("n2", "s1-e1")};

  const auto first = f.append(session);
  REQUIRE(first.ok);
  CHECK(first.inserted);
  const core::WorkoutSession stored = require_present(first.session);
  CHECK(stored.sync_status == core::SessionSyncStatus::kSynced);
  CHECK(stored.device_id == "phone");
  CHECK(stored.exercises[0].session_id == "s1");
  CHECK(stored.exercises[1].sets[0].performed_exercise_id == "s1-e1");
  CHECK(stored.notes[0].user_id == "u1");
  CHECK(stored.notes[0].session_id == "s1");

  const auto window = f.store.query_sessions_window({.user_id = "u1"});
  REQUIRE(window.ok);
  REQUIRE(window.sessions.size() == 1);
  CHECK(window.sessions[0] == stored);

  const auto check_repeat = [&](const core::WorkoutSession& repeat) {
    const auto reply = f.append(repeat);
    INFO(reply.error_message);
    REQUIRE(reply.ok);
    CHECK_FALSE(reply.inserted);
    CHECK(reply.session == stored);
  };
  // As sent, as returned, with the children the other way round, without
  // parent IDs, and with another sync_status.
  check_repeat(session);
  check_repeat(stored);
  core::WorkoutSession reordered = stored;
  std::ranges::reverse(reordered.exercises);
  std::ranges::reverse(reordered.exercises[0].sets);
  std::ranges::reverse(reordered.notes);
  check_repeat(reordered);
  core::WorkoutSession bare = stored;
  for (auto& ex : bare.exercises) {
    ex.session_id.clear();
    for (auto& set : ex.sets) {
      set.performed_exercise_id.clear();
    }
  }
  for (auto& note : bare.notes) {
    note.user_id.clear();
    note.session_id.clear();
  }
  bare.notes[0].performed_exercise_id = "";
  check_repeat(bare);
  core::WorkoutSession unsynced = stored;
  unsynced.sync_status = core::SessionSyncStatus::kLocalDraft;
  check_repeat(unsynced);
}

// NOLINTNEXTLINE(readability-function-cognitive-complexity)
TEST_CASE(
    "The same session id with other content is refused and the first "
    "version stays",
    "[persistence][integrity][ledger]") {
  LedgerFixture f;
  const core::WorkoutSession stored = f.must_append(make_session("s1"));

  core::WorkoutSession heavier = stored;
  heavier.exercises[0].sets[0].clusters[0].weight_kg = 85.0;
  core::WorkoutSession other_device = stored;
  other_device.device_id = "tablet";
  core::WorkoutSession noted = stored;
  noted.notes = {make_log_note("n1", std::nullopt)};

  for (const auto& changed : {heavier, other_device, noted}) {
    const auto reply = f.append(changed);
    CHECK_FALSE(reply.ok);
    CHECK(reply.error_code == PersistenceErrorCode::kContentConflict);
    CHECK(to_string(reply.error_code) == "content_conflict");
    CHECK(is_permanent_append_refusal(reply.error_code));
  }
  const auto window = f.store.query_sessions_window({.user_id = "u1"});
  REQUIRE(window.sessions.size() == 1);
  CHECK(window.sessions[0] == stored);
}

TEST_CASE("A repeat is already stored after its mesocycle and exercise are gone",
          "[persistence][integrity][ledger]") {
  LedgerFixture f;
  f.add_custom_exercise("u1", "custom-1", false);
  core::WorkoutSession session = make_session("s1");
  session.exercises.push_back(make_performed("s1-e1", "custom-1", 1));
  const core::WorkoutSession stored = f.must_append(session);
  const core::ScheduleAdjustment skip = make_skip("a1", kT0);
  REQUIRE(f.append(skip).ok);

  SideConnection side(f.db_path());
  side.exec("DELETE FROM mesocycles; DELETE FROM user_exercise_overlays;");

  const auto again = f.append(stored);
  REQUIRE(again.ok);
  CHECK_FALSE(again.inserted);
  const auto skip_again = f.append(skip);
  REQUIRE(skip_again.ok);
  CHECK_FALSE(skip_again.inserted);
}

// NOLINTNEXTLINE(readability-function-cognitive-complexity)
TEST_CASE("A session needs a mesocycle of its own user, open or closed",
          "[persistence][integrity][ledger]") {
  LedgerFixture f;
  f.add_second_user();

  for (const std::string meso : {"nope", "m-u2"}) {
    const auto reply = f.append(make_session("s1", kT0, meso));
    CHECK_FALSE(reply.ok);
    CHECK(reply.error_code == PersistenceErrorCode::kMesocycleNotFound);
    CHECK(to_string(reply.error_code) == "mesocycle_not_found");
    CHECK(is_permanent_append_refusal(reply.error_code));
    CHECK(f.append(make_skip("a1", kT0, meso)).error_code ==
          PersistenceErrorCode::kMesocycleNotFound);
  }
  SideConnection side(f.db_path());
  CHECK(side.count("workout_sessions") == 0);
  CHECK(side.count("schedule_adjustments") == 0);

  advance_to_benchmark(f.store, "p1", "m1", kT0);
  REQUIRE(advance(f.store, "p1", "m1", core::MesocyclePhase::kInitial, kT0).ok);
  // m1 is closed; a split day and slot that were edited away do not matter.
  core::WorkoutSession late = make_session("s1");
  late.split_day_id = "removed-day";
  late.exercises[0].program_slot_id = "removed-slot";
  CHECK(f.append(late).ok);
  CHECK(f.append(make_skip("a1", kT0)).ok);
}

// NOLINTNEXTLINE(readability-function-cognitive-complexity)
TEST_CASE("A session may only name exercises of the user's catalog",
          "[persistence][integrity][ledger]") {
  LedgerFixture f;
  f.add_custom_exercise("u1", "custom-archived", true);
  f.add_custom_exercise("u2", "custom-of-u2", false);
  f.add_custom_exercise("u1", "custom-no-muscle", false, std::nullopt);
  f.add_custom_exercise("u1", "custom-blank-muscle", false, std::nullopt);
  SideConnection side(f.db_path());
  side.exec(
      "UPDATE user_exercise_overlays SET custom_primary_muscle_id = '  '"
      " WHERE exercise_ref_id = 'custom-blank-muscle';");

  for (const std::string ref :
       {"ex-none", "custom-of-u2", "custom-no-muscle", "custom-blank-muscle"}) {
    INFO(ref);
    core::WorkoutSession planned = make_session("s1");
    planned.exercises[0].planned_exercise_ref_id = ref;
    core::WorkoutSession actual = make_session("s1");
    actual.exercises[0].actual_exercise_ref_id = ref;
    for (const auto& session : {planned, actual}) {
      const auto reply = f.append(session);
      CHECK_FALSE(reply.ok);
      CHECK(reply.error_code == PersistenceErrorCode::kValidationFailed);
      CHECK(reply.error_field_code == "unknown_exercise_ref_id");
    }
  }
  CHECK(side.count("workout_sessions") == 0);

  core::WorkoutSession archived = make_session("s1");
  archived.exercises[0].actual_exercise_ref_id = "custom-archived";
  CHECK(f.append(archived).ok);
}

TEST_CASE("A session may name the user's overlay of a master exercise",
          "[persistence][integrity][ledger]") {
  LedgerFixture f;
  f.add_second_user();
  const auto add_overlay = [&f](const std::string& user_id, const std::string& ref_id,
                                std::optional<std::string> master_id) {
    core::UserExerciseOverlay overlay = make_overlay(ref_id, 1, kT0);
    overlay.exercise_ref_id = ref_id;
    overlay.user_id = user_id;
    overlay.master_exercise_id = std::move(master_id);
    overlay.is_custom = false;
    REQUIRE(f.store.upsert_user_exercise_overlay({.overlay = overlay}).ok);
  };
  add_overlay("u1", "my-bench", "ex-bench");
  add_overlay("u2", "bench-of-u2", "ex-bench");
  add_overlay("u1", "orphan-link", "ex-bench");
  add_overlay("u1", "orphan-plain", std::nullopt);
  // The foreign key stops the store from writing a link to no master.
  SideConnection side(f.db_path());
  side.exec(
      "UPDATE user_exercise_overlays SET master_exercise_id = 'ex-gone'"
      " WHERE exercise_ref_id = 'orphan-link';");

  for (const std::string ref : {"bench-of-u2", "orphan-link", "orphan-plain"}) {
    INFO(ref);
    core::WorkoutSession session = make_session("s1");
    session.exercises[0].actual_exercise_ref_id = ref;
    CHECK(f.append(session).error_field_code == "unknown_exercise_ref_id");
  }

  core::WorkoutSession session = make_session("s1");
  session.exercises[0].actual_exercise_ref_id = "my-bench";
  const auto reply = f.append(session);
  INFO(reply.error_message);
  CHECK(reply.ok);
}

TEST_CASE("A stored equipment snapshot gets the session's user",
          "[persistence][integrity][ledger]") {
  LedgerFixture f;
  core::WorkoutSession session = make_session("s1");
  core::EquipmentSetupProfile profile = make_profile("eq", 1, kT0, false);
  profile.user_id.clear();
  session.exercises[0].equipment_profile_snapshot = profile;

  const core::WorkoutSession stored = f.must_append(session);
  CHECK(require_present(stored.exercises[0].equipment_profile_snapshot).user_id == "u1");
  const auto window = f.store.query_sessions_window({.user_id = "u1"});
  REQUIRE(window.sessions.size() == 1);
  CHECK(window.sessions[0] == stored);
}

TEST_CASE("An invalid session or adjustment is refused and nothing is stored",
          "[persistence][integrity][ledger]") {
  LedgerFixture f;
  core::WorkoutSession session = make_session("s1");
  core::EquipmentSetupProfile unreadable = make_profile("eq", 1, kT0, false);
  unreadable.load_increment_kg = std::numeric_limits<double>::infinity();
  session.exercises[0].equipment_profile_snapshot = unreadable;

  const auto reply = f.append(session);
  CHECK_FALSE(reply.ok);
  CHECK(reply.error_code == PersistenceErrorCode::kValidationFailed);
  CHECK(reply.error_field_path ==
        "workout_session.exercises[0].equipment_profile_snapshot.load_increment_kg");
  CHECK(reply.error_field_code == "invalid_field");
  CHECK(is_permanent_append_refusal(reply.error_code));

  core::ScheduleAdjustment skip = make_skip("a1", kT0);
  skip.occurred_date = "2026-02-30";
  const auto refused = f.append(skip);
  CHECK(refused.error_code == PersistenceErrorCode::kValidationFailed);
  CHECK(refused.error_field_path == "schedule_adjustment.occurred_date");

  SideConnection side(f.db_path());
  CHECK(side.count("workout_sessions") == 0);
  CHECK(side.count("schedule_adjustments") == 0);
}

// NOLINTNEXTLINE(readability-function-cognitive-complexity)
TEST_CASE("A child id of another session is a content conflict and leaves no partial session",
          "[persistence][integrity][ledger]") {
  LedgerFixture f;
  core::WorkoutSession first = make_session("s1");
  first.notes = {make_log_note("n1", std::nullopt)};
  static_cast<void>(f.must_append(first));

  core::WorkoutSession same_exercise = make_session("s2");
  same_exercise.exercises[0].id = "s1-e0";
  core::WorkoutSession same_set = make_session("s2");
  same_set.exercises[0].sets[0].id = "s1-e0-s0";
  core::WorkoutSession same_note = make_session("s2");
  same_note.notes = {make_log_note("n1", std::nullopt)};

  SideConnection side(f.db_path());
  for (const auto& session : {same_exercise, same_set, same_note}) {
    const auto reply = f.append(session);
    CHECK_FALSE(reply.ok);
    CHECK(reply.error_code == PersistenceErrorCode::kContentConflict);
    CHECK(side.count("workout_sessions") == 1);
    CHECK(side.count("performed_exercises") == 1);
    CHECK(side.count("performed_sets") == 1);
    CHECK(side.count("performed_set_clusters") == 1);
    CHECK(side.count("session_log_notes") == 1);
  }

  // Each user has their own id space.
  f.add_second_user();
  core::WorkoutSession of_u2 = first;
  of_u2.user_id = "u2";
  of_u2.mesocycle_id = "m-u2";
  const auto reply = f.append(of_u2);
  INFO(reply.error_message);
  REQUIRE(reply.ok);
  CHECK(reply.inserted);
}

TEST_CASE("Database faults are not reported as permanent refusals",
          "[persistence][integrity][ledger]") {
  LedgerFixture f;
  SideConnection side(f.db_path());

  // Another constraint than a child id clash.
  side.exec(
      "CREATE TRIGGER trg_block BEFORE INSERT ON performed_sets "
      "BEGIN SELECT RAISE(ABORT, 'blocked'); END;");
  const auto blocked = f.append(make_session("s1"));
  CHECK_FALSE(blocked.ok);
  CHECK(blocked.error_code == PersistenceErrorCode::kConstraintViolation);
  CHECK_FALSE(is_permanent_append_refusal(blocked.error_code));
  CHECK(side.count("workout_sessions") == 0);
  side.exec("DROP TRIGGER trg_block;");

  // A plain SQLite error, the class a busy or failing database falls in.
  side.exec("ALTER TABLE performed_sets RENAME TO performed_sets_away;");
  const auto broken = f.append(make_session("s1"));
  CHECK_FALSE(broken.ok);
  CHECK(broken.error_code == PersistenceErrorCode::kDatabaseError);
  CHECK_FALSE(is_permanent_append_refusal(broken.error_code));
  side.exec("ALTER TABLE performed_sets_away RENAME TO performed_sets;");

  CHECK(f.append(make_session("s1")).ok);
}

TEST_CASE("An append waits for a program delete in progress and then finds no mesocycle",
          "[persistence][integrity][ledger]") {
  LedgerFixture f;
  SideConnection side(f.db_path());
  side.exec("BEGIN IMMEDIATE; DELETE FROM mesocycles; DELETE FROM programs;");

  auto pending = std::async(std::launch::async, [&f] { return f.append(make_session("s1")); });
  CHECK(pending.wait_for(std::chrono::milliseconds(300)) == std::future_status::timeout);
  side.exec("COMMIT;");

  CHECK(pending.get().error_code == PersistenceErrorCode::kMesocycleNotFound);
  CHECK(side.count("workout_sessions") == 0);
}

// NOLINTNEXTLINE(readability-function-cognitive-complexity)
TEST_CASE("A racing append and program delete never leave history without a mesocycle",
          "[persistence][integrity][ledger]") {
  LedgerFixture f;
  SqliteStore other;
  open_store(other, f.db_path(), migrations_dir());
  SideConnection side(f.db_path());

  for (int round = 0; round < 40; ++round) {
    const std::string suffix = std::to_string(round);
    static_cast<void>(must_save(f.store, make_program("race-" + suffix, "race-m" + suffix)));

    std::latch start(2);
    auto pending = std::async(std::launch::async, [&] {
      start.arrive_and_wait();
      return f.append(make_session("s" + suffix, kT0, "race-m" + suffix));
    });
    start.arrive_and_wait();
    const auto deleted =
        other.delete_program({.user_id = "u1", .program_id = "race-" + suffix, .version = 1});
    const auto appended = pending.get();

    INFO(appended.error_message << " / " << deleted.error_message);
    if (appended.ok) {
      CHECK(deleted.error_code == PersistenceErrorCode::kProgramHasHistory);
    } else {
      CHECK(appended.error_code == PersistenceErrorCode::kMesocycleNotFound);
      CHECK(deleted.ok);
    }
  }
  CHECK(side.count("workout_sessions s WHERE NOT EXISTS (SELECT 1 FROM mesocycles m"
                   " WHERE m.user_id = s.user_id AND m.id = s.mesocycle_id)") == 0);
}

TEST_CASE(
    "An adjustment append waits for a program delete in progress and "
    "then finds no mesocycle",
    "[persistence][integrity][ledger]") {
  LedgerFixture f;
  SideConnection side(f.db_path());
  side.exec("BEGIN IMMEDIATE; DELETE FROM mesocycles; DELETE FROM programs;");

  auto pending = std::async(std::launch::async, [&f] { return f.append(make_skip("a1", kT0)); });
  CHECK(pending.wait_for(std::chrono::milliseconds(300)) == std::future_status::timeout);
  side.exec("COMMIT;");

  CHECK(pending.get().error_code == PersistenceErrorCode::kMesocycleNotFound);
  CHECK(side.count("schedule_adjustments") == 0);
}

TEST_CASE("Schedule adjustments are append-only per user", "[persistence][integrity][ledger]") {
  LedgerFixture f;
  core::ScheduleAdjustment skip = make_skip("a1", kT0);
  skip.reason = "sick";

  const auto first = f.append(skip);
  REQUIRE(first.ok);
  CHECK(first.inserted);
  CHECK(first.adjustment == skip);
  const auto repeat = f.append(skip);
  REQUIRE(repeat.ok);
  CHECK_FALSE(repeat.inserted);
  CHECK(repeat.adjustment == skip);

  core::ScheduleAdjustment changed = skip;
  changed.reason = "travel";
  CHECK(f.append(changed).error_code == PersistenceErrorCode::kContentConflict);

  f.add_second_user();
  core::ScheduleAdjustment of_u2 = changed;
  of_u2.user_id = "u2";
  of_u2.mesocycle_id = "m-u2";
  const auto other = f.append(of_u2);
  REQUIRE(other.ok);
  CHECK(other.inserted);

  const auto latest = f.store.query_latest_mesocycle_records(
      {.user_id = "u1", .mesocycle_id = "m1", .as_of_epoch_ms = kAsOf});
  CHECK(latest.skipped_day == skip);
}

TEST_CASE("Exercise history holds the newest entries per exercise with their notes",
          "[persistence][integrity][history]") {
  LedgerFixture f;
  f.add_second_user();
  static_cast<void>(must_save(f.store, make_program("p3", "m3")));

  core::WorkoutSession oldest = make_session("s1", kT0, "m3");
  oldest.exercises.push_back(make_performed("s1-e1", "ex-row", 1));
  oldest.exercises[1].planned_exercise_ref_id = "ex-bench";
  oldest.exercises[1].sets.push_back(make_set("s1-e1-s1", 1, core::SetKind::kWarmup));
  oldest.exercises[1].sets[0].clusters.push_back(oldest.exercises[1].sets[0].clusters[0]);
  oldest.exercises[1].sets[0].clusters[1].cluster_index = 1;
  oldest.exercises[1].sets[0].clusters[1].cluster_type = core::SetClusterType::kDropset;
  oldest.notes = {make_log_note("whole", std::nullopt), make_log_note("on-bench", "s1-e0"),
                  make_log_note("on-row", "s1-e1")};
  const core::WorkoutSession s1 = f.must_append(oldest);
  static_cast<void>(f.must_append(make_session("s2", kT0 + 5000)));
  static_cast<void>(f.must_append(make_session("s3", kT0 + 5000)));
  core::WorkoutSession foreign = make_session("s9", kT0 + 9000, "m-u2");
  foreign.user_id = "u2";
  static_cast<void>(f.must_append(foreign));

  const auto reply =
      f.store.query_exercise_history({.user_id = "u1",
                                      .exercises = {{.exercise_ref_id = "ex-bench", .limit = 2},
                                                    {.exercise_ref_id = "ex-row", .limit = 5},
                                                    {.exercise_ref_id = "ex-never", .limit = 5}}});
  INFO(reply.error_message);
  REQUIRE(reply.ok);
  REQUIRE(reply.exercises.size() == 3);
  CHECK(reply.exercises[0].exercise_ref_id == "ex-bench");
  CHECK(session_ids(reply.exercises[0]) == Ids{"s3", "s2"});
  CHECK(reply.exercises[2].exercise_ref_id == "ex-never");
  CHECK(reply.exercises[2].entries.empty());

  REQUIRE(session_ids(reply.exercises[1]) == Ids{"s1"});
  const ExerciseHistoryEntry& row = reply.exercises[1].entries[0];
  CHECK(row.mesocycle_id == "m3");
  CHECK(row.split_day_id == "p1-day");
  CHECK(row.phase_tag == core::MesocyclePhase::kInitial);
  CHECK(row.started_at_epoch_ms == kT0);
  CHECK(row.exercise == s1.exercises[1]);
  CHECK(note_ids(row.notes) == Ids{"on-row", "whole"});

  const auto all = f.store.query_exercise_history(
      {.user_id = "u1", .exercises = {{.exercise_ref_id = "ex-bench", .limit = 9}}});
  REQUIRE(all.ok);
  REQUIRE(session_ids(all.exercises[0]) == Ids{"s3", "s2", "s1"});
  CHECK(all.exercises[0].entries[2].exercise == s1.exercises[0]);
  CHECK(note_ids(all.exercises[0].entries[2].notes) == Ids{"on-bench", "whole"});

  CHECK(f.store.query_exercise_history({.user_id = ""}).error_code ==
        PersistenceErrorCode::kInvalidArgument);
  CHECK(f.store
            .query_exercise_history(
                {.user_id = "u1", .exercises = {{.exercise_ref_id = "ex-bench", .limit = -1}}})
            .error_code == PersistenceErrorCode::kInvalidArgument);
}

TEST_CASE("The last working session of each exercise ignores warmup-only sessions",
          "[persistence][integrity][history]") {
  LedgerFixture f;
  f.add_second_user();
  const core::WorkoutSession s1 = f.must_append(make_session("s1", kT0));
  core::WorkoutSession second = make_session("s2", kT0 + 1000);
  second.exercises[0].sets[0].set_kind = core::SetKind::kWarmup;
  second.exercises.push_back(make_performed("s2-e1", "ex-row", 1));
  const core::WorkoutSession s2 = f.must_append(second);
  core::WorkoutSession third = make_session("s3", kT0 + 2000);
  third.exercises[0] = make_performed("s3-e0", "ex-row");
  third.exercises[0].sets[0].set_kind = core::SetKind::kWarmup;
  static_cast<void>(f.must_append(third));
  core::WorkoutSession foreign = make_session("s9", kT0 + 9000, "m-u2");
  foreign.user_id = "u2";
  static_cast<void>(f.must_append(foreign));

  const auto reply =
      f.store.query_last_working_sessions({.user_id = "u1", .as_of_epoch_ms = kAsOf});
  INFO(reply.error_message);
  REQUIRE(reply.ok);
  CHECK(reply.exercises ==
        std::vector<LastWorkingSession>{{.exercise_ref_id = "ex-bench", .session_id = "s1"},
                                        {.exercise_ref_id = "ex-row", .session_id = "s2"}});
  CHECK(reply.sessions == std::vector<core::WorkoutSession>{s1, s2});

  // A session that is newest for two exercises is listed once.
  core::WorkoutSession both = make_session("s4", kT0 + 3000);
  both.exercises.push_back(make_performed("s4-e1", "ex-row", 1));
  const core::WorkoutSession s4 = f.must_append(both);
  CHECK(f.store.query_last_working_sessions({.user_id = "u1", .as_of_epoch_ms = kAsOf}).sessions ==
        std::vector<core::WorkoutSession>{s4});
}

TEST_CASE("A session of missed lifts is stored but is not the last working session",
          "[persistence][integrity][history]") {
  LedgerFixture f;
  const core::WorkoutSession trained = f.must_append(make_session("s1", kT0));
  core::WorkoutSession missed = make_session("s2", kT0 + 1000);
  for (auto& set : missed.exercises[0].sets) {
    set.clusters[0].reps_completed = 0;
  }
  // Completed warm-up reps do not make up for it.
  missed.exercises[0].sets.push_back(make_set("s2-warmup", 9, core::SetKind::kWarmup));
  const core::WorkoutSession stored = f.must_append(missed);
  CHECK(stored.exercises[0].sets[0].clusters[0].reps_completed == 0);

  const auto reply =
      f.store.query_last_working_sessions({.user_id = "u1", .as_of_epoch_ms = kAsOf});
  REQUIRE(reply.ok);
  CHECK(reply.sessions == std::vector<core::WorkoutSession>{trained});

  // Missed at the top weight, then reps with less.
  core::WorkoutSession dropped = make_session("s3", kT0 + 2000);
  auto& clusters = dropped.exercises[0].sets[0].clusters;
  clusters.push_back(clusters[0]);
  clusters[0].reps_completed = 0;
  clusters[1].cluster_index = 1;
  clusters[1].cluster_type = core::SetClusterType::kDropset;
  const core::WorkoutSession counted = f.must_append(dropped);
  CHECK(f.store.query_last_working_sessions({.user_id = "u1", .as_of_epoch_ms = kAsOf}).sessions ==
        std::vector<core::WorkoutSession>{counted});
}

// NOLINTNEXTLINE(readability-function-cognitive-complexity)
TEST_CASE("The latest records of a mesocycle are its newest session and skipped day",
          "[persistence][integrity][history]") {
  LedgerFixture f;
  f.add_second_user();
  static_cast<void>(must_save(f.store, make_program("p3", "m3")));
  const auto query = [&f](const std::string& user_id) {
    auto reply = f.store.query_latest_mesocycle_records(
        {.user_id = user_id, .mesocycle_id = "m1", .as_of_epoch_ms = kAsOf});
    REQUIRE(reply.ok);
    return reply;
  };
  CHECK_FALSE(query("u1").session.has_value());
  CHECK_FALSE(query("u1").skipped_day.has_value());

  // Appended out of order: the times decide.
  const core::WorkoutSession newest = f.must_append(make_session("s1", kT0 + 5000));
  static_cast<void>(f.must_append(make_session("s2", kT0 + 3000)));
  static_cast<void>(f.must_append(make_session("s3", kT0 + 9000, "m3")));
  REQUIRE(f.append(make_skip("a2", kT0 + 200)).ok);
  REQUIRE(f.append(make_skip("a1", kT0 + 100)).ok);
  REQUIRE(f.append(make_skip("a4", kT0 + 900, "m3")).ok);
  core::ScheduleAdjustment override_day = make_skip("a3", kT0 + 300);
  override_day.kind = core::ScheduleAdjustmentKind::kMuscleGroupOverride;
  override_day.resolution_mode = core::ScheduleResolutionMode::kReplaceMuscleGroup;
  override_day.replaced_muscle_group_id = "chest";
  override_day.substitute_muscle_group_id = "back";
  REQUIRE(f.append(override_day).ok);

  CHECK(query("u1").session == newest);
  CHECK(query("u1").skipped_day == make_skip("a2", kT0 + 200));
  CHECK_FALSE(query("u2").session.has_value());
  CHECK_FALSE(query("u2").skipped_day.has_value());
}

// NOLINTNEXTLINE(readability-function-cognitive-complexity)
TEST_CASE(
    "A racing adjustment append and program delete never leave one "
    "without a mesocycle",
    "[persistence][integrity][ledger]") {
  LedgerFixture f;
  SqliteStore other;
  open_store(other, f.db_path(), migrations_dir());
  SideConnection side(f.db_path());

  for (int round = 0; round < 40; ++round) {
    const std::string suffix = std::to_string(round);
    static_cast<void>(must_save(f.store, make_program("race-" + suffix, "race-m" + suffix)));

    std::latch start(2);
    auto pending = std::async(std::launch::async, [&] {
      start.arrive_and_wait();
      return f.append(make_skip("a" + suffix, kT0, "race-m" + suffix));
    });
    start.arrive_and_wait();
    const auto deleted =
        other.delete_program({.user_id = "u1", .program_id = "race-" + suffix, .version = 1});
    const auto appended = pending.get();

    INFO(appended.error_message << " / " << deleted.error_message);
    if (appended.ok) {
      CHECK(deleted.error_code == PersistenceErrorCode::kProgramHasHistory);
    } else {
      CHECK(appended.error_code == PersistenceErrorCode::kMesocycleNotFound);
      CHECK(deleted.ok);
    }
  }
  CHECK(side.count("schedule_adjustments a WHERE NOT EXISTS (SELECT 1 FROM mesocycles m"
                   " WHERE m.user_id = a.user_id AND m.id = a.mesocycle_id)") == 0);
}

TEST_CASE("Records with the same time are ranked by id", "[persistence][integrity][history]") {
  LedgerFixture f;
  // The higher id goes in first, so insertion order cannot pick it.
  static_cast<void>(f.must_append(make_session("s-b")));
  static_cast<void>(f.must_append(make_session("s-a")));
  REQUIRE(f.append(make_skip("a-b", kT0)).ok);
  REQUIRE(f.append(make_skip("a-a", kT0)).ok);

  const auto latest = f.store.query_latest_mesocycle_records(
      {.user_id = "u1", .mesocycle_id = "m1", .as_of_epoch_ms = kAsOf});
  CHECK(require_present(latest.session).id == "s-b");
  CHECK(require_present(latest.skipped_day).id == "a-b");
  const auto working =
      f.store.query_last_working_sessions({.user_id = "u1", .as_of_epoch_ms = kAsOf});
  CHECK(working.exercises ==
        std::vector<LastWorkingSession>{{.exercise_ref_id = "ex-bench", .session_id = "s-b"}});
}

// NOLINTNEXTLINE(readability-function-cognitive-complexity)
TEST_CASE("Records dated after the server time are not the latest ones",
          "[persistence][integrity][history]") {
  LedgerFixture f;
  const core::TimestampMs as_of = kT0 + 5000;
  // Finished and written exactly at the server time, so still counted.
  const core::WorkoutSession valid = f.must_append(make_session("s1", as_of - 1000));
  REQUIRE(f.append(make_skip("a1", as_of)).ok);
  // A phone clock ahead: started in time but finished later, and wholly ahead.
  static_cast<void>(f.must_append(make_session("s2", as_of - 999)));
  core::WorkoutSession ahead = make_session("s3", as_of + 100000);
  ahead.exercises.push_back(make_performed("s3-e1", "ex-row", 1));
  static_cast<void>(f.must_append(ahead));
  REQUIRE(f.append(make_skip("a2", as_of + 1)).ok);

  const auto latest = f.store.query_latest_mesocycle_records(
      {.user_id = "u1", .mesocycle_id = "m1", .as_of_epoch_ms = as_of});
  REQUIRE(latest.ok);
  CHECK(latest.session == valid);
  CHECK(latest.skipped_day == make_skip("a1", as_of));

  const auto working =
      f.store.query_last_working_sessions({.user_id = "u1", .as_of_epoch_ms = as_of});
  REQUIRE(working.ok);
  CHECK(working.exercises ==
        std::vector<LastWorkingSession>{{.exercise_ref_id = "ex-bench", .session_id = "s1"}});
  CHECK(working.sessions == std::vector<core::WorkoutSession>{valid});

  for (const core::TimestampMs bad : {core::TimestampMs{0}, core::TimestampMs{-1}}) {
    CHECK(
        f.store.query_last_working_sessions({.user_id = "u1", .as_of_epoch_ms = bad}).error_code ==
        PersistenceErrorCode::kInvalidArgument);
    CHECK(f.store
              .query_latest_mesocycle_records(
                  {.user_id = "u1", .mesocycle_id = "m1", .as_of_epoch_ms = bad})
              .error_code == PersistenceErrorCode::kInvalidArgument);
  }
}

TEST_CASE("A performed exercise without sets is not a history entry",
          "[persistence][integrity][history]") {
  LedgerFixture f;
  static_cast<void>(f.must_append(make_session("s1", kT0)));
  core::WorkoutSession skipped = make_session("s2", kT0 + 1000);
  skipped.exercises[0].sets.clear();
  skipped.exercises.push_back(make_performed("s2-e1", "ex-row", 1));
  static_cast<void>(f.must_append(skipped));

  const auto reply = f.store.query_exercise_history(
      {.user_id = "u1", .exercises = {{.exercise_ref_id = "ex-bench", .limit = 1}}});
  REQUIRE(reply.ok);
  CHECK(session_ids(reply.exercises[0]) == Ids{"s1"});
}
