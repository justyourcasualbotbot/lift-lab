#include "systems/persistence/persistence_system.hpp"

#include <sqlite3.h>
#include <ws/bus/bus.h>

#include <atomic>
#include <catch2/catch_test_macros.hpp>
#include <chrono>
#include <cstdint>
#include <filesystem>
#include <iostream>
#include <memory>
#include <nlohmann/json.hpp>
#include <optional>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>

namespace {

using namespace lift_lab;
using namespace lift_lab::persistence;

constexpr auto kRequestTimeout = std::chrono::milliseconds(3000);

class TempDir {
 public:
  TempDir() {
    static std::atomic<std::uint64_t> counter{0};
    const auto suffix =
        std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()) + "_" +
        std::to_string(++counter);
    path_ = std::filesystem::temp_directory_path() / ("lift_lab_persist_test_" + suffix);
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

[[nodiscard]] std::filesystem::path resolve_migrations_dir() {
  if (std::filesystem::exists("migrations/0001_initial.sql")) {
    return {"migrations"};
  }
  if (std::filesystem::exists("../../migrations/0001_initial.sql")) {
    return {"../../migrations"};
  }
  return {"migrations"};
}

template <typename ReplyT, typename RequestT>
[[nodiscard]] ReplyT must_request(ws::Bus& bus, RequestT request) {
  auto res = bus.send_request<ReplyT>(std::move(request), ws::CommandOptions{}, kRequestTimeout);
  REQUIRE(res.has_value());
  return std::move(*res);
}

template <typename T>
[[nodiscard]] const T& require_present(const std::optional<T>& opt) {
  REQUIRE(opt.has_value());
  if (!opt.has_value()) {
    throw std::runtime_error("expected optional value to be present");
  }
  return *opt;
}

[[nodiscard]] std::vector<core::MuscleGroup> sample_muscle_groups() {
  return {
      core::MuscleGroup{
          .id = "chest",
          .name = "Chest",
          .region = core::MuscleRegion::kUpperPush,
          .default_recovery_hours = 48,
          .default_min_freq_per_week = 2,
          .default_max_freq_per_week = 4,
      },
      core::MuscleGroup{
          .id = "triceps",
          .name = "Triceps",
          .region = core::MuscleRegion::kArms,
          .default_recovery_hours = 36,
          .default_min_freq_per_week = 2,
          .default_max_freq_per_week = 4,
      },
      core::MuscleGroup{
          .id = "quads",
          .name = "Quadriceps",
          .region = core::MuscleRegion::kLowerQuad,
          .default_recovery_hours = 72,
          .default_min_freq_per_week = 2,
          .default_max_freq_per_week = 3,
      },
      core::MuscleGroup{
          .id = "lats",
          .name = "Lats",
          .region = core::MuscleRegion::kUpperPull,
          .default_recovery_hours = 48,
          .default_min_freq_per_week = 2,
          .default_max_freq_per_week = 4,
      },
  };
}

[[nodiscard]] core::MasterExercise make_bench_exercise() {
  return core::MasterExercise{
      .id = "ex-bench-barbell",
      .canonical_name = "Barbell Bench Press",
      .movement_pattern = core::MovementPattern::kHorizontalPush,
      .equipment_category = core::EquipmentCategory::kBarbell,
      .primary_muscle_group_id = "chest",
      .secondary_muscles = {core::SecondaryMuscleWeight{.muscle_group_id = "triceps",
                                                        .volume_weight = 0.5}},
      .is_benchmark_eligible = true,
      .biomechanical_profile = "flat_press_mid_range",
      .created_at_epoch_ms = 1700000000000LL,
  };
}

[[nodiscard]] core::MasterExercise make_squat_exercise() {
  return core::MasterExercise{
      .id = "ex-squat-barbell",
      .canonical_name = "Barbell Back Squat",
      .movement_pattern = core::MovementPattern::kSquat,
      .equipment_category = core::EquipmentCategory::kBarbell,
      .primary_muscle_group_id = "quads",
      .secondary_muscles = {},
      .is_benchmark_eligible = true,
      .biomechanical_profile = "high_bar_knee_dominant",
      .created_at_epoch_ms = 1700000000100LL,
  };
}

[[nodiscard]] core::MasterExercise make_pulldown_exercise() {
  return core::MasterExercise{
      .id = "ex-lat-pulldown",
      .canonical_name = "Cable Lat Pulldown",
      .movement_pattern = core::MovementPattern::kVerticalPull,
      .equipment_category = core::EquipmentCategory::kCable,
      .primary_muscle_group_id = "lats",
      .secondary_muscles = {},
      .is_benchmark_eligible = false,
      .biomechanical_profile = "vertical_pull_sagittal",
      .created_at_epoch_ms = 1700000000200LL,
  };
}

[[nodiscard]] std::uint64_t total_sqlite_footprint_bytes(const std::filesystem::path& db_path) {
  std::uint64_t total = 0;
  std::error_code ec;
  for (const auto& suffix : {"", "-wal", "-shm"}) {
    const std::filesystem::path candidate(db_path.string() + suffix);
    if (std::filesystem::exists(candidate, ec) && !ec) {
      const auto sz = std::filesystem::file_size(candidate, ec);
      if (!ec) {
        total += sz;
      }
    }
  }
  return total;
}

[[nodiscard]] std::string verify_first_boot_migrations(
    const std::filesystem::path& db_path, const std::filesystem::path& migrations_dir) {
  auto bus = std::make_shared<ws::Bus>();
  auto obs_ep = bus->create_endpoint(ws::EndpointConfig{.name = "observer"});
  if (!obs_ep.has_value()) {
    return "create_endpoint failed";
  }

  std::vector<MigrationApplied> migrations;
  std::vector<PersistenceStarted> started_events;
  auto mig_sub = bus->subscribe<MigrationApplied>(
      *obs_ep, [&](const MigrationApplied& ev) { migrations.push_back(ev); });
  auto start_sub = bus->subscribe<PersistenceStarted>(
      *obs_ep, [&](const PersistenceStarted& ev) { started_events.push_back(ev); });
  if (!mig_sub.has_value() || !start_sub.has_value()) {
    return "subscribe failed";
  }

  PersistenceSystem sys(bus, PersistenceOptions{
                                 .db_path = db_path,
                                 .migrations_dir = migrations_dir,
                                 .create_parent_dirs = true,
                             });
  if (sys.name() != "persistence" || sys.health().status != HealthStatus::Stopped) {
    return "initial state mismatch";
  }
  if (!sys.start().has_value() || sys.health().status != HealthStatus::Healthy) {
    return "start failed";
  }
  if (!(*obs_ep)->drain().has_value()) {
    return "drain failed";
  }
  if (migrations.size() != 2 || migrations[0].version != "0001_initial" ||
      migrations[1].version != "0002_program_version") {
    return "MigrationApplied event mismatch";
  }
  if (started_events.size() != 1 || started_events[0].latest_migration != "0002_program_version" ||
      started_events[0].applied_migrations_count != 2) {
    return "PersistenceStarted event mismatch";
  }

  const auto seed_res = bus->send_request<SeedMuscleGroupsReply>(
      SeedMuscleGroupsRequest{.muscle_groups = sample_muscle_groups()}, ws::CommandOptions{},
      kRequestTimeout);
  if (!seed_res.has_value() || !seed_res->ok || seed_res->inserted_count != 4 ||
      seed_res->total_count != 4) {
    return "seed muscle groups failed";
  }
  if (!sys.stop().has_value() || sys.health().status != HealthStatus::Stopped) {
    return "stop failed";
  }
  return {};
}

[[nodiscard]] std::string verify_wal_and_fk_pragmas(const std::filesystem::path& db_path,
                                                    const std::filesystem::path& migrations_dir) {
  SqliteStore direct_store;
  if (!direct_store
           .open(PersistenceOptions{
               .db_path = db_path,
               .migrations_dir = migrations_dir,
               .create_parent_dirs = false,
           })
           .has_value()) {
    return "direct store open failed";
  }
  const auto journal_mode = direct_store.pragma_string("journal_mode");
  const auto fk_enabled = direct_store.pragma_int("foreign_keys");
  if (!journal_mode.has_value() || *journal_mode != "wal") {
    return "journal_mode is not wal";
  }
  if (!fk_enabled.has_value() || *fk_enabled != 1) {
    return "foreign_keys is not enabled";
  }
  if (!direct_store.close().has_value()) {
    return "direct store close failed";
  }
  return {};
}

[[nodiscard]] std::string verify_second_boot_idempotent(
    const std::filesystem::path& db_path, const std::filesystem::path& migrations_dir) {
  auto bus = std::make_shared<ws::Bus>();
  auto obs_ep = bus->create_endpoint(ws::EndpointConfig{.name = "observer2"});
  if (!obs_ep.has_value()) {
    return "create_endpoint failed";
  }

  std::vector<MigrationApplied> migrations;
  std::vector<PersistenceStarted> started_events;
  auto mig_sub = bus->subscribe<MigrationApplied>(
      *obs_ep, [&](const MigrationApplied& ev) { migrations.push_back(ev); });
  auto start_sub = bus->subscribe<PersistenceStarted>(
      *obs_ep, [&](const PersistenceStarted& ev) { started_events.push_back(ev); });
  if (!mig_sub.has_value() || !start_sub.has_value()) {
    return "subscribe failed";
  }

  PersistenceSystem sys(bus, PersistenceOptions{
                                 .db_path = db_path,
                                 .migrations_dir = migrations_dir,
                                 .create_parent_dirs = true,
                             });
  if (!sys.start().has_value() || !(*obs_ep)->drain().has_value()) {
    return "second boot start/drain failed";
  }
  if (!migrations.empty()) {
    return "expected zero newly applied migrations on restart";
  }
  if (started_events.size() != 1 || started_events[0].latest_migration != "0002_program_version" ||
      started_events[0].applied_migrations_count != 2) {
    return "second boot PersistenceStarted mismatch";
  }

  const auto mg_list = bus->send_request<ListMuscleGroupsReply>(
      ListMuscleGroupsRequest{}, ws::CommandOptions{}, kRequestTimeout);
  if (!mg_list.has_value() || !mg_list->ok || mg_list->muscle_groups.size() != 4) {
    return "persisted muscle groups missing on restart";
  }

  const auto reseed = bus->send_request<SeedMuscleGroupsReply>(
      SeedMuscleGroupsRequest{.muscle_groups = sample_muscle_groups()}, ws::CommandOptions{},
      kRequestTimeout);
  if (!reseed.has_value() || !reseed->ok || reseed->inserted_count != 0 ||
      reseed->total_count != 4) {
    return "muscle group reseed not idempotent";
  }
  if (!sys.stop().has_value()) {
    return "second boot stop failed";
  }
  return {};
}

[[nodiscard]] core::WorkoutSession build_synthetic_session(int session_idx,
                                                           core::TimestampMs base_epoch_ms,
                                                           int total_sessions,
                                                           int exercises_per_session,
                                                           int sets_per_exercise) {
  constexpr core::TimestampMs kDayMs = 86400000LL;
  const core::TimestampMs start_ms =
      base_epoch_ms +
      ((static_cast<core::TimestampMs>(session_idx) * 365 * kDayMs) / total_sessions);

  core::WorkoutSession sess{
      .id = "sess-" + std::to_string(session_idx),
      .user_id = "user_budget",
      .mesocycle_id = "meso-" + std::to_string(session_idx / 30),
      .split_day_id = "day-" + std::to_string(session_idx % 4),
      .phase_tag = core::MesocyclePhase::kIntense,
      .started_at_epoch_ms = start_ms,
      .completed_at_epoch_ms = start_ms + 3600000LL,
      .device_id = "phone-1",
      .sync_status = core::SessionSyncStatus::kSynced,
      .readiness_tag = core::ReadinessTag::kNormal,
      .context_tags = {"gym_a"},
      .exercises = {},
      .notes =
          {
              core::SessionLogNote{
                  .id = "sn-" + std::to_string(session_idx),
                  .user_id = "user_budget",
                  .session_id = "sess-" + std::to_string(session_idx),
                  .performed_exercise_id = std::nullopt,
                  .content = "Solid progression session #" + std::to_string(session_idx),
                  .created_at_epoch_ms = start_ms + 1800000LL,
              },
          },
  };
  sess.exercises.reserve(static_cast<std::size_t>(exercises_per_session));

  for (int e = 0; e < exercises_per_session; ++e) {
    const std::string ref_id = "ex-" + std::to_string(((session_idx % 12) * 5) + e);
    const std::string pe_id = "pe-" + std::to_string(session_idx) + "-" + std::to_string(e);
    core::PerformedExercise pe{
        .id = pe_id,
        .session_id = sess.id,
        .program_slot_id = "slot-" + std::to_string(e),
        .planned_exercise_ref_id = ref_id,
        .actual_exercise_ref_id = ref_id,
        .swap_reason = std::nullopt,
        .superset_group_id = std::nullopt,
        .execution_order = e,
        .structural_type = core::ExerciseStructuralType::kStandard,
        .equipment_profile_snapshot = std::nullopt,
        .rep_target_established = std::nullopt,
        .total_rep_pool_target = std::nullopt,
        .timer_enabled = (e % 2 == 0),
        .joint_flag = core::JointFlag::kOk,
        .stimulus_rating = core::StimulusRating::kHigh,
        .sets = {},
    };
    pe.sets.reserve(static_cast<std::size_t>(sets_per_exercise));

    for (int k = 0; k < sets_per_exercise; ++k) {
      const double target_weight = 80.0 + (static_cast<double>(e) * 10.0);
      core::PerformedSet ps{
          .id = "set-" + std::to_string(session_idx) + "-" + std::to_string(e) + "-" +
                std::to_string(k),
          .performed_exercise_id = pe_id,
          .set_index = k,
          .set_kind = k == 0 ? core::SetKind::kWarmup : core::SetKind::kWorking,
          .rest_before_sec = pe.timer_enabled ? std::optional<std::int32_t>(120) : std::nullopt,
          .set_duration_sec = pe.timer_enabled ? std::optional<std::int32_t>(28) : std::nullopt,
          .avg_rep_time_sec = pe.timer_enabled ? std::optional<double>(2.8) : std::nullopt,
          .prescribed_target_snapshot =
              core::PrescribedSetTarget{
                  .target_weight_kg = target_weight,
                  .target_reps = 10,
                  .target_rir = 1.5,
                  .policy_version = "det-v1",
              },
          .clusters =
              {
                  core::SetClusterEntry{
                      .cluster_index = 0,
                      .cluster_type = core::SetClusterType::kPrimary,
                      .weight_kg = target_weight,
                      .weight_unit = core::WeightUnit::kKg,
                      .reps_completed = 10,
                      .rir = 1.0,
                      .failure_rep_marker = std::nullopt,
                      .predicted_failure_rep = std::nullopt,
                      .followup_target = std::nullopt,
                      .intra_cluster_rest_sec = std::nullopt,
                  },
              },
      };
      if (k == sets_per_exercise - 1) {
        ps.clusters.push_back(core::SetClusterEntry{
            .cluster_index = 1,
            .cluster_type = core::SetClusterType::kDropset,
            .weight_kg = 60.0 + (static_cast<double>(e) * 7.5),
            .weight_unit = core::WeightUnit::kKg,
            .reps_completed = 8,
            .rir = 0.0,
            .failure_rep_marker = std::nullopt,
            .predicted_failure_rep = std::nullopt,
            .followup_target = std::nullopt,
            .intra_cluster_rest_sec = 12,
        });
      }
      pe.sets.push_back(std::move(ps));
    }
    sess.exercises.push_back(std::move(pe));
  }
  return sess;
}

// Sanitizers slow the query several times over (docs/testing_spec.md 4.2), so only
// the other builds are held to the product ceiling.
#if defined(__SANITIZE_ADDRESS__) || defined(__SANITIZE_THREAD__)
constexpr double kQueryCeilingMs = 450.0;
#else
constexpr double kQueryCeilingMs = 150.0;
#endif

constexpr int kBudgetExercises = 60;

// The exercises and mesocycles that the synthetic sessions name.
void seed_budget_catalog(ws::Bus& bus) {
  REQUIRE(must_request<SeedMuscleGroupsReply>(
              bus, SeedMuscleGroupsRequest{.muscle_groups = sample_muscle_groups()})
              .ok);
  std::vector<core::MasterExercise> exercises;
  for (int e = 0; e < kBudgetExercises; ++e) {
    core::MasterExercise exercise = make_bench_exercise();
    exercise.id = "ex-" + std::to_string(e);
    exercise.canonical_name = "Exercise " + std::to_string(e);
    exercises.push_back(std::move(exercise));
  }
  REQUIRE(must_request<SeedMasterExercisesReply>(bus,
                                                 SeedMasterExercisesRequest{.exercises = exercises})
              .ok);
  for (int m = 0; m < 7; ++m) {
    const std::string program_id = "prog-" + std::to_string(m);
    core::Program program{};
    program.id = program_id;
    program.user_id = "user_budget";
    program.name = "Block " + std::to_string(m);
    program.status = core::ProgramStatus::kActive;
    program.history_window_x = 6;
    program.active_mesocycle = core::Mesocycle{};
    program.active_mesocycle->id = "meso-" + std::to_string(m);
    program.active_mesocycle->program_id = program_id;
    program.active_mesocycle->user_id = "user_budget";
    program.active_mesocycle->cycle_number = 1;
    program.active_mesocycle->current_phase = core::MesocyclePhase::kIntense;
    REQUIRE(must_request<ProgramReply>(bus, SaveProgramRequest{.program = program}).ok);
  }
}

// Time of one history request over every exercise, and the entries it returned.
[[nodiscard]] std::pair<double, std::size_t> time_history_query(ws::Bus& bus, int limit) {
  QueryExerciseHistoryRequest request{.user_id = "user_budget", .exercises = {}};
  for (int e = 0; e < kBudgetExercises; ++e) {
    request.exercises.push_back({.exercise_ref_id = "ex-" + std::to_string(e), .limit = limit});
  }
  const auto begin = std::chrono::steady_clock::now();
  const auto reply = bus.send_request<QueryExerciseHistoryReply>(
      std::move(request), ws::CommandOptions{}, kRequestTimeout);
  const auto end = std::chrono::steady_clock::now();
  REQUIRE(reply.has_value());
  REQUIRE(reply->ok);
  std::size_t entries = 0;
  for (const auto& history : reply->exercises) {
    entries += history.entries.size();
  }
  return {std::chrono::duration<double, std::milli>(end - begin).count(), entries};
}

[[nodiscard]] std::pair<double, std::size_t> time_last_working_query(ws::Bus& bus) {
  const auto begin = std::chrono::steady_clock::now();
  const auto reply = bus.send_request<QueryLastWorkingSessionsReply>(
      QueryLastWorkingSessionsRequest{.user_id = "user_budget", .as_of_epoch_ms = 1800000000000LL},
      ws::CommandOptions{}, kRequestTimeout);
  const auto end = std::chrono::steady_clock::now();
  REQUIRE(reply.has_value());
  REQUIRE(reply->ok);
  return {std::chrono::duration<double, std::milli>(end - begin).count(), reply->exercises.size()};
}

// A typical window of 6, and the largest of 20, which reaches every entry.
[[nodiscard]] std::string check_history_budget(ws::Bus& bus, std::size_t stored_entries) {
  const auto [history_ms, history_entries] = time_history_query(bus, 6);
  const auto [history_max_ms, history_max_entries] = time_history_query(bus, 20);
  std::cout << "[budget] history_60x6_ms=" << history_ms << " (" << history_entries
            << " entries), history_60x20_ms=" << history_max_ms << " (" << history_max_entries
            << " entries)\n";
  const auto [working_ms, working_exercises] = time_last_working_query(bus);
  std::cout << "[budget] last_working_ms=" << working_ms << " (" << working_exercises
            << " exercises)\n";
  if (working_exercises != kBudgetExercises) {
    return "last working exercise count mismatch";
  }
  if (working_ms >= kQueryCeilingMs) {
    return "last working query exceeded " + std::to_string(kQueryCeilingMs) +
           " ms: " + std::to_string(working_ms);
  }
  if (history_entries != 360 || history_max_entries != stored_entries) {
    return "history entry count mismatch";
  }
  if (history_ms >= kQueryCeilingMs || history_max_ms >= kQueryCeilingMs) {
    return "history query exceeded " + std::to_string(kQueryCeilingMs) +
           " ms: 6=" + std::to_string(history_ms) + " 20=" + std::to_string(history_max_ms);
  }
  return {};
}

[[nodiscard]] std::string run_one_year_budget_scenario() {
  const TempDir dir;
  const auto db_path = dir.path() / "one_year_budget.db";
  auto bus = std::make_shared<ws::Bus>();
  auto obs_ep = bus->create_endpoint(ws::EndpointConfig{.name = "budget_obs"});
  if (!obs_ep.has_value()) {
    return "create_endpoint failed";
  }

  std::vector<WalCheckpointed> ckpt_events;
  auto ckpt_sub = bus->subscribe<WalCheckpointed>(
      *obs_ep, [&](const WalCheckpointed& ev) { ckpt_events.push_back(ev); });
  if (!ckpt_sub.has_value()) {
    return "subscribe WalCheckpointed failed";
  }

  PersistenceSystem sys(bus, PersistenceOptions{
                                 .db_path = db_path,
                                 .migrations_dir = resolve_migrations_dir(),
                             });
  if (!sys.start().has_value()) {
    return "start failed";
  }

  seed_budget_catalog(*bus);

  constexpr int kSessionsCount = 200;
  constexpr int kExercisesPerSession = 5;
  constexpr int kSetsPerExercise = 4;  // 200 * 5 * 4 = 4,000 PerformedSets.
  constexpr core::TimestampMs kBaseEpochMs = 1700000000000LL;
  constexpr core::TimestampMs kDayMs = 86400000LL;

  for (int s = 0; s < kSessionsCount; ++s) {
    auto sess = build_synthetic_session(s, kBaseEpochMs, kSessionsCount, kExercisesPerSession,
                                        kSetsPerExercise);
    const auto save_res = bus->send_request<WorkoutSessionReply>(
        AppendWorkoutSessionRequest{.session = std::move(sess)}, ws::CommandOptions{},
        kRequestTimeout);
    if (!save_res.has_value() || !save_res->ok || !save_res->inserted) {
      return "save synthetic session failed";
    }
  }

  const auto ckpt_res = bus->send_request<CheckpointWalReply>(
      CheckpointWalRequest{.truncate = true}, ws::CommandOptions{}, kRequestTimeout);
  if (!ckpt_res.has_value() || !ckpt_res->ok || !(*obs_ep)->drain().has_value()) {
    return "checkpoint WAL failed";
  }
  if (ckpt_events.size() != 1 || !ckpt_events[0].truncated) {
    return "WalCheckpointed event mismatch";
  }

  const std::uint64_t footprint_bytes = total_sqlite_footprint_bytes(db_path);
  const double footprint_mb = static_cast<double>(footprint_bytes) / (1024.0 * 1024.0);

  const core::TimestampMs ninety_day_start = kBaseEpochMs + (275 * kDayMs);
  const core::TimestampMs year_end = kBaseEpochMs + (366 * kDayMs);

  const auto t90_begin = std::chrono::steady_clock::now();
  const auto q90 = bus->send_request<QuerySessionsWindowReply>(
      QuerySessionsWindowRequest{
          .user_id = "user_budget",
          .since_epoch_ms = ninety_day_start,
          .until_epoch_ms = year_end,
      },
      ws::CommandOptions{}, kRequestTimeout);
  const auto t90_end = std::chrono::steady_clock::now();
  const double q90_ms = std::chrono::duration<double, std::milli>(t90_end - t90_begin).count();
  if (!q90.has_value() || !q90->ok || q90->sessions.empty()) {
    return "90d window query failed";
  }

  const auto t365_begin = std::chrono::steady_clock::now();
  const auto q365 = bus->send_request<QuerySessionsWindowReply>(
      QuerySessionsWindowRequest{
          .user_id = "user_budget",
          .since_epoch_ms = kBaseEpochMs,
          .until_epoch_ms = year_end,
      },
      ws::CommandOptions{}, kRequestTimeout);
  const auto t365_end = std::chrono::steady_clock::now();
  const double q365_ms = std::chrono::duration<double, std::milli>(t365_end - t365_begin).count();
  if (!q365.has_value() || !q365->ok || q365->sessions.size() != kSessionsCount) {
    return "365d window query count mismatch";
  }

  std::size_t total_sets = 0;
  for (const auto& s : q365->sessions) {
    for (const auto& e : s.exercises) {
      total_sets += e.sets.size();
    }
  }
  const auto expected_sets = static_cast<std::size_t>(kSessionsCount) *
                             static_cast<std::size_t>(kExercisesPerSession) *
                             static_cast<std::size_t>(kSetsPerExercise);
  if (total_sets != expected_sets) {
    return "total set count mismatch";
  }

  std::cout << "[budget] 1yr_db_mb=" << footprint_mb << " (" << footprint_bytes
            << " bytes), query_90d_ms=" << q90_ms << ", query_365d_ms=" << q365_ms << '\n';

  if (auto failure = check_history_budget(
          *bus, std::size_t{kSessionsCount} * std::size_t{kExercisesPerSession});
      !failure.empty()) {
    return failure;
  }

  if (footprint_mb > 30.0) {
    return "1yr DB footprint exceeded 30 MB: " + std::to_string(footprint_mb);
  }
  if (q90_ms >= kQueryCeilingMs || q365_ms >= kQueryCeilingMs) {
    return "analytics window query exceeded " + std::to_string(kQueryCeilingMs) +
           " ms: 90d=" + std::to_string(q90_ms) + " 365d=" + std::to_string(q365_ms);
  }
  if (!sys.stop().has_value()) {
    return "stop failed";
  }
  return {};
}

void run_concurrent_worker(ws::Bus& bus, int thread_idx, int ops_per_thread,
                           std::atomic<int>& failures) {
  const std::string user = "user_t_" + std::to_string(thread_idx);
  for (int i = 0; i < ops_per_thread; ++i) {
    auto note_res = bus.send_request<PinnedNoteReply>(
        UpsertPinnedNoteRequest{
            .note =
                core::PinnedNote{
                    .id = "note-" + std::to_string(i),
                    .user_id = user,
                    .exercise_ref_id = "ex-bench-barbell",
                    .program_id = std::nullopt,
                    .content = "Thread cue " + std::to_string(thread_idx) + "-" + std::to_string(i),
                    .status = core::PinnedNoteStatus::kActive,
                    .updated_at_epoch_ms = 1000 + i,
                    .version = 1,
                },
        },
        ws::CommandOptions{}, kRequestTimeout);
    if (!note_res.has_value() || !note_res->ok) {
      ++failures;
    }

    auto list_res = bus.send_request<ListPinnedNotesReply>(ListPinnedNotesRequest{.user_id = user},
                                                           ws::CommandOptions{}, kRequestTimeout);
    if (!list_res.has_value() || !list_res->ok) {
      ++failures;
    }

    if (i % 4 == 0) {
      auto ckpt_res = bus.send_request<CheckpointWalReply>(CheckpointWalRequest{.truncate = false},
                                                           ws::CommandOptions{}, kRequestTimeout);
      if (!ckpt_res.has_value() || !ckpt_res->ok) {
        ++failures;
      }
    }
  }

  auto exp_res = bus.send_request<ExportUserDataReply>(ExportUserDataRequest{.user_id = user},
                                                       ws::CommandOptions{}, kRequestTimeout);
  if (!exp_res.has_value() || !exp_res->ok) {
    ++failures;
  }
}

}  // namespace

TEST_CASE("PersistenceSystem migrations are idempotent and enforce SQLite WAL + foreign keys",
          "[persistence][migrations]") {
  const TempDir dir;
  const auto db_path = dir.path() / "nested" / "lift_lab.db";
  const auto migrations_dir = resolve_migrations_dir();

  REQUIRE(verify_first_boot_migrations(db_path, migrations_dir).empty());
  REQUIRE(verify_wal_and_fk_pragmas(db_path, migrations_dir).empty());
  REQUIRE(verify_second_boot_idempotent(db_path, migrations_dir).empty());
}

TEST_CASE("MasterExercise append-only immutability is enforced at API and SQLite trigger levels",
          "[persistence][immutability]") {
  const TempDir dir;
  const auto db_path = dir.path() / "immutability.db";
  auto bus = std::make_shared<ws::Bus>();
  PersistenceSystem sys(bus, PersistenceOptions{
                                 .db_path = db_path,
                                 .migrations_dir = resolve_migrations_dir(),
                             });
  REQUIRE(sys.start().has_value());

  REQUIRE(must_request<SeedMuscleGroupsReply>(
              *bus, SeedMuscleGroupsRequest{.muscle_groups = sample_muscle_groups()})
              .ok);

  const auto bench = make_bench_exercise();
  const auto squat = make_squat_exercise();

  const auto seed1 = must_request<SeedMasterExercisesReply>(
      *bus, SeedMasterExercisesRequest{.exercises = {bench, squat}});
  REQUIRE(seed1.ok);
  REQUIRE(seed1.inserted_count == 2);
  REQUIRE(seed1.skipped_count == 0);
  REQUIRE(seed1.total_count == 2);

  const auto seed2 = must_request<SeedMasterExercisesReply>(
      *bus, SeedMasterExercisesRequest{.exercises = {bench, squat}});
  REQUIRE(seed2.ok);
  REQUIRE(seed2.inserted_count == 0);
  REQUIRE(seed2.skipped_count == 2);
  REQUIRE(seed2.total_count == 2);

  // An edited seed entry does not fail the seed: the stored row stays.
  auto mutated_bench = bench;
  mutated_bench.canonical_name = "Mutated Bench Press";
  const auto pulldown = make_pulldown_exercise();
  const auto edited_seed = must_request<SeedMasterExercisesReply>(
      *bus, SeedMasterExercisesRequest{.exercises = {mutated_bench, squat}});
  REQUIRE(edited_seed.ok);
  REQUIRE(edited_seed.skipped_count == 2);
  REQUIRE(edited_seed.conflicting_ids == std::vector<std::string>{bench.id});

  const auto kept =
      must_request<MasterExerciseReply>(*bus, GetMasterExerciseRequest{.exercise_id = bench.id});
  REQUIRE(kept.ok);
  REQUIRE(require_present(kept.exercise) == bench);

  const auto appended =
      must_request<MasterExerciseReply>(*bus, AppendMasterExerciseRequest{.exercise = pulldown});
  REQUIRE(appended.ok);
  REQUIRE(appended.exercise == pulldown);

  const auto dup_append =
      must_request<MasterExerciseReply>(*bus, AppendMasterExerciseRequest{.exercise = pulldown});
  REQUIRE_FALSE(dup_append.ok);
  REQUIRE(dup_append.error_code == PersistenceErrorCode::kAlreadyExists);

  auto conflicting_pulldown = pulldown;
  conflicting_pulldown.is_benchmark_eligible = true;
  const auto conflict_append = must_request<MasterExerciseReply>(
      *bus, AppendMasterExerciseRequest{.exercise = conflicting_pulldown});
  REQUIRE_FALSE(conflict_append.ok);
  REQUIRE(conflict_append.error_code == PersistenceErrorCode::kImmutableViolation);

  REQUIRE(sys.stop().has_value());

  sqlite3* raw_db = nullptr;
  REQUIRE(sqlite3_open_v2(db_path.c_str(), &raw_db, SQLITE_OPEN_READWRITE, nullptr) == SQLITE_OK);
  REQUIRE(raw_db != nullptr);

  char* upd_err = nullptr;
  const int upd_rc = sqlite3_exec(
      raw_db,
      "UPDATE master_exercises SET canonical_name = 'Tampered' WHERE id = 'ex-bench-barbell';",
      nullptr, nullptr, &upd_err);
  REQUIRE(upd_rc == SQLITE_CONSTRAINT);
  REQUIRE(sqlite3_extended_errcode(raw_db) == SQLITE_CONSTRAINT_TRIGGER);
  REQUIRE(upd_err != nullptr);
  REQUIRE(std::string(upd_err).find("append-only") != std::string::npos);
  sqlite3_free(upd_err);

  char* del_err = nullptr;
  const int del_rc =
      sqlite3_exec(raw_db, "DELETE FROM master_exercises WHERE id = 'ex-bench-barbell';", nullptr,
                   nullptr, &del_err);
  REQUIRE(del_rc == SQLITE_CONSTRAINT);
  REQUIRE(sqlite3_extended_errcode(raw_db) == SQLITE_CONSTRAINT_TRIGGER);
  REQUIRE(del_err != nullptr);
  REQUIRE(std::string(del_err).find("append-only") != std::string::npos);
  sqlite3_free(del_err);

  REQUIRE(sqlite3_close_v2(raw_db) == SQLITE_OK);
}

TEST_CASE("PersistenceSystem lossless round-trip across catalog, programs, and workout sessions",
          "[persistence][roundtrip]") {
  const TempDir dir;
  auto bus = std::make_shared<ws::Bus>();
  PersistenceSystem sys(bus, PersistenceOptions{
                                 .db_path = dir.path() / "roundtrip.db",
                                 .migrations_dir = resolve_migrations_dir(),
                             });
  REQUIRE(sys.start().has_value());

  REQUIRE(must_request<SeedMuscleGroupsReply>(
              *bus, SeedMuscleGroupsRequest{.muscle_groups = sample_muscle_groups()})
              .ok);
  REQUIRE(must_request<SeedMasterExercisesReply>(
              *bus,
              SeedMasterExercisesRequest{.exercises = {make_bench_exercise(), make_squat_exercise(),
                                                       make_pulldown_exercise()}})
              .ok);

  const auto chest_ex = must_request<ListMasterExercisesReply>(
      *bus, ListMasterExercisesRequest{.muscle_group_id = "chest"});
  REQUIRE(chest_ex.ok);
  REQUIRE(chest_ex.exercises.size() == 1);
  REQUIRE(chest_ex.exercises[0] == make_bench_exercise());

  const auto search_ex = must_request<ListMasterExercisesReply>(
      *bus, ListMasterExercisesRequest{.search_query = "squat"});
  REQUIRE(search_ex.ok);
  REQUIRE(search_ex.exercises.size() == 1);
  REQUIRE(search_ex.exercises[0].id == "ex-squat-barbell");

  const core::UserExerciseOverlay custom_overlay{
      .exercise_ref_id = "custom-incline-db",
      .user_id = "user_1",
      .master_exercise_id = std::nullopt,
      .is_custom = true,
      .custom_name = "Incline DB Press 30deg",
      .custom_primary_muscle_id = "chest",
      .custom_secondary_muscles = {core::SecondaryMuscleWeight{.muscle_group_id = "triceps",
                                                               .volume_weight = 0.5}},
      .is_benchmark_eligible_override = false,
      .is_archived = false,
      .updated_at_epoch_ms = 1700001000000LL,
      .version = 3,
  };
  const core::UserExerciseOverlay archived_overlay{
      .exercise_ref_id = "ex-bench-barbell",
      .user_id = "user_1",
      .master_exercise_id = "ex-bench-barbell",
      .is_custom = false,
      .custom_name = "Competition Bench",
      .custom_primary_muscle_id = std::nullopt,
      .custom_secondary_muscles = {},
      .is_benchmark_eligible_override = std::nullopt,
      .is_archived = true,
      .updated_at_epoch_ms = 1700001000500LL,
      .version = 2,
  };
  REQUIRE(must_request<UserExerciseOverlayReply>(
              *bus, UpsertUserExerciseOverlayRequest{.overlay = custom_overlay})
              .ok);
  REQUIRE(must_request<UserExerciseOverlayReply>(
              *bus, UpsertUserExerciseOverlayRequest{.overlay = archived_overlay})
              .ok);

  const auto active_overlays = must_request<ListUserExerciseOverlaysReply>(
      *bus, ListUserExerciseOverlaysRequest{.user_id = "user_1", .include_archived = false});
  REQUIRE(active_overlays.ok);
  REQUIRE(active_overlays.overlays.size() == 1);
  REQUIRE(active_overlays.overlays[0] == custom_overlay);

  const auto all_overlays = must_request<ListUserExerciseOverlaysReply>(
      *bus, ListUserExerciseOverlaysRequest{.user_id = "user_1", .include_archived = true});
  REQUIRE(all_overlays.ok);
  REQUIRE(all_overlays.overlays.size() == 2);

  const core::EquipmentSetupProfile prof1{
      .id = "eq-1",
      .user_id = "user_1",
      .exercise_ref_id = "ex-bench-barbell",
      .profile_name = "Main Gym Rack A",
      .is_default = true,
      .attributes =
          core::EquipmentSetupAttributes{
              .bench_angle_deg = 0.0,
              .j_hook_height = "hole_11",
              .safety_pin_slot = "hole_7",
              .cable_pulley_height = std::nullopt,
              .seat_slot = std::nullopt,
              .attachment = std::nullopt,
              .grip_width = "ring_finger_on_knurl",
              .custom_kv = {{"bar_type", "power_bar"}, {"collar", "calibrated"}},
          },
      .load_increment_kg = 2.5,
      .updated_at_epoch_ms = 1700002000000LL,
      .version = 1,
  };
  const core::EquipmentSetupProfile prof2{
      .id = "eq-2",
      .user_id = "user_1",
      .exercise_ref_id = "ex-bench-barbell",
      .profile_name = "Home Rack",
      .is_default = true,
      .attributes =
          core::EquipmentSetupAttributes{
              .bench_angle_deg = std::nullopt,
              .j_hook_height = "slot_9",
              .safety_pin_slot = std::nullopt,
              .cable_pulley_height = std::nullopt,
              .seat_slot = std::nullopt,
              .attachment = std::nullopt,
              .grip_width = std::nullopt,
              .custom_kv = {},
          },
      .load_increment_kg = 1.25,
      .updated_at_epoch_ms = 1700002000500LL,
      .version = 1,
  };
  REQUIRE(must_request<EquipmentSetupProfileReply>(
              *bus, SaveEquipmentSetupProfileRequest{.profile = prof1})
              .ok);
  REQUIRE(must_request<EquipmentSetupProfileReply>(
              *bus, SaveEquipmentSetupProfileRequest{.profile = prof2})
              .ok);

  const auto prof_list = must_request<ListEquipmentSetupProfilesReply>(
      *bus, ListEquipmentSetupProfilesRequest{.user_id = "user_1",
                                              .exercise_ref_id = "ex-bench-barbell"});
  REQUIRE(prof_list.ok);
  REQUIRE(prof_list.profiles.size() == 2);
  REQUIRE(prof_list.profiles[0] == prof2);
  // Losing the default flag makes prof1 newer.
  auto expected_prof1 = prof1;
  expected_prof1.is_default = false;
  expected_prof1.version = prof1.version + 1;
  expected_prof1.updated_at_epoch_ms = prof2.updated_at_epoch_ms;
  REQUIRE(prof_list.profiles[1] == expected_prof1);

  const core::PinnedNote note{
      .id = "note-1",
      .user_id = "user_1",
      .exercise_ref_id = "ex-bench-barbell",
      .program_id = "prog-1",
      .content = "Keep scapulae retracted on eccentric.",
      .status = core::PinnedNoteStatus::kActive,
      .updated_at_epoch_ms = 1700003000000LL,
      .version = 1,
  };
  REQUIRE(must_request<PinnedNoteReply>(*bus, UpsertPinnedNoteRequest{.note = note}).ok);

  const auto active_notes = must_request<ListPinnedNotesReply>(
      *bus,
      ListPinnedNotesRequest{
          .user_id = "user_1", .exercise_ref_id = "ex-bench-barbell", .include_dismissed = false});
  REQUIRE(active_notes.ok);
  REQUIRE(active_notes.notes.size() == 1);
  REQUIRE(active_notes.notes[0] == note);

  const auto dismissed =
      must_request<PinnedNoteReply>(*bus, DismissPinnedNoteRequest{
                                              .user_id = "user_1",
                                              .note_id = "note-1",
                                              .updated_at_epoch_ms = 1700003100000LL,
                                          });
  REQUIRE(dismissed.ok);
  const auto& dismissed_note = require_present(dismissed.note);
  REQUIRE(dismissed_note.status == core::PinnedNoteStatus::kDismissed);
  REQUIRE(dismissed_note.version == 2);

  const auto active_after_dismiss = must_request<ListPinnedNotesReply>(
      *bus, ListPinnedNotesRequest{.user_id = "user_1", .include_dismissed = false});
  REQUIRE(active_after_dismiss.ok);
  REQUIRE(active_after_dismiss.notes.empty());

  const auto all_notes = must_request<ListPinnedNotesReply>(
      *bus, ListPinnedNotesRequest{.user_id = "user_1", .include_dismissed = true});
  REQUIRE(all_notes.ok);
  REQUIRE(all_notes.notes.size() == 1);

  const core::
      Program
          program{
              .id = "prog-1",
              .user_id = "user_1",
              .name = "Upper/Lower Hypertrophy",
              .goal = "Strength & Hypertrophy",
              .status = core::ProgramStatus::kActive,
              .history_window_x = 6,
              .created_at_epoch_ms = 1700004000000LL,
              .updated_at_epoch_ms = 1700004000000LL,
              .split_days =
                  {
                      core::WorkoutSplitDay{
                          .id = "day-1",
                          .program_id = "prog-1",
                          .day_index = 0,
                          .name = "Upper A",
                          .target_muscle_group_ids = {"chest", "triceps", "lats"},
                          .slots =
                              {
                                  core::ProgramExerciseSlot{
                                      .id = "slot-1",
                                      .split_day_id = "day-1",
                                      .order_index = 0,
                                      .exercise_ref_id = "ex-bench-barbell",
                                      .equipment_profile_id = "eq-2",
                                      .structural_type = core::ExerciseStructuralType::kStandard,
                                      .superset_group_id = std::nullopt,
                                      .is_benchmark = true,
                                      .planned_warmups =
                                          {
                                              core::PlannedWarmupSet{
                                                  .sets = 2,
                                                  .reps = 8,
                                                  .weight_kg = 40.0,
                                                  .weight_unit = core::WeightUnit::kKg},
                                              core::PlannedWarmupSet{.sets = 1,
                                                                     .reps = 5,
                                                                     .weight_kg = std::nullopt,
                                                                     .weight_unit =
                                                                         core::WeightUnit::kKg},
                                          },
                                      .target_sets = 3,
                                      .target_rep_spec = core::TargetRepSpec::from_rep_range(6, 10),
                                      .starting_weight_kg = 100.0,
                                      .weight_unit = core::WeightUnit::kKg,
                                      .default_intensifier = core::IntensifierType::kNone,
                                      .program_comments = "Pause 1s on chest",
                                  },
                                  core::ProgramExerciseSlot{
                                      .id = "slot-2",
                                      .split_day_id = "day-1",
                                      .order_index = 1,
                                      .exercise_ref_id = "ex-lat-pulldown",
                                      .equipment_profile_id = std::nullopt,
                                      .structural_type = core::ExerciseStructuralType::kMyorepMatch,
                                      .superset_group_id = std::nullopt,
                                      .is_benchmark = false,
                                      .planned_warmups = {},
                                      .target_sets = 3,
                                      .target_rep_spec =
                                          core::TargetRepSpec::from_total_rep_pool(45),
                                      .starting_weight_kg = 0.0,
                                      .weight_unit = core::WeightUnit::kKg,
                                      .default_intensifier = core::IntensifierType::kMyorep,
                                      .program_comments = "Match rep pool",
                                  },
                                  core::ProgramExerciseSlot{
                                      .id = "slot-3",
                                      .split_day_id = "day-1",
                                      .order_index = 2,
                                      .exercise_ref_id = "custom-incline-db",
                                      .equipment_profile_id = std::nullopt,
                                      .structural_type = core::ExerciseStructuralType::kStandard,
                                      .superset_group_id = std::nullopt,
                                      .is_benchmark = false,
                                      .planned_warmups = {},
                                      .target_sets = 2,
                                      .target_rep_spec =
                                          core::TargetRepSpec::from_rep_range(10, 14),
                                      .starting_weight_kg = std::nullopt,
                                      .weight_unit = core::WeightUnit::kLb,
                                      .default_intensifier = core::IntensifierType::kDropset,
                                      .program_comments = "",
                                  },
                              },
                      },
                  },
              .active_mesocycle =
                  core::Mesocycle{
                      .id = "meso-1",
                      .program_id = "prog-1",
                      .user_id = "user_1",
                      .cycle_number = 1,
                      .current_phase = core::MesocyclePhase::kInitial,
                      .phase_week_plan =
                          core::PhaseWeekPlan{
                              .initial_weeks = 1,
                              .intense_weeks = 4,
                              .deload_weeks = 1,
                              .benchmark_weeks = 1,
                          },
                      .start_date_epoch_ms = 1700004000000LL,
                      .end_date_epoch_ms = std::nullopt,
                      .benchmark_discontinuous = true,
                  },
          };

  const auto saved_prog = must_request<ProgramReply>(*bus, SaveProgramRequest{.program = program});
  REQUIRE(saved_prog.ok);
  const auto& saved_program_val = require_present(saved_prog.program);
  auto stored_program = program;
  stored_program.version = 1;
  REQUIRE(saved_program_val == stored_program);
  REQUIRE(saved_program_val.split_days[0].slots[0].starting_weight_kg == 100.0);
  REQUIRE(require_present(saved_program_val.split_days[0].slots[1].starting_weight_kg) == 0.0);
  REQUIRE_FALSE(saved_program_val.split_days[0].slots[2].starting_weight_kg.has_value());

  const auto fetched_prog = must_request<ProgramReply>(
      *bus, GetProgramRequest{.user_id = "user_1", .program_id = "prog-1"});
  REQUIRE(fetched_prog.ok);
  REQUIRE(fetched_prog.program == stored_program);

  const auto advanced =
      must_request<MesocycleReply>(*bus, AdvanceMesocyclePhaseRequest{
                                             .user_id = "user_1",
                                             .program_id = "prog-1",
                                             .mesocycle_id = "meso-1",
                                             .next_phase = core::MesocyclePhase::kIntense,
                                             .updated_at_epoch_ms = 1700500000000LL,
                                         });
  REQUIRE(advanced.ok);
  REQUIRE(require_present(advanced.mesocycle).current_phase == core::MesocyclePhase::kIntense);

  const core::WorkoutSession
      session{
          .id = "sess-1",
          .user_id = "user_1",
          .mesocycle_id = "meso-1",
          .split_day_id = "day-1",
          .phase_tag = core::MesocyclePhase::kIntense,
          .started_at_epoch_ms = 1700600000000LL,
          .completed_at_epoch_ms = 1700603600000LL,
          .device_id = "phone-pixel",
          .sync_status = core::SessionSyncStatus::kSynced,
          .readiness_tag = core::ReadinessTag::kHigh,
          .context_tags = {"well_rested", "morning"},
          .exercises =
              {
                  core::PerformedExercise{
                      .id = "pe-1",
                      .session_id = "sess-1",
                      .program_slot_id = "slot-1",
                      .planned_exercise_ref_id = "ex-bench-barbell",
                      .actual_exercise_ref_id = "ex-bench-barbell",
                      .swap_reason = std::nullopt,
                      .superset_group_id = std::nullopt,
                      .execution_order = 0,
                      .structural_type = core::ExerciseStructuralType::kStandard,
                      .equipment_profile_snapshot = prof2,
                      .rep_target_established = 8,
                      .total_rep_pool_target = std::nullopt,
                      .timer_enabled = true,
                      .joint_flag = core::JointFlag::kOk,
                      .stimulus_rating = core::StimulusRating::kHigh,
                      .sets =
                          {
                              core::PerformedSet{
                                  .id = "set-1",
                                  .performed_exercise_id = "pe-1",
                                  .set_index = 0,
                                  .set_kind = core::SetKind::kWorking,
                                  .rest_before_sec = 0,
                                  .set_duration_sec = 24,
                                  .avg_rep_time_sec = 3.0,
                                  .prescribed_target_snapshot =
                                      core::PrescribedSetTarget{
                                          .target_weight_kg = 100.0,
                                          .target_reps = 8,
                                          .target_rir = 0.0,
                                          .policy_version = "det-v1",
                                      },
                                  .clusters =
                                      {
                                          core::SetClusterEntry{
                                              .cluster_index = 0,
                                              .cluster_type = core::SetClusterType::kPrimary,
                                              .weight_kg = 100.0,
                                              .weight_unit = core::WeightUnit::kKg,
                                              .reps_completed = 8,
                                              .rir = 0.0,
                                              .failure_rep_marker = 8,
                                              .predicted_failure_rep = 9,
                                              .followup_target =
                                                  core::FollowupClusterTarget{
                                                      .next_cluster_type =
                                                          core::SetClusterType::kDropset,
                                                      .target_weight_kg = 80.0,
                                                      .target_reps = 6,
                                                  },
                                              .intra_cluster_rest_sec = 0,
                                          },
                                          core::SetClusterEntry{
                                              .cluster_index = 1,
                                              .cluster_type = core::SetClusterType::kDropset,
                                              .weight_kg = 80.0,
                                              .weight_unit = core::WeightUnit::kKg,
                                              .reps_completed = 6,
                                              .rir = 1.0,
                                              .failure_rep_marker = std::nullopt,
                                              .predicted_failure_rep = std::nullopt,
                                              .followup_target = std::nullopt,
                                              .intra_cluster_rest_sec = 15,
                                          },
                                      },
                              },
                              core::PerformedSet{
                                  .id = "set-2",
                                  .performed_exercise_id = "pe-1",
                                  .set_index = 1,
                                  .set_kind = core::SetKind::kWorking,
                                  .rest_before_sec = std::nullopt,
                                  .set_duration_sec = std::nullopt,
                                  .avg_rep_time_sec = std::nullopt,
                                  .prescribed_target_snapshot = std::nullopt,
                                  .clusters =
                                      {
                                          core::SetClusterEntry{
                                              .cluster_index = 0,
                                              .cluster_type = core::SetClusterType::kPrimary,
                                              .weight_kg = 100.0,
                                              .weight_unit = core::WeightUnit::kKg,
                                              .reps_completed = 7,
                                              .rir = std::nullopt,
                                              .failure_rep_marker = std::nullopt,
                                              .predicted_failure_rep = std::nullopt,
                                              .followup_target = std::nullopt,
                                              .intra_cluster_rest_sec = std::nullopt,
                                          },
                                      },
                              },
                          },
                  },
              },
          .notes =
              {
                  core::SessionLogNote{
                      .id = "sn-1",
                      .user_id = "user_1",
                      .session_id = "sess-1",
                      .performed_exercise_id = "pe-1",
                      .content = "Bar speed felt snappy.",
                      .created_at_epoch_ms = 1700601000000LL,
                  },
              },
      };

  const auto appended_session =
      must_request<WorkoutSessionReply>(*bus, AppendWorkoutSessionRequest{.session = session});
  INFO(appended_session.error_message);
  REQUIRE(appended_session.ok);
  REQUIRE(appended_session.inserted);
  REQUIRE(appended_session.session == session);
  const auto repeated_session =
      must_request<WorkoutSessionReply>(*bus, AppendWorkoutSessionRequest{.session = session});
  REQUIRE(repeated_session.ok);
  REQUIRE_FALSE(repeated_session.inserted);

  const auto queried =
      must_request<QuerySessionsWindowReply>(*bus, QuerySessionsWindowRequest{
                                                       .user_id = "user_1",
                                                       .since_epoch_ms = 1700590000000LL,
                                                       .until_epoch_ms = 1700610000000LL,
                                                   });
  REQUIRE(queried.ok);
  REQUIRE(queried.sessions.size() == 1);
  REQUIRE(queried.sessions[0] == session);
  const auto& s0 = queried.sessions[0].exercises[0].sets[0];
  const auto& s1 = queried.sessions[0].exercises[0].sets[1];
  REQUIRE(s0.rest_before_sec == 0);
  REQUIRE(s0.avg_rep_time_sec == 3.0);
  REQUIRE(s0.clusters[0].rir == 0.0);
  REQUIRE_FALSE(s1.rest_before_sec.has_value());
  REQUIRE_FALSE(s1.set_duration_sec.has_value());
  REQUIRE_FALSE(s1.avg_rep_time_sec.has_value());
  REQUIRE_FALSE(s1.prescribed_target_snapshot.has_value());
  REQUIRE_FALSE(s1.clusters[0].rir.has_value());

  const core::ScheduleAdjustment skip{
      .id = "adj-1",
      .user_id = "user_1",
      .mesocycle_id = "meso-1",
      .planned_split_day_id = "day-1",
      .occurred_date = "2023-11-22",
      .kind = core::ScheduleAdjustmentKind::kSkippedDay,
      .resolution_mode = core::ScheduleResolutionMode::kShiftSchedule,
      .replaced_muscle_group_id = std::nullopt,
      .substitute_muscle_group_id = std::nullopt,
      .reason = "travel",
      .apply_to_future_proposal_flag = true,
      .created_at_epoch_ms = 1700610000000LL,
  };
  const auto appended_skip = must_request<ScheduleAdjustmentReply>(
      *bus, AppendScheduleAdjustmentRequest{.adjustment = skip});
  REQUIRE(appended_skip.ok);
  REQUIRE(appended_skip.inserted);

  const auto history = must_request<QueryExerciseHistoryReply>(
      *bus,
      QueryExerciseHistoryRequest{
          .user_id = "user_1", .exercises = {{.exercise_ref_id = "ex-bench-barbell", .limit = 6}}});
  REQUIRE(history.ok);
  REQUIRE(history.exercises.size() == 1);
  REQUIRE(history.exercises[0].entries.size() == 1);
  REQUIRE(history.exercises[0].entries[0].exercise == session.exercises[0]);
  REQUIRE(history.exercises[0].entries[0].notes == session.notes);

  const auto last_working = must_request<QueryLastWorkingSessionsReply>(
      *bus,
      QueryLastWorkingSessionsRequest{.user_id = "user_1", .as_of_epoch_ms = 1800000000000LL});
  REQUIRE(last_working.ok);
  REQUIRE(last_working.sessions == std::vector<core::WorkoutSession>{session});

  const auto latest = must_request<QueryLatestMesocycleRecordsReply>(
      *bus, QueryLatestMesocycleRecordsRequest{
                .user_id = "user_1", .mesocycle_id = "meso-1", .as_of_epoch_ms = 1800000000000LL});
  REQUIRE(latest.ok);
  REQUIRE(latest.session == session);
  REQUIRE(latest.skipped_day == skip);

  const auto exported =
      must_request<ExportUserDataReply>(*bus, ExportUserDataRequest{.user_id = "user_1"});
  REQUIRE(exported.ok);
  const auto exported_skip =
      nlohmann::json::parse(exported.json_payload).at("user_data").at("schedule_adjustments").at(0);
  REQUIRE(exported_skip.at("reason") == "travel");
  REQUIRE(exported_skip.at("kind") == 1);
  REQUIRE(exported_skip.at("replaced_muscle_group_id").is_null());

  REQUIRE(sys.stop().has_value());
}

TEST_CASE("PersistenceSystem enforces strict multi-user user_id tenant isolation",
          "[persistence][tenant]") {
  const TempDir dir;
  auto bus = std::make_shared<ws::Bus>();
  PersistenceSystem sys(bus, PersistenceOptions{
                                 .db_path = dir.path() / "tenant.db",
                                 .migrations_dir = resolve_migrations_dir(),
                             });
  REQUIRE(sys.start().has_value());

  REQUIRE(must_request<SeedMuscleGroupsReply>(
              *bus, SeedMuscleGroupsRequest{.muscle_groups = sample_muscle_groups()})
              .ok);
  REQUIRE(must_request<SeedMasterExercisesReply>(
              *bus, SeedMasterExercisesRequest{.exercises = {make_bench_exercise()}})
              .ok);

  REQUIRE(
      must_request<UserExerciseOverlayReply>(
          *bus,
          UpsertUserExerciseOverlayRequest{.overlay =
                                               core::UserExerciseOverlay{
                                                   .exercise_ref_id = "shared-ref",
                                                   .user_id = "user_a",
                                                   .master_exercise_id = "ex-bench-barbell",
                                                   .is_custom = false,
                                                   .custom_name = "User A Bench",
                                                   .custom_primary_muscle_id = std::nullopt,
                                                   .custom_secondary_muscles = {},
                                                   .is_benchmark_eligible_override = std::nullopt,
                                                   .is_archived = false,
                                                   .updated_at_epoch_ms = 100,
                                                   .version = 1,
                                               }})
          .ok);
  REQUIRE(
      must_request<UserExerciseOverlayReply>(
          *bus,
          UpsertUserExerciseOverlayRequest{.overlay =
                                               core::UserExerciseOverlay{
                                                   .exercise_ref_id = "shared-ref",
                                                   .user_id = "user_b",
                                                   .master_exercise_id = "ex-bench-barbell",
                                                   .is_custom = false,
                                                   .custom_name = "SECRET_USER_B_OVERLAY",
                                                   .custom_primary_muscle_id = std::nullopt,
                                                   .custom_secondary_muscles = {},
                                                   .is_benchmark_eligible_override = std::nullopt,
                                                   .is_archived = false,
                                                   .updated_at_epoch_ms = 200,
                                                   .version = 1,
                                               }})
          .ok);

  REQUIRE(must_request<EquipmentSetupProfileReply>(
              *bus, SaveEquipmentSetupProfileRequest{.profile =
                                                         core::EquipmentSetupProfile{
                                                             .id = "eq-a",
                                                             .user_id = "user_a",
                                                             .exercise_ref_id = "ex-bench-barbell",
                                                             .profile_name = "A Default",
                                                             .is_default = true,
                                                             .attributes =
                                                                 core::EquipmentSetupAttributes{},
                                                             .load_increment_kg = 2.5,
                                                             .updated_at_epoch_ms = 100,
                                                             .version = 1,
                                                         }})
              .ok);
  REQUIRE(
      must_request<EquipmentSetupProfileReply>(
          *bus,
          SaveEquipmentSetupProfileRequest{.profile =
                                               core::EquipmentSetupProfile{
                                                   .id = "eq-b",
                                                   .user_id = "user_b",
                                                   .exercise_ref_id = "ex-bench-barbell",
                                                   .profile_name = "SECRET_USER_B_PROFILE",
                                                   .is_default = true,
                                                   .attributes = core::EquipmentSetupAttributes{},
                                                   .load_increment_kg = 5.0,
                                                   .updated_at_epoch_ms = 200,
                                                   .version = 1,
                                               }})
          .ok);

  REQUIRE(must_request<PinnedNoteReply>(
              *bus, UpsertPinnedNoteRequest{.note =
                                                core::PinnedNote{
                                                    .id = "note-a",
                                                    .user_id = "user_a",
                                                    .exercise_ref_id = "ex-bench-barbell",
                                                    .program_id = std::nullopt,
                                                    .content = "User A note",
                                                    .status = core::PinnedNoteStatus::kActive,
                                                    .updated_at_epoch_ms = 100,
                                                    .version = 1,
                                                }})
              .ok);
  REQUIRE(must_request<PinnedNoteReply>(
              *bus, UpsertPinnedNoteRequest{.note =
                                                core::PinnedNote{
                                                    .id = "note-b-secret",
                                                    .user_id = "user_b",
                                                    .exercise_ref_id = "ex-bench-barbell",
                                                    .program_id = std::nullopt,
                                                    .content = "SECRET_USER_B_NOTE",
                                                    .status = core::PinnedNoteStatus::kActive,
                                                    .updated_at_epoch_ms = 200,
                                                    .version = 1,
                                                }})
              .ok);

  const core::Program prog_b{
      .id = "prog-b-secret",
      .user_id = "user_b",
      .name = "SECRET_USER_B_PROGRAM",
      .goal = "",
      .status = core::ProgramStatus::kActive,
      .history_window_x = 6,
      .created_at_epoch_ms = 100,
      .updated_at_epoch_ms = 100,
      .split_days = {},
      .active_mesocycle =
          core::Mesocycle{
              .id = "meso-b-secret",
              .program_id = "prog-b-secret",
              .user_id = "user_b",
              .cycle_number = 1,
              .current_phase = core::MesocyclePhase::kInitial,
              .phase_week_plan = core::PhaseWeekPlan{},
              .start_date_epoch_ms = 100,
              .end_date_epoch_ms = std::nullopt,
              .benchmark_discontinuous = false,
          },
  };
  REQUIRE(must_request<ProgramReply>(*bus, SaveProgramRequest{.program = prog_b}).ok);

  const core::PerformedSet set_b{
      .id = "set-b-secret",
      .performed_exercise_id = "",
      .set_index = 0,
      .set_kind = core::SetKind::kWorking,
      .rest_before_sec = std::nullopt,
      .set_duration_sec = std::nullopt,
      .avg_rep_time_sec = std::nullopt,
      .prescribed_target_snapshot = std::nullopt,
      .clusters = {core::SetClusterEntry{.cluster_index = 0,
                                         .cluster_type = core::SetClusterType::kPrimary,
                                         .weight_kg = 60.0,
                                         .weight_unit = core::WeightUnit::kKg,
                                         .reps_completed = 8,
                                         .rir = std::nullopt,
                                         .failure_rep_marker = std::nullopt,
                                         .predicted_failure_rep = std::nullopt,
                                         .followup_target = std::nullopt,
                                         .intra_cluster_rest_sec = std::nullopt}},
  };
  const core::PerformedExercise exercise_b{
      .id = "pe-b-secret",
      .session_id = "",
      .program_slot_id = std::nullopt,
      .planned_exercise_ref_id = "ex-bench-barbell",
      .actual_exercise_ref_id = "ex-bench-barbell",
      .swap_reason = std::nullopt,
      .superset_group_id = std::nullopt,
      .execution_order = 0,
      .structural_type = core::ExerciseStructuralType::kStandard,
      .equipment_profile_snapshot = std::nullopt,
      .rep_target_established = std::nullopt,
      .total_rep_pool_target = std::nullopt,
      .timer_enabled = false,
      .joint_flag = std::nullopt,
      .stimulus_rating = std::nullopt,
      .sets = {set_b},
  };
  const auto session_b = must_request<WorkoutSessionReply>(
      *bus, AppendWorkoutSessionRequest{.session = core::WorkoutSession{
                                            .id = "sess-b-secret",
                                            .user_id = "user_b",
                                            .mesocycle_id = "meso-b-secret",
                                            .split_day_id = "day-b",
                                            .phase_tag = core::MesocyclePhase::kInitial,
                                            .started_at_epoch_ms = 5000,
                                            .completed_at_epoch_ms = 6000,
                                            .device_id = "SECRET_USER_B_DEVICE",
                                            .sync_status = core::SessionSyncStatus::kSynced,
                                            .readiness_tag = std::nullopt,
                                            .context_tags = {},
                                            .exercises = {exercise_b},
                                            .notes = {},
                                        }});
  INFO(session_b.error_message);
  REQUIRE(session_b.ok);

  const auto a_overlays = must_request<ListUserExerciseOverlaysReply>(
      *bus, ListUserExerciseOverlaysRequest{.user_id = "user_a", .include_archived = true});
  REQUIRE(a_overlays.ok);
  REQUIRE(a_overlays.overlays.size() == 1);
  REQUIRE(a_overlays.overlays[0].user_id == "user_a");

  const auto a_profiles = must_request<ListEquipmentSetupProfilesReply>(
      *bus, ListEquipmentSetupProfilesRequest{.user_id = "user_a"});
  REQUIRE(a_profiles.ok);
  REQUIRE(a_profiles.profiles.size() == 1);
  REQUIRE(a_profiles.profiles[0].is_default == true);

  const auto a_notes = must_request<ListPinnedNotesReply>(
      *bus, ListPinnedNotesRequest{.user_id = "user_a", .include_dismissed = true});
  REQUIRE(a_notes.ok);
  REQUIRE(a_notes.notes.size() == 1);
  REQUIRE(a_notes.notes[0].id == "note-a");

  const auto a_get_b_prog = must_request<ProgramReply>(
      *bus, GetProgramRequest{.user_id = "user_a", .program_id = "prog-b-secret"});
  REQUIRE_FALSE(a_get_b_prog.ok);
  REQUIRE(a_get_b_prog.error_code == PersistenceErrorCode::kNotFound);

  const auto a_progs = must_request<ListProgramsReply>(
      *bus, ListProgramsRequest{.user_id = "user_a", .include_archived = true});
  REQUIRE(a_progs.ok);
  REQUIRE(a_progs.programs.empty());

  const auto a_sessions = must_request<QuerySessionsWindowReply>(
      *bus,
      QuerySessionsWindowRequest{.user_id = "user_a", .since_epoch_ms = 0, .until_epoch_ms = 9999});
  REQUIRE(a_sessions.ok);
  REQUIRE(a_sessions.sessions.empty());

  const auto cross_dismiss = must_request<PinnedNoteReply>(
      *bus, DismissPinnedNoteRequest{
                .user_id = "user_a", .note_id = "note-b-secret", .updated_at_epoch_ms = 999});
  REQUIRE_FALSE(cross_dismiss.ok);
  REQUIRE(cross_dismiss.error_code == PersistenceErrorCode::kNotFound);

  const auto cross_advance =
      must_request<MesocycleReply>(*bus, AdvanceMesocyclePhaseRequest{
                                             .user_id = "user_a",
                                             .program_id = "prog-b-secret",
                                             .mesocycle_id = "meso-b-secret",
                                             .next_phase = core::MesocyclePhase::kDeload,
                                             .updated_at_epoch_ms = 999,
                                         });
  REQUIRE_FALSE(cross_advance.ok);
  REQUIRE(cross_advance.error_code == PersistenceErrorCode::kNotFound);

  const auto b_notes = must_request<ListPinnedNotesReply>(
      *bus, ListPinnedNotesRequest{.user_id = "user_b", .include_dismissed = false});
  REQUIRE(b_notes.ok);
  REQUIRE(b_notes.notes.size() == 1);
  REQUIRE(b_notes.notes[0].status == core::PinnedNoteStatus::kActive);

  const auto b_prog = must_request<ProgramReply>(
      *bus, GetProgramRequest{.user_id = "user_b", .program_id = "prog-b-secret"});
  REQUIRE(b_prog.ok);
  const auto& b_prog_val = require_present(b_prog.program);
  REQUIRE(require_present(b_prog_val.active_mesocycle).current_phase ==
          core::MesocyclePhase::kInitial);

  const auto export_a =
      must_request<ExportUserDataReply>(*bus, ExportUserDataRequest{.user_id = "user_a"});
  REQUIRE(export_a.ok);
  REQUIRE(export_a.json_payload.find("SECRET_USER_B") == std::string::npos);
  REQUIRE(export_a.json_payload.find("user_b") == std::string::npos);
  const auto parsed = nlohmann::json::parse(export_a.json_payload);
  REQUIRE(parsed.at("user_id") == "user_a");
  REQUIRE(parsed.at("schema_version") == "0002_program_version");
  REQUIRE(parsed.at("global_catalog").at("master_exercises").size() == 1);
  REQUIRE(parsed.at("user_data").at("exercise_overlays").size() == 1);
  REQUIRE(parsed.at("user_data").at("programs").empty());
  REQUIRE(parsed.at("user_data").at("workout_sessions").empty());

  REQUIRE(sys.stop().has_value());
}

TEST_CASE("PersistenceSystem meets 1-year synthetic volume storage and analytics latency budgets",
          "[persistence][budget]") {
  const std::string failure = run_one_year_budget_scenario();
  INFO(failure);
  CHECK(failure.empty());
}

TEST_CASE("PersistenceSystem handles concurrent bus requests and WAL checkpoints safely",
          "[persistence][concurrency]") {
  const TempDir dir;
  auto bus = std::make_shared<ws::Bus>();
  PersistenceSystem sys(bus, PersistenceOptions{
                                 .db_path = dir.path() / "concurrent.db",
                                 .migrations_dir = resolve_migrations_dir(),
                             });
  REQUIRE(sys.start().has_value());

  REQUIRE(must_request<SeedMuscleGroupsReply>(
              *bus, SeedMuscleGroupsRequest{.muscle_groups = sample_muscle_groups()})
              .ok);
  REQUIRE(must_request<SeedMasterExercisesReply>(
              *bus, SeedMasterExercisesRequest{.exercises = {make_bench_exercise()}})
              .ok);

  constexpr int kThreads = 4;
  constexpr int kOpsPerThread = 12;
  std::atomic<int> failures{0};

  std::vector<std::thread> workers;
  workers.reserve(kThreads);
  for (int t = 0; t < kThreads; ++t) {
    workers.emplace_back(run_concurrent_worker, std::ref(*bus), t, kOpsPerThread,
                         std::ref(failures));
  }
  for (auto& worker : workers) {
    worker.join();
  }

  REQUIRE(failures.load() == 0);
  REQUIRE(sys.stop().has_value());
}

namespace {

[[nodiscard]] core::Program make_deletable_program(const std::string& user_id,
                                                   const std::string& program_id,
                                                   const std::string& meso_id) {
  return core::Program{
      .id = program_id,
      .user_id = user_id,
      .name = "Disposable",
      .goal = "Delete me",
      .status = core::ProgramStatus::kActive,
      .history_window_x = 6,
      .created_at_epoch_ms = 1700000000000LL,
      .updated_at_epoch_ms = 1700000000000LL,
      .split_days =
          {
              core::WorkoutSplitDay{
                  .id = program_id + "-day",
                  .program_id = program_id,
                  .day_index = 0,
                  .name = "Day A",
                  .target_muscle_group_ids = {"chest"},
                  .slots =
                      {
                          core::ProgramExerciseSlot{
                              .id = program_id + "-slot",
                              .split_day_id = program_id + "-day",
                              .order_index = 0,
                              .exercise_ref_id = "ex-bench-barbell",
                              .equipment_profile_id = std::nullopt,
                              .structural_type = core::ExerciseStructuralType::kStandard,
                              .superset_group_id = std::nullopt,
                              .is_benchmark = false,
                              .planned_warmups = {},
                              .target_sets = 3,
                              .target_rep_spec = core::TargetRepSpec::from_rep_range(6, 10),
                              .starting_weight_kg = std::nullopt,
                              .weight_unit = core::WeightUnit::kKg,
                              .default_intensifier = core::IntensifierType::kNone,
                              .program_comments = "",
                          },
                      },
              },
          },
      .active_mesocycle =
          core::Mesocycle{
              .id = meso_id,
              .program_id = program_id,
              .user_id = user_id,
              .cycle_number = 1,
              .current_phase = core::MesocyclePhase::kInitial,
              .phase_week_plan =
                  core::PhaseWeekPlan{
                      .initial_weeks = 1,
                      .intense_weeks = 4,
                      .deload_weeks = 1,
                      .benchmark_weeks = 1,
                  },
              .start_date_epoch_ms = 1700000000000LL,
              .end_date_epoch_ms = std::nullopt,
              .benchmark_discontinuous = true,
          },
  };
}

// Direct connection for rows and triggers the bus contracts cannot produce.
class RawDb {
 public:
  explicit RawDb(const std::filesystem::path& path) {
    REQUIRE(sqlite3_open_v2(path.c_str(), &db_, SQLITE_OPEN_READWRITE, nullptr) == SQLITE_OK);
    sqlite3_busy_timeout(db_, 5000);
  }
  ~RawDb() { sqlite3_close_v2(db_); }

  RawDb(const RawDb&) = delete;
  RawDb& operator=(const RawDb&) = delete;

  void exec(const std::string& sql) {
    INFO(sql);
    REQUIRE(sqlite3_exec(db_, sql.c_str(), nullptr, nullptr, nullptr) == SQLITE_OK);
  }

  [[nodiscard]] std::int64_t count(const std::string& table, const std::string& user_id) {
    const std::string sql = "SELECT COUNT(*) FROM " + table + " WHERE user_id = '" + user_id + "';";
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

[[nodiscard]] std::string session_insert(const std::string& user_id, const std::string& meso_id) {
  return "INSERT INTO workout_sessions(user_id, id, mesocycle_id, split_day_id, phase_tag,"
         " started_at_epoch_ms, sync_status) VALUES ('" +
         user_id + "', 'sess-" + meso_id + "', '" + meso_id + "', 'day', 1, 1, 1);";
}

[[nodiscard]] std::string adjustment_insert(const std::string& user_id,
                                            const std::string& meso_id) {
  return "INSERT INTO schedule_adjustments(user_id, id, mesocycle_id, planned_split_day_id,"
         " occurred_date, kind, resolution_mode, created_at_epoch_ms) VALUES ('" +
         user_id + "', 'adj-" + meso_id + "', '" + meso_id + "', 'day', '2026-01-01', 1, 1, 1);";
}

constexpr std::string_view kHasHistoryMessage =
    "This program has logged workouts, so it cannot be deleted. Archive it instead.";

struct DeleteFixture {
  TempDir dir;
  std::shared_ptr<ws::Bus> bus = std::make_shared<ws::Bus>();
  PersistenceSystem sys{bus, PersistenceOptions{
                                 .db_path = dir.path() / "delete.db",
                                 .migrations_dir = resolve_migrations_dir(),
                             }};

  DeleteFixture() { REQUIRE(sys.start().has_value()); }

  void save(const std::string& user_id, const std::string& program_id, const std::string& meso_id) {
    const auto saved = must_request<ProgramReply>(
        *bus, SaveProgramRequest{.program = make_deletable_program(user_id, program_id, meso_id)});
    INFO(saved.error_message);
    REQUIRE(saved.ok);
  }

  [[nodiscard]] DeleteProgramReply remove(const std::string& user_id, const std::string& program_id,
                                          std::int64_t version) {
    return must_request<DeleteProgramReply>(
        *bus,
        DeleteProgramRequest{.user_id = user_id, .program_id = program_id, .version = version});
  }

  [[nodiscard]] bool exists(const std::string& user_id, const std::string& program_id) {
    return must_request<ProgramReply>(
               *bus, GetProgramRequest{.user_id = user_id, .program_id = program_id})
        .ok;
  }
};

}  // namespace

// NOLINTNEXTLINE(readability-function-cognitive-complexity)
TEST_CASE("PersistenceSystem deletes a program with its children and nothing else",
          "[persistence][program][delete]") {
  DeleteFixture f;
  f.save("user_a", "prog-1", "meso-1");
  f.save("user_a", "prog-2", "meso-2");
  f.save("user_b", "prog-1", "meso-1");

  RawDb raw(f.dir.path() / "delete.db");
  raw.exec(
      "INSERT INTO recommendations(user_id, id, program_id, kind, status, title, rationale,"
      " created_at_epoch_ms) VALUES ('user_a', 'rec-1', 'prog-1', 1, 1, 't', 'r', 1);");
  // History of another user under the same mesocycle id does not block.
  raw.exec(session_insert("user_b", "meso-1"));

  const auto deleted = f.remove("user_a", "prog-1", 1);
  INFO(deleted.error_message);
  REQUIRE(deleted.ok);
  CHECK(deleted.program_id == "prog-1");

  CHECK_FALSE(f.exists("user_a", "prog-1"));
  CHECK(f.exists("user_a", "prog-2"));
  CHECK(f.exists("user_b", "prog-1"));
  for (const std::string table :
       {"programs", "mesocycles", "workout_split_days", "program_exercise_slots"}) {
    INFO(table);
    CHECK(raw.count(table, "user_a") == 1);
    CHECK(raw.count(table, "user_b") == 1);
  }
  CHECK(raw.count("recommendations", "user_a") == 0);

  const auto listed = must_request<ListProgramsReply>(
      *f.bus, ListProgramsRequest{.user_id = "user_a", .include_archived = true});
  REQUIRE(listed.programs.size() == 1);
  CHECK(listed.programs.front().id == "prog-2");

  CHECK(f.remove("user_a", "prog-1", 1).error_code == PersistenceErrorCode::kNotFound);
}

TEST_CASE("PersistenceSystem refuses to delete unknown, stale, or foreign programs",
          "[persistence][program][delete]") {
  DeleteFixture f;
  f.save("user_b", "prog-1", "meso-1");

  CHECK(f.remove("user_b", "prog-nope", 1).error_code == PersistenceErrorCode::kNotFound);
  CHECK(f.remove("user_a", "prog-1", 1).error_code == PersistenceErrorCode::kNotFound);
  CHECK(f.remove("user_b", "prog-1", 2).error_code == PersistenceErrorCode::kVersionConflict);
  CHECK(f.remove("", "prog-1", 1).error_code == PersistenceErrorCode::kInvalidArgument);
  CHECK(f.exists("user_b", "prog-1"));
}

// NOLINTNEXTLINE(readability-function-cognitive-complexity)
TEST_CASE("PersistenceSystem keeps a program that has logged history",
          "[persistence][program][delete]") {
  DeleteFixture f;
  f.save("user_a", "prog-sess", "meso-sess");
  f.save("user_a", "prog-adj", "meso-adj");
  f.save("user_a", "prog-old", "meso-old");

  std::int64_t old_version = 1;
  std::string active_id = "meso-old";
  for (const auto next : {core::MesocyclePhase::kIntense, core::MesocyclePhase::kDeload,
                          core::MesocyclePhase::kBenchmark, core::MesocyclePhase::kInitial}) {
    const auto advanced = must_request<MesocycleReply>(
        *f.bus, AdvanceMesocyclePhaseRequest{.user_id = "user_a",
                                             .program_id = "prog-old",
                                             .mesocycle_id = active_id,
                                             .next_phase = next,
                                             .updated_at_epoch_ms = 1700000000001LL});
    REQUIRE(advanced.ok);
    active_id = require_present(advanced.mesocycle).id;
    old_version = advanced.program_version;
  }
  REQUIRE(active_id != "meso-old");

  RawDb raw(f.dir.path() / "delete.db");
  raw.exec(session_insert("user_a", "meso-sess"));
  raw.exec(adjustment_insert("user_a", "meso-adj"));
  // Only the closed cycle has history.
  raw.exec(session_insert("user_a", "meso-old"));

  for (const auto& [program_id, version] :
       {std::pair<std::string, std::int64_t>{"prog-sess", 1},
        std::pair<std::string, std::int64_t>{"prog-adj", 1},
        std::pair<std::string, std::int64_t>{"prog-old", old_version}}) {
    INFO(program_id);
    const auto refused = f.remove("user_a", program_id, version);
    CHECK_FALSE(refused.ok);
    CHECK(refused.error_code == PersistenceErrorCode::kProgramHasHistory);
    CHECK(refused.error_message == kHasHistoryMessage);
    CHECK(f.exists("user_a", program_id));
  }
  CHECK(raw.count("mesocycles", "user_a") == 4);
}

TEST_CASE("PersistenceSystem rolls back a program delete that fails part way",
          "[persistence][program][delete]") {
  DeleteFixture f;
  f.save("user_a", "prog-1", "meso-1");
  RawDb raw(f.dir.path() / "delete.db");
  raw.exec(
      "CREATE TRIGGER trg_test_block BEFORE DELETE ON program_exercise_slots "
      "BEGIN SELECT RAISE(ABORT, 'blocked'); END;");

  CHECK_FALSE(f.remove("user_a", "prog-1", 1).ok);
  for (const std::string table :
       {"programs", "mesocycles", "workout_split_days", "program_exercise_slots"}) {
    INFO(table);
    CHECK(raw.count(table, "user_a") == 1);
  }

  raw.exec("DROP TRIGGER trg_test_block;");
  CHECK(f.remove("user_a", "prog-1", 1).ok);
  CHECK(raw.count("program_exercise_slots", "user_a") == 0);
}
