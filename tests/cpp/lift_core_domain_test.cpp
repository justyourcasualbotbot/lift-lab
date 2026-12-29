#include <bit>
#include <catch2/catch_approx.hpp>
#include <catch2/catch_test_macros.hpp>
#include <cstdint>
#include <functional>
#include <limits>
#include <map>
#include <optional>
#include <stdexcept>
#include <string>
#include <vector>

#include "lift_core/balance.hpp"
#include "lift_core/core_types.hpp"
#include "lift_core/metrics.hpp"
#include "lift_core/validators.hpp"

namespace {

using namespace lift_lab::core;

MasterExercise make_valid_bench_press() {
  return MasterExercise{
      .id = "ex_bench_press",
      .canonical_name = "Barbell Flat Bench Press",
      .movement_pattern = MovementPattern::kHorizontalPush,
      .equipment_category = EquipmentCategory::kBarbell,
      .primary_muscle_group_id = "mg_chest",
      .secondary_muscles =
          {
              SecondaryMuscleWeight{.muscle_group_id = "mg_triceps", .volume_weight = 0.5},
              SecondaryMuscleWeight{.muscle_group_id = "mg_front_delts", .volume_weight = 0.5},
          },
      .is_benchmark_eligible = true,
      .biomechanical_profile = "Mid-range horizontal adduction",
      .created_at_epoch_ms = 1'700'000'000'000LL,
  };
}

ProgramExerciseSlot make_valid_slot() {
  return ProgramExerciseSlot{
      .id = "slot_1",
      .split_day_id = "day_1",
      .order_index = 0,
      .exercise_ref_id = "ex_bench_press",
      .equipment_profile_id = std::nullopt,
      .structural_type = ExerciseStructuralType::kStandard,
      .superset_group_id = std::nullopt,
      .is_benchmark = false,
      .planned_warmups =
          {
              PlannedWarmupSet{
                  .sets = 2,
                  .reps = 8,
                  .weight_kg = 60.0,
                  .weight_unit = WeightUnit::kKg,
              },
          },
      .target_sets = 3,
      .target_rep_spec = TargetRepSpec::from_rep_range(6, 10),
      .starting_weight_kg = 100.0,
      .weight_unit = WeightUnit::kKg,
      .default_intensifier = IntensifierType::kNone,
      .program_comments = "Paused on chest",
  };
}

SetClusterEntry make_cluster(std::int32_t index, SetClusterType type, double weight_kg,
                             std::int32_t reps, std::optional<double> rir = 1.0) {
  return SetClusterEntry{
      .cluster_index = index,
      .cluster_type = type,
      .weight_kg = weight_kg,
      .weight_unit = WeightUnit::kKg,
      .reps_completed = reps,
      .rir = rir,
      .failure_rep_marker = std::nullopt,
      .predicted_failure_rep = std::nullopt,
      .followup_target = std::nullopt,
      .intra_cluster_rest_sec = std::nullopt,
  };
}

PerformedSet make_valid_working_set() {
  return PerformedSet{
      .id = "set_1",
      .performed_exercise_id = "pex_1",
      .set_index = 0,
      .set_kind = SetKind::kWorking,
      .rest_before_sec = 120,
      .set_duration_sec = 32,
      .avg_rep_time_sec = 4.0,
      .prescribed_target_snapshot = std::nullopt,
      .clusters = {make_cluster(0, SetClusterType::kPrimary, 100.0, 8, 1.0)},
  };
}

ScheduleAdjustment make_valid_skipped_day_adjustment() {
  return ScheduleAdjustment{
      .id = "adj_1",
      .user_id = "user_1",
      .mesocycle_id = "meso_1",
      .planned_split_day_id = "day_1",
      .occurred_date = "2026-05-14",
      .kind = ScheduleAdjustmentKind::kSkippedDay,
      .resolution_mode = ScheduleResolutionMode::kShiftSchedule,
      .replaced_muscle_group_id = std::nullopt,
      .substitute_muscle_group_id = std::nullopt,
      .reason = "Travel",
      .apply_to_future_proposal_flag = false,
      .created_at_epoch_ms = 1'700'000'000'000LL,
  };
}

MuscleGroupBalanceInput make_balance_input(TimestampMs now_ms) {
  return MuscleGroupBalanceInput{
      .user_id = "user_1",
      .as_of_epoch_ms = now_ms,
      .muscle_groups =
          {
              MuscleGroup{
                  .id = "mg_chest",
                  .name = "Chest",
                  .region = MuscleRegion::kUpperPush,
                  .default_recovery_hours = 48,
                  .default_min_freq_per_week = 2,
                  .default_max_freq_per_week = 4,
              },
              MuscleGroup{
                  .id = "mg_triceps",
                  .name = "Triceps",
                  .region = MuscleRegion::kArms,
                  .default_recovery_hours = 36,
                  .default_min_freq_per_week = 2,
                  .default_max_freq_per_week = 4,
              },
              MuscleGroup{
                  .id = "mg_quads",
                  .name = "Quads",
                  .region = MuscleRegion::kLowerQuad,
                  .default_recovery_hours = 72,
                  .default_min_freq_per_week = 2,
                  .default_max_freq_per_week = 3,
              },
              MuscleGroup{
                  .id = "mg_back",
                  .name = "Back",
                  .region = MuscleRegion::kUpperPull,
                  .default_recovery_hours = 48,
                  .default_min_freq_per_week = 2,
                  .default_max_freq_per_week = 4,
              },
              MuscleGroup{
                  .id = "mg_calves",
                  .name = "Calves",
                  .region = MuscleRegion::kCalvesForearms,
                  .default_recovery_hours = 24,
                  .default_min_freq_per_week = 2,
                  .default_max_freq_per_week = 5,
              },
          },
      .exercise_attributions =
          {
              {"ex_bench", make_exercise_attribution(make_valid_bench_press())},
              {"ex_squat",
               ExerciseMuscleAttribution{
                   .primary_muscle_group_id = "mg_quads",
                   .secondary_muscles = {},
               }},
              {"ex_row",
               ExerciseMuscleAttribution{
                   .primary_muscle_group_id = "mg_back",
                   .secondary_muscles = {},
               }},
          },
      .default_thresholds =
          BalanceGuardrailThresholds{
              .min_freq_per_week = 2,
              .max_freq_per_week = 4,
              .recovery_hours = 48,
              .min_effective_sets_per_week = 6.0,
              .max_effective_sets_per_week = 20.0,
              .approaching_limit_ratio = 0.85,
          },
      .thresholds_by_muscle_group = {},
  };
}

WorkoutSession make_session_for_balance(TimestampMs now_ms, const std::string& id,
                                        std::int32_t days_ago, const std::string& ex_ref,
                                        std::int32_t working_sets, std::int32_t warmup_sets) {
  PerformedExercise pex{
      .id = "pex_" + id,
      .session_id = id,
      .program_slot_id = std::nullopt,
      .planned_exercise_ref_id = ex_ref,
      .actual_exercise_ref_id = ex_ref,
      .swap_reason = std::nullopt,
      .superset_group_id = std::nullopt,
      .execution_order = 0,
      .structural_type = ExerciseStructuralType::kStandard,
      .equipment_profile_snapshot = std::nullopt,
      .rep_target_established = std::nullopt,
      .total_rep_pool_target = std::nullopt,
      .timer_enabled = false,
      .joint_flag = std::nullopt,
      .stimulus_rating = std::nullopt,
      .sets = {},
  };
  std::int32_t idx = 0;
  for (std::int32_t w = 0; w < warmup_sets; ++w) {
    auto set = make_valid_working_set();
    set.set_index = idx++;
    set.set_kind = SetKind::kWarmup;
    pex.sets.push_back(set);
  }
  for (std::int32_t k = 0; k < working_sets; ++k) {
    auto set = make_valid_working_set();
    set.set_index = idx++;
    set.set_kind = SetKind::kWorking;
    pex.sets.push_back(set);
  }
  const TimestampMs ts = now_ms - (static_cast<TimestampMs>(days_ago) * kMsPerDay);
  return WorkoutSession{
      .id = id,
      .user_id = "user_1",
      .mesocycle_id = "meso_1",
      .split_day_id = "day_1",
      .phase_tag = MesocyclePhase::kIntense,
      .started_at_epoch_ms = ts,
      .completed_at_epoch_ms = ts,
      .device_id = "dev_1",
      .sync_status = SessionSyncStatus::kSynced,
      .readiness_tag = std::nullopt,
      .context_tags = {},
      .exercises = {pex},
      .notes = {},
  };
}

}  // namespace

TEST_CASE("MasterExercise rejects invalid fields and secondary weights",
          "[lift_core][master_exercise]") {
  const auto valid = make_valid_bench_press();
  CHECK(validate_master_exercise(valid).has_value());

  auto blank_id = valid;
  blank_id.id = "   ";
  auto res = validate_master_exercise(blank_id);
  CHECK_FALSE(res.has_value());
  CHECK(res.error().code == CoreErrorCode::kInvalidField);

  auto dup_primary = valid;
  dup_primary.secondary_muscles.push_back(
      SecondaryMuscleWeight{.muscle_group_id = "mg_chest", .volume_weight = 0.5});
  auto dup_res = validate_master_exercise(dup_primary);
  CHECK_FALSE(dup_res.has_value());
  CHECK(dup_res.error().code == CoreErrorCode::kInvalidDomainInvariant);

  auto dup_secondary = valid;
  dup_secondary.secondary_muscles.push_back(
      SecondaryMuscleWeight{.muscle_group_id = "mg_triceps", .volume_weight = 0.25});
  CHECK_FALSE(validate_master_exercise(dup_secondary).has_value());

  auto zero_weight = valid;
  zero_weight.secondary_muscles[0].volume_weight = 0.0;
  CHECK_FALSE(validate_master_exercise(zero_weight).has_value());

  auto over_weight = valid;
  over_weight.secondary_muscles[0].volume_weight = 1.01;
  CHECK_FALSE(validate_master_exercise(over_weight).has_value());

  auto nan_weight = valid;
  nan_weight.secondary_muscles[0].volume_weight = std::numeric_limits<double>::quiet_NaN();
  CHECK_FALSE(validate_master_exercise(nan_weight).has_value());
}

TEST_CASE("MasterExercise enforces append-only immutability", "[lift_core][master_exercise]") {
  const auto valid = make_valid_bench_press();
  CHECK(validate_master_exercise_append_only(valid, valid).has_value());

  auto mutated = valid;
  mutated.canonical_name = "Renamed Bench";
  auto res = validate_master_exercise_append_only(valid, mutated);
  CHECK_FALSE(res.has_value());
  CHECK(res.error().code == CoreErrorCode::kImmutableEntityViolation);
}

TEST_CASE("ProgramExerciseSlot validates all structural types and optional starting weight",
          "[lift_core][slot]") {
  auto standard = make_valid_slot();
  standard.starting_weight_kg = std::nullopt;
  CHECK(validate_program_exercise_slot(standard, true).has_value());

  standard.starting_weight_kg = 0.0;
  CHECK(validate_program_exercise_slot(standard, true).has_value());

  standard.starting_weight_kg = -2.5;
  CHECK_FALSE(validate_program_exercise_slot(standard, true).has_value());

  standard.starting_weight_kg = std::numeric_limits<double>::infinity();
  CHECK_FALSE(validate_program_exercise_slot(standard, true).has_value());

  auto giant = make_valid_slot();
  giant.structural_type = ExerciseStructuralType::kGiantSet;
  giant.target_rep_spec = TargetRepSpec::from_total_rep_pool(40);
  CHECK(validate_program_exercise_slot(giant, false).has_value());

  auto myo_match = make_valid_slot();
  myo_match.structural_type = ExerciseStructuralType::kMyorepMatch;
  CHECK(validate_program_exercise_slot(myo_match, false).has_value());

  auto superset = make_valid_slot();
  superset.structural_type = ExerciseStructuralType::kSuperset;
  CHECK_FALSE(validate_program_exercise_slot(superset, false).has_value());
  superset.superset_group_id = "ss_group_a";
  CHECK(validate_program_exercise_slot(superset, false).has_value());
}

namespace {

void check_benchmark_rejected_for_structural_type(const ProgramExerciseSlot& base_slot,
                                                  ExerciseStructuralType bad_type) {
  auto bad_slot = base_slot;
  bad_slot.structural_type = bad_type;
  if (bad_type == ExerciseStructuralType::kSuperset) {
    bad_slot.superset_group_id = "ss_1";
  }
  auto res = validate_program_exercise_slot(bad_slot, true);
  CHECK_FALSE(res.has_value());
  CHECK(res.error().code == CoreErrorCode::kBenchmarkEligibilityViolation);
  const std::string msg = res.error().message.value_or("");
  CHECK(msg.find("is_benchmark") != std::string::npos);
  CHECK(msg.find("structural_type") != std::string::npos);
}

void check_benchmark_rejected_for_intensifier(const ProgramExerciseSlot& base_slot,
                                              IntensifierType bad_intensifier) {
  auto bad_slot = base_slot;
  bad_slot.default_intensifier = bad_intensifier;
  auto res = validate_program_exercise_slot(bad_slot, true);
  CHECK_FALSE(res.has_value());
  CHECK(res.error().code == CoreErrorCode::kBenchmarkEligibilityViolation);
  CHECK(res.error().source.value_or("").find("is_benchmark") != std::string::npos);
  const std::string msg = res.error().message.value_or("");
  CHECK(msg.find("is_benchmark") != std::string::npos);
  CHECK(msg.find("default_intensifier") != std::string::npos);
}

}  // namespace

TEST_CASE("ProgramExerciseSlot enforces benchmark eligibility rules loudly", "[lift_core][slot]") {
  auto bench_ok = make_valid_slot();
  bench_ok.is_benchmark = true;
  bench_ok.structural_type = ExerciseStructuralType::kStandard;
  bench_ok.default_intensifier = IntensifierType::kNone;
  CHECK(validate_program_exercise_slot(bench_ok, true).has_value());

  auto res_inelig = validate_program_exercise_slot(bench_ok, false);
  CHECK_FALSE(res_inelig.has_value());
  CHECK(res_inelig.error().code == CoreErrorCode::kBenchmarkEligibilityViolation);
  CHECK(res_inelig.error().source.value_or("").find("is_benchmark") != std::string::npos);

  check_benchmark_rejected_for_structural_type(bench_ok, ExerciseStructuralType::kGiantSet);
  check_benchmark_rejected_for_structural_type(bench_ok, ExerciseStructuralType::kMyorepMatch);
  check_benchmark_rejected_for_structural_type(bench_ok, ExerciseStructuralType::kSuperset);

  check_benchmark_rejected_for_intensifier(bench_ok, IntensifierType::kDropset);
  check_benchmark_rejected_for_intensifier(bench_ok, IntensifierType::kMyorep);
  check_benchmark_rejected_for_intensifier(bench_ok, IntensifierType::kLongLengthPartials);

  auto non_bench_dropset = make_valid_slot();
  non_bench_dropset.is_benchmark = false;
  non_bench_dropset.default_intensifier = IntensifierType::kDropset;
  CHECK(validate_program_exercise_slot(non_bench_dropset, true).has_value());
}

TEST_CASE("PerformedSet validates standard, warmup, and dropset clusters",
          "[lift_core][performed_set]") {
  const auto standard = make_valid_working_set();
  CHECK(validate_performed_set(standard, ExerciseStructuralType::kStandard).has_value());

  auto warmup = standard;
  warmup.set_kind = SetKind::kWarmup;
  warmup.set_duration_sec = std::nullopt;
  warmup.avg_rep_time_sec = std::nullopt;
  CHECK(validate_performed_set(warmup, ExerciseStructuralType::kStandard).has_value());

  warmup.clusters.push_back(make_cluster(1, SetClusterType::kDropset, 60.0, 6, 2.0));
  auto warmup_err = validate_performed_set(warmup, ExerciseStructuralType::kStandard);
  CHECK_FALSE(warmup_err.has_value());
  CHECK(warmup_err.error().code == CoreErrorCode::kInvalidSetCluster);

  auto dropset = make_valid_working_set();
  dropset.set_duration_sec = std::nullopt;
  dropset.avg_rep_time_sec = std::nullopt;
  dropset.clusters = {
      make_cluster(0, SetClusterType::kPrimary, 100.0, 8, 0.0),
      make_cluster(1, SetClusterType::kDropset, 80.0, 6, 0.0),
      make_cluster(2, SetClusterType::kDropset, 60.0, 6, 0.0),
  };
  CHECK(validate_performed_set(dropset).has_value());

  dropset.clusters[2].weight_kg = 85.0;
  CHECK_FALSE(validate_performed_set(dropset).has_value());
}

TEST_CASE("PerformedSet validates myorep, myorep match, partials, and error cases",
          "[lift_core][performed_set]") {
  auto myorep = make_valid_working_set();
  myorep.set_duration_sec = std::nullopt;
  myorep.avg_rep_time_sec = std::nullopt;
  myorep.clusters = {
      make_cluster(0, SetClusterType::kPrimary, 50.0, 14, 0.0),
      make_cluster(1, SetClusterType::kMyorepMini, 50.0, 4, 0.0),
      make_cluster(2, SetClusterType::kMyorepMini, 50.0, 3, 0.0),
  };
  myorep.clusters[1].intra_cluster_rest_sec = 15;
  CHECK(validate_performed_set(myorep, ExerciseStructuralType::kStandard).has_value());

  auto myo_match = myorep;
  myo_match.clusters[1].cluster_type = SetClusterType::kMyorepMatchMini;
  myo_match.clusters[2].cluster_type = SetClusterType::kMyorepMatchMini;
  CHECK(validate_performed_set(myo_match, ExerciseStructuralType::kMyorepMatch).has_value());
  CHECK_FALSE(validate_performed_set(myo_match, ExerciseStructuralType::kStandard).has_value());

  auto partials = make_valid_working_set();
  partials.set_duration_sec = std::nullopt;
  partials.avg_rep_time_sec = std::nullopt;
  partials.clusters = {
      make_cluster(0, SetClusterType::kPrimary, 40.0, 10, 0.0),
      make_cluster(1, SetClusterType::kLongLengthPartial, 40.0, 5, 0.0),
  };
  CHECK(validate_performed_set(partials).has_value());
  partials.clusters.push_back(make_cluster(2, SetClusterType::kLongLengthPartial, 40.0, 3, 0.0));
  CHECK_FALSE(validate_performed_set(partials).has_value());

  auto neg_rir = make_valid_working_set();
  neg_rir.clusters[0].rir = -0.5;
  CHECK_FALSE(validate_performed_set(neg_rir).has_value());

  auto untimed_avg = make_valid_working_set();
  untimed_avg.set_duration_sec = std::nullopt;
  untimed_avg.avg_rep_time_sec = 3.0;
  CHECK_FALSE(validate_performed_set(untimed_avg).has_value());
}

TEST_CASE("ScheduleAdjustment validates skipped days, overrides, and calendar dates",
          "[lift_core][schedule_adjustment]") {
  const auto skipped = make_valid_skipped_day_adjustment();
  CHECK(validate_schedule_adjustment(skipped).has_value());

  auto skip_cont = skipped;
  skip_cont.resolution_mode = ScheduleResolutionMode::kSkipAndContinue;
  CHECK(validate_schedule_adjustment(skip_cont).has_value());

  auto redist = skipped;
  redist.resolution_mode = ScheduleResolutionMode::kRedistributeUndertrained;
  CHECK(validate_schedule_adjustment(redist).has_value());

  auto bad_skip = skipped;
  bad_skip.resolution_mode = ScheduleResolutionMode::kReplaceMuscleGroup;
  CHECK_FALSE(validate_schedule_adjustment(bad_skip).has_value());

  auto override_adj = skipped;
  override_adj.kind = ScheduleAdjustmentKind::kMuscleGroupOverride;
  override_adj.resolution_mode = ScheduleResolutionMode::kReplaceMuscleGroup;
  override_adj.replaced_muscle_group_id = "mg_quads";
  override_adj.substitute_muscle_group_id = "mg_chest";
  CHECK(validate_schedule_adjustment(override_adj).has_value());

  auto same_ids = override_adj;
  same_ids.substitute_muscle_group_id = "mg_quads";
  CHECK_FALSE(validate_schedule_adjustment(same_ids).has_value());

  auto leap_ok = skipped;
  leap_ok.occurred_date = "2024-02-29";
  CHECK(validate_schedule_adjustment(leap_ok).has_value());

  auto non_leap_bad = skipped;
  non_leap_bad.occurred_date = "2025-02-29";
  CHECK_FALSE(validate_schedule_adjustment(non_leap_bad).has_value());
}

TEST_CASE("Full Program validation checks split days, slots, and active mesocycle",
          "[lift_core][program]") {
  auto slot = make_valid_slot();
  slot.is_benchmark = true;

  Program prog{
      .id = "prog_1",
      .user_id = "user_1",
      .name = "Upper/Lower Hypertrophy",
      .goal = "Hypertrophy",
      .status = ProgramStatus::kActive,
      .history_window_x = 4,
      .created_at_epoch_ms = 1'700'000'000'000LL,
      .updated_at_epoch_ms = 1'700'000'000'000LL,
      .split_days =
          {
              WorkoutSplitDay{
                  .id = "day_1",
                  .program_id = "prog_1",
                  .day_index = 0,
                  .name = "Upper A",
                  .target_muscle_group_ids = {"mg_chest", "mg_triceps"},
                  .slots = {slot},
              },
          },
      .active_mesocycle =
          Mesocycle{
              .id = "meso_1",
              .program_id = "prog_1",
              .user_id = "user_1",
              .cycle_number = 1,
              .current_phase = MesocyclePhase::kInitial,
              .phase_week_plan =
                  PhaseWeekPlan{
                      .initial_weeks = 1,
                      .intense_weeks = 4,
                      .deload_weeks = 1,
                      .benchmark_weeks = 0,
                  },
              .start_date_epoch_ms = 1'700'000'000'000LL,
              .end_date_epoch_ms = std::nullopt,
              .benchmark_discontinuous = false,
          },
  };

  const std::map<std::string, bool> eligible_map = {{"ex_bench_press", true}};
  CHECK(validate_program(prog, eligible_map).has_value());

  auto ineligible_res = validate_program(prog, {});
  CHECK_FALSE(ineligible_res.has_value());
  CHECK(ineligible_res.error().code == CoreErrorCode::kBenchmarkEligibilityViolation);
}

TEST_CASE("Metrics: e1RM estimation and untimed vs timed avg_rep_time_sec",
          "[lift_core][metrics]") {
  CHECK(estimate_e1rm_kg(140.0, 1).value_or(-1.0) == Catch::Approx(140.0));
  CHECK(estimate_e1rm_kg(140.0, 1, 0.0).value_or(-1.0) == Catch::Approx(140.0));
  const double expected_10rm = 100.0 * (1.0 + (10.0 / 30.0));
  CHECK(estimate_e1rm_kg(100.0, 10).value_or(-1.0) == Catch::Approx(expected_10rm));
  CHECK(estimate_e1rm_kg(100.0, 8, 2.0).value_or(-1.0) == Catch::Approx(expected_10rm));
  CHECK_FALSE(estimate_e1rm_kg(-10.0, 5).has_value());
  CHECK_FALSE(estimate_e1rm_kg(100.0, 0).has_value());
  CHECK_FALSE(estimate_e1rm_kg(100.0, 31).has_value());
  CHECK_FALSE(estimate_e1rm_kg(100.0, 5, -1.0).has_value());

  CHECK_FALSE(compute_avg_rep_time_sec(std::nullopt, 10).has_value());
  CHECK_FALSE(compute_avg_rep_time_sec(0, 10).has_value());
  CHECK_FALSE(compute_avg_rep_time_sec(30, 0).has_value());
  CHECK(compute_avg_rep_time_sec(36, 12).value_or(-1.0) == Catch::Approx(3.0));

  auto dropset = make_valid_working_set();
  dropset.set_duration_sec = 48;
  dropset.clusters = {
      make_cluster(0, SetClusterType::kPrimary, 100.0, 10, 0.0),
      make_cluster(1, SetClusterType::kDropset, 80.0, 6, 0.0),
  };
  CHECK(compute_avg_rep_time_sec(dropset).value_or(-1.0) == Catch::Approx(3.0));

  dropset.set_kind = SetKind::kWarmup;
  CHECK_FALSE(compute_avg_rep_time_sec(dropset).has_value());
}

TEST_CASE("Metrics: equipment increment quantization in kg and lb", "[lift_core][metrics]") {
  CHECK(lb_to_kg(1.0) == Catch::Approx(kKgPerLb));
  CHECK(kg_to_lb(lb_to_kg(135.0)) == Catch::Approx(135.0));

  auto bb_down = quantize_load_kg(101.0, 2.5, WeightUnit::kKg);
  CHECK(bb_down.has_value());
  CHECK(bb_down->canonical_kg == Catch::Approx(100.0));

  auto micro = quantize_load_kg(100.7, 1.25, WeightUnit::kKg);
  CHECK(micro.has_value());
  CHECK(micro->display_value == Catch::Approx(101.25));

  auto db_lb = quantize_load_kg(lb_to_kg(48.0), 5.0, WeightUnit::kLb);
  CHECK(db_lb.has_value());
  CHECK(db_lb->display_value == Catch::Approx(50.0));
  CHECK(db_lb->canonical_kg == Catch::Approx(lb_to_kg(50.0)));
  CHECK(db_lb->display_unit == WeightUnit::kLb);

  CHECK_FALSE(quantize_load_kg(-5.0, 2.5, WeightUnit::kKg).has_value());
  CHECK_FALSE(quantize_load_kg(100.0, 0.0, WeightUnit::kKg).has_value());
  CHECK_FALSE(quantize_load_kg(100.0, 2.5, WeightUnit::kUnspecified).has_value());
}

TEST_CASE("Rolling 7-day muscle-group balance guardrails and recency", "[lift_core][balance]") {
  const TimestampMs now_ms = 1'700'864'000'000LL;
  const auto input = make_balance_input(now_ms);
  const std::vector<WorkoutSession> sessions = {
      make_session_for_balance(now_ms, "s_old_bench", 10, "ex_bench", 5, 2),
      make_session_for_balance(now_ms, "s_chest_1", 5, "ex_bench", 6, 3),
      make_session_for_balance(now_ms, "s_chest_2", 2, "ex_bench", 6, 2),
      make_session_for_balance(now_ms, "s_quad_1", 6, "ex_squat", 6, 2),
      make_session_for_balance(now_ms, "s_quad_2", 4, "ex_squat", 6, 2),
      make_session_for_balance(now_ms, "s_quad_3", 1, "ex_squat", 6, 2),
      make_session_for_balance(now_ms, "s_back_1", 5, "ex_row", 8, 1),
      make_session_for_balance(now_ms, "s_back_2", 3, "ex_row", 8, 1),
      make_session_for_balance(now_ms, "s_back_3", 1, "ex_row", 8, 1),
  };

  auto res = compute_rolling_7d_balance(input, sessions);
  REQUIRE(res.has_value());
  REQUIRE(res->size() == 5);

  CHECK((*res)[0].rolling_7d_sessions == 2);
  CHECK((*res)[0].days_since_last_hit == 2);
  CHECK((*res)[0].rolling_7d_effective_sets == Catch::Approx(12.0));
  CHECK_FALSE((*res)[0].rolling_7d_effective_load.has_value());
  CHECK((*res)[0].guardrail_status == MuscleGuardrailStatus::kOptimal);

  CHECK((*res)[1].rolling_7d_effective_sets == Catch::Approx(6.0));
  CHECK((*res)[1].guardrail_status == MuscleGuardrailStatus::kOptimal);

  CHECK((*res)[2].rolling_7d_effective_sets == Catch::Approx(18.0));
  CHECK((*res)[2].guardrail_status == MuscleGuardrailStatus::kApproachingLimit);

  CHECK((*res)[3].rolling_7d_effective_sets == Catch::Approx(24.0));
  CHECK((*res)[3].guardrail_status == MuscleGuardrailStatus::kOverTrained);

  CHECK((*res)[4].days_since_last_hit == kNeverHitDays);
  CHECK((*res)[4].guardrail_status == MuscleGuardrailStatus::kUnderTrained);
}

TEST_CASE("A missed lift is a valid set but no working set", "[lift_core][performed_set]") {
  auto missed = make_valid_working_set();
  missed.clusters[0].reps_completed = 0;
  missed.avg_rep_time_sec = std::nullopt;
  CHECK(validate_performed_set(missed, ExerciseStructuralType::kStandard).has_value());
  CHECK_FALSE(counts_as_working_set(missed));
  CHECK_FALSE(compute_avg_rep_time_sec(missed).has_value());

  // Missed at the top weight, then reps with less: a set was trained.
  auto dropped = missed;
  dropped.clusters.push_back(make_cluster(1, SetClusterType::kDropset, 60.0, 6));
  CHECK(validate_performed_set(dropped, ExerciseStructuralType::kStandard).has_value());
  CHECK(counts_as_working_set(dropped));

  auto warmup = make_valid_working_set();
  warmup.set_kind = SetKind::kWarmup;
  CHECK_FALSE(counts_as_working_set(warmup));
}

TEST_CASE("Missed lifts add nothing to the rolling 7-day balance", "[lift_core][balance]") {
  const TimestampMs now_ms = 1'700'864'000'000LL;
  const auto input = make_balance_input(now_ms);
  std::vector<WorkoutSession> sessions = {
      make_session_for_balance(now_ms, "s_reps", 5, "ex_bench", 3, 0),
      make_session_for_balance(now_ms, "s_missed", 1, "ex_bench", 2, 0),
  };
  for (auto& set : sessions[1].exercises[0].sets) {
    set.clusters[0].reps_completed = 0;
  }
  const auto res = compute_rolling_7d_balance(input, sessions);
  REQUIRE(res.has_value());
  CHECK((*res)[0].rolling_7d_effective_sets == Catch::Approx(3.0));
  CHECK((*res)[0].rolling_7d_sessions == 1);
  CHECK((*res)[0].days_since_last_hit == 5);
}

TEST_CASE("Planned program balance preview and invalid balance input rejection",
          "[lift_core][balance]") {
  const TimestampMs now_ms = 1'700'864'000'000LL;
  const auto input = make_balance_input(now_ms);

  auto bench_slot = make_valid_slot();
  bench_slot.exercise_ref_id = "ex_bench";
  bench_slot.target_sets = 5;

  auto squat_slot = make_valid_slot();
  squat_slot.id = "slot_squat";
  squat_slot.exercise_ref_id = "ex_squat";
  squat_slot.target_sets = 11;

  Program prog{
      .id = "prog_preview",
      .user_id = "user_1",
      .name = "Preview Split",
      .goal = "Hypertrophy",
      .status = ProgramStatus::kDraft,
      .history_window_x = 3,
      .created_at_epoch_ms = now_ms,
      .updated_at_epoch_ms = now_ms,
      .split_days =
          {
              WorkoutSplitDay{
                  .id = "day_1",
                  .program_id = "prog_preview",
                  .day_index = 0,
                  .name = "Day 1",
                  .target_muscle_group_ids = {},
                  .slots = {bench_slot, squat_slot},
              },
              WorkoutSplitDay{
                  .id = "day_2",
                  .program_id = "prog_preview",
                  .day_index = 1,
                  .name = "Day 2",
                  .target_muscle_group_ids = {},
                  .slots = {bench_slot, squat_slot},
              },
          },
      .active_mesocycle = std::nullopt,
  };

  auto res = compute_planned_program_balance(input, prog);
  REQUIRE(res.has_value());
  CHECK((*res)[0].rolling_7d_effective_sets == Catch::Approx(10.0));
  CHECK((*res)[0].guardrail_status == MuscleGuardrailStatus::kOptimal);
  CHECK((*res)[1].rolling_7d_effective_sets == Catch::Approx(5.0));
  CHECK((*res)[1].guardrail_status == MuscleGuardrailStatus::kUnderTrained);
  CHECK((*res)[2].rolling_7d_effective_sets == Catch::Approx(22.0));
  CHECK((*res)[2].guardrail_status == MuscleGuardrailStatus::kOverTrained);

  auto bad_session = make_session_for_balance(now_ms, "s_unknown", 1, "ex_does_not_exist", 3, 0);
  auto bad_res = compute_rolling_7d_balance(input, {bad_session});
  CHECK_FALSE(bad_res.has_value());
  CHECK(bad_res.error().code == CoreErrorCode::kInvalidBalanceInput);
}

namespace {

// One day holding slots of the given types; superset slots share group "g".
[[nodiscard]] Program make_integrity_program(const std::vector<ExerciseStructuralType>& types) {
  WorkoutSplitDay day{
      .id = "day_1",
      .program_id = "prog_1",
      .day_index = 0,
      .name = "Day",
      .target_muscle_group_ids = {},
      .slots = {},
  };
  for (std::size_t idx = 0; idx < types.size(); ++idx) {
    auto slot = make_valid_slot();
    slot.id = "slot_" + std::to_string(idx);
    slot.split_day_id = day.id;
    slot.order_index = static_cast<std::int32_t>(idx);
    slot.structural_type = types[idx];
    slot.superset_group_id = std::nullopt;
    if (types[idx] == ExerciseStructuralType::kSuperset) {
      slot.superset_group_id = "g";
    }
    day.slots.push_back(std::move(slot));
  }
  return Program{
      .id = "prog_1",
      .user_id = "user_1",
      .name = "Program",
      .goal = "",
      .status = ProgramStatus::kDraft,
      .history_window_x = 4,
      .created_at_epoch_ms = 0,
      .updated_at_epoch_ms = 0,
      .split_days = {std::move(day)},
      .active_mesocycle = std::nullopt,
  };
}

[[nodiscard]] std::string rejected_path(const Program& program) {
  const auto result = validate_program(program);
  return result.has_value() ? std::string{} : result.error().source.value_or("");
}

}  // namespace

TEST_CASE("Superset groups need two or more consecutive superset slots",
          "[lift_core][program][integrity]") {
  using enum ExerciseStructuralType;
  CHECK(rejected_path(make_integrity_program({kSuperset, kSuperset, kStandard})).empty());
  CHECK(rejected_path(make_integrity_program({kStandard, kSuperset})) ==
        "program.split_days[0].slots[1].superset_group_id");
  CHECK(rejected_path(make_integrity_program({kSuperset, kStandard, kSuperset})) ==
        "program.split_days[0].slots[2].superset_group_id");

  Program grouped_standard = make_integrity_program({kStandard});
  grouped_standard.split_days[0].slots[0].superset_group_id = "g";
  CHECK(rejected_path(grouped_standard) == "program.split_days[0].slots[0].superset_group_id");
}

namespace {

// The field path rejected after mutating the only slot of a valid program.
[[nodiscard]] std::string slot_rejection(void (*mutate)(ProgramExerciseSlot&)) {
  Program program = make_integrity_program({ExerciseStructuralType::kStandard});
  mutate(program.split_days[0].slots[0]);
  return rejected_path(program);
}

void set_twenty_one_sets(ProgramExerciseSlot& slot) { slot.target_sets = 21; }
void set_twenty_sets(ProgramExerciseSlot& slot) { slot.target_sets = 20; }
void set_max_reps_over(ProgramExerciseSlot& slot) {
  slot.target_rep_spec = TargetRepSpec::from_rep_range(5, 101);
}
void set_rep_pool_over(ProgramExerciseSlot& slot) {
  slot.target_rep_spec = TargetRepSpec::from_total_rep_pool(201);
}
void set_starting_weight_over(ProgramExerciseSlot& slot) { slot.starting_weight_kg = 2000.5; }
void set_warmup_sets_over(ProgramExerciseSlot& slot) {
  slot.planned_warmups = {{.sets = 11, .reps = 5, .weight_kg = std::nullopt}};
}
void set_warmup_reps_over(ProgramExerciseSlot& slot) {
  slot.planned_warmups = {{.sets = 1, .reps = 51, .weight_kg = std::nullopt}};
}
void set_warmup_weight_over(ProgramExerciseSlot& slot) {
  slot.planned_warmups = {
      {.sets = 1, .reps = 5, .weight_kg = 2001.0, .weight_unit = WeightUnit::kKg}};
}

}  // namespace

TEST_CASE("Program bounds are enforced with program field paths",
          "[lift_core][program][integrity]") {
  const std::string slot_path = "program.split_days[0].slots[0].";
  CHECK(slot_rejection(set_twenty_sets).empty());
  CHECK(slot_rejection(set_twenty_one_sets) == slot_path + "target_sets");
  CHECK(slot_rejection(set_max_reps_over) == slot_path + "target_rep_spec.rep_range.max_reps");
  CHECK(slot_rejection(set_rep_pool_over) == slot_path + "target_rep_spec.total_rep_pool");
  CHECK(slot_rejection(set_starting_weight_over) == slot_path + "starting_weight_kg");
  CHECK(slot_rejection(set_warmup_sets_over) == slot_path + "planned_warmups[0].sets");
  CHECK(slot_rejection(set_warmup_reps_over) == slot_path + "planned_warmups[0].reps");
  CHECK(slot_rejection(set_warmup_weight_over) == slot_path + "planned_warmups[0].weight_kg");

  const Program base = make_integrity_program({ExerciseStructuralType::kStandard});
  Program window = base;
  window.history_window_x = 21;
  CHECK(rejected_path(window) == "program.history_window_x");

  Program long_phase = base;
  long_phase.active_mesocycle = Mesocycle{
      .id = "m",
      .program_id = "prog_1",
      .user_id = "user_1",
      .cycle_number = 1,
      .current_phase = MesocyclePhase::kInitial,
      .phase_week_plan = {.initial_weeks = 1, .intense_weeks = 53},
      .start_date_epoch_ms = 0,
      .end_date_epoch_ms = std::nullopt,
  };
  CHECK(rejected_path(long_phase) == "program.active_mesocycle.phase_week_plan.intense_weeks");
}

TEST_CASE("Metrics reject non-finite results and balance rejects other users' data",
          "[lift_core][metrics][balance][integrity]") {
  constexpr double kHuge = std::numeric_limits<double>::max();
  CHECK(!estimate_e1rm_kg(kHuge, 10).has_value());
  CHECK(!quantize_load_kg(kHuge, std::numeric_limits<double>::min(), WeightUnit::kKg).has_value());

  const auto input = make_balance_input(1'700'864'000'000LL);
  auto session = make_session_for_balance(input.as_of_epoch_ms, "s1", 1, "ex_bench", 3, 0);
  session.user_id = "someone_else";
  CHECK(!compute_rolling_7d_balance(input, {session}).has_value());

  Program program = make_integrity_program({ExerciseStructuralType::kStandard});
  program.split_days[0].slots[0].exercise_ref_id = "ex_bench";
  program.user_id = "someone_else";
  CHECK(!compute_planned_program_balance(input, program).has_value());
}

TEST_CASE("A follow-up cluster target cannot be primary", "[lift_core][set][integrity]") {
  const PerformedSet set{
      .id = "set_1",
      .performed_exercise_id = "pe_1",
      .set_index = 0,
      .set_kind = SetKind::kWorking,
      .rest_before_sec = std::nullopt,
      .set_duration_sec = std::nullopt,
      .avg_rep_time_sec = std::nullopt,
      .prescribed_target_snapshot = std::nullopt,
      .clusters = {SetClusterEntry{
          .cluster_index = 0,
          .cluster_type = SetClusterType::kPrimary,
          .weight_kg = 100.0,
          .weight_unit = WeightUnit::kKg,
          .reps_completed = 8,
          .rir = std::nullopt,
          .failure_rep_marker = std::nullopt,
          .predicted_failure_rep = std::nullopt,
          .followup_target = FollowupClusterTarget{.next_cluster_type = SetClusterType::kPrimary,
                                                   .target_weight_kg = 80.0,
                                                   .target_reps = 6},
          .intra_cluster_rest_sec = std::nullopt,
      }},
  };
  CHECK(!validate_performed_set(set).has_value());
}

namespace {

WorkoutSession make_valid_session() {
  PerformedSet set = make_valid_working_set();
  set.prescribed_target_snapshot = PrescribedSetTarget{
      .target_weight_kg = 100.0, .target_reps = 8, .target_rir = 1.0, .policy_version = "det-v1"};
  set.clusters = {make_cluster(0, SetClusterType::kPrimary, 100.0, 8),
                  make_cluster(1, SetClusterType::kDropset, 80.0, 6)};
  set.clusters[0].followup_target = FollowupClusterTarget{
      .next_cluster_type = SetClusterType::kDropset, .target_weight_kg = 80.0, .target_reps = 6};
  PerformedExercise exercise{
      .id = "pex_1",
      .session_id = "sess_1",
      .program_slot_id = "slot_1",
      .planned_exercise_ref_id = "ex_bench",
      .actual_exercise_ref_id = "ex_bench",
      .swap_reason = std::nullopt,
      .superset_group_id = std::nullopt,
      .execution_order = 0,
      .structural_type = ExerciseStructuralType::kStandard,
      .equipment_profile_snapshot =
          EquipmentSetupProfile{
              .id = "eq_1",
              .user_id = "user_1",
              .exercise_ref_id = "ex_bench",
              .profile_name = "Rack",
              .is_default = true,
              .attributes = {.bench_angle_deg = 30.0,
                             .j_hook_height = std::nullopt,
                             .safety_pin_slot = std::nullopt,
                             .cable_pulley_height = std::nullopt,
                             .seat_slot = std::nullopt,
                             .attachment = std::nullopt,
                             .grip_width = std::nullopt,
                             .custom_kv = {{"bar", "power"}}},
              .load_increment_kg = 2.5,
              .updated_at_epoch_ms = 1,
              .version = 1,
          },
      .rep_target_established = std::nullopt,
      .total_rep_pool_target = std::nullopt,
      .timer_enabled = true,
      .joint_flag = JointFlag::kOk,
      .stimulus_rating = StimulusRating::kHigh,
      .sets = {set},
  };
  return WorkoutSession{
      .id = "sess_1",
      .user_id = "user_1",
      .mesocycle_id = "meso_1",
      .split_day_id = "day_1",
      .phase_tag = MesocyclePhase::kIntense,
      .started_at_epoch_ms = 1'000,
      .completed_at_epoch_ms = 2'000,
      .device_id = "phone",
      .sync_status = SessionSyncStatus::kPendingSync,
      .readiness_tag = ReadinessTag::kNormal,
      .context_tags = {"gym"},
      .exercises = {exercise},
      .notes = {SessionLogNote{.id = "note_1",
                               .user_id = "user_1",
                               .session_id = "sess_1",
                               .performed_exercise_id = "pex_1",
                               .content = "felt good",
                               .created_at_epoch_ms = 1'500}},
  };
}

// The field path of the first problem, or empty when the session is valid.
std::string problem_of(const std::function<void(WorkoutSession&)>& change) {
  WorkoutSession session = make_valid_session();
  change(session);
  const auto result = validate_workout_session(session);
  return result.has_value() ? std::string{} : result.error().source.value_or("?");
}

PerformedExercise& first_exercise(WorkoutSession& s) { return s.exercises.at(0); }
PerformedSet& first_set(WorkoutSession& s) { return first_exercise(s).sets.at(0); }
SetClusterEntry& first_cluster(WorkoutSession& s) { return first_set(s).clusters.at(0); }
template <typename T>
T& present(std::optional<T>& value) {
  if (!value.has_value()) {
    throw std::runtime_error("expected a value");
  }
  return *value;
}
EquipmentSetupProfile& snapshot_of(WorkoutSession& s) {
  return present(first_exercise(s).equipment_profile_snapshot);
}
PrescribedSetTarget& target_of(WorkoutSession& s) {
  return present(first_set(s).prescribed_target_snapshot);
}
FollowupClusterTarget& followup_of(WorkoutSession& s) {
  return present(first_cluster(s).followup_target);
}

using Change = std::function<void(WorkoutSession&)>;

void check_problems(const std::vector<std::pair<std::string, Change>>& cases) {
  for (const auto& [path, change] : cases) {
    INFO(path);
    CHECK(problem_of(change) == path);
  }
}

constexpr auto kNan = std::numeric_limits<double>::quiet_NaN();
constexpr auto kInf = std::numeric_limits<double>::infinity();

}  // namespace

TEST_CASE("A complete WorkoutSession is valid, also with parent IDs left empty",
          "[lift_core][session]") {
  CHECK(problem_of([](WorkoutSession&) {}).empty());
  CHECK(problem_of([](WorkoutSession& s) {
          first_exercise(s).session_id.clear();
          first_set(s).performed_exercise_id.clear();
          snapshot_of(s).user_id.clear();
          s.notes[0].user_id.clear();
          s.notes[0].session_id.clear();
          s.notes[0].performed_exercise_id = "";
          s.sync_status = SessionSyncStatus::kUnspecified;
          s.completed_at_epoch_ms = s.started_at_epoch_ms;
          first_cluster(s).weight_kg = 2000.0;
        }).empty());
}

TEST_CASE("WorkoutSession rejects blank and repeated IDs", "[lift_core][session]") {
  check_problems({
      {"workout_session.id", [](auto& s) { s.id = " "; }},
      {"workout_session.user_id", [](auto& s) { s.user_id.clear(); }},
      {"workout_session.mesocycle_id", [](auto& s) { s.mesocycle_id.clear(); }},
      {"workout_session.split_day_id", [](auto& s) { s.split_day_id.clear(); }},
      {"workout_session.exercises[0].id", [](auto& s) { first_exercise(s).id.clear(); }},
      {"workout_session.exercises[0].planned_exercise_ref_id",
       [](auto& s) { first_exercise(s).planned_exercise_ref_id.clear(); }},
      {"workout_session.exercises[0].actual_exercise_ref_id",
       [](auto& s) { first_exercise(s).actual_exercise_ref_id.clear(); }},
      {"workout_session.exercises[0].sets[0].id", [](auto& s) { first_set(s).id.clear(); }},
      {"workout_session.notes[0].id", [](auto& s) { s.notes[0].id.clear(); }},
      {"workout_session.exercises[1].id",
       [](auto& s) {
         s.exercises.push_back(s.exercises[0]);
         s.exercises[1].sets.clear();
       }},
      {"workout_session.exercises[1].sets[0].id",
       [](auto& s) {
         s.exercises.push_back(s.exercises[0]);
         s.exercises[1].id = "pex_2";
         s.exercises[1].sets[0].performed_exercise_id.clear();
       }},
      {"workout_session.notes[1].id", [](auto& s) { s.notes.push_back(s.notes[0]); }},
  });
}

TEST_CASE("WorkoutSession rejects children that name another parent or user",
          "[lift_core][session]") {
  check_problems({
      {"workout_session.exercises[0].session_id",
       [](auto& s) { first_exercise(s).session_id = "other"; }},
      {"workout_session.exercises[0].sets[0].performed_exercise_id",
       [](auto& s) { first_set(s).performed_exercise_id = "other"; }},
      {"workout_session.exercises[0].equipment_profile_snapshot.user_id",
       [](auto& s) { snapshot_of(s).user_id = "other"; }},
      {"workout_session.notes[0].user_id", [](auto& s) { s.notes[0].user_id = "other"; }},
      {"workout_session.notes[0].session_id", [](auto& s) { s.notes[0].session_id = " "; }},
      {"workout_session.notes[0].performed_exercise_id",
       [](auto& s) { s.notes[0].performed_exercise_id = "pex_9"; }},
  });
}

TEST_CASE("WorkoutSession needs a phase, a finish time, a set, and specified enums",
          "[lift_core][session]") {
  check_problems({
      {"workout_session.phase_tag", [](auto& s) { s.phase_tag = MesocyclePhase::kUnspecified; }},
      {"workout_session.readiness_tag",
       [](auto& s) { s.readiness_tag = ReadinessTag::kUnspecified; }},
      {"workout_session.completed_at_epoch_ms", [](auto& s) { s.completed_at_epoch_ms.reset(); }},
      {"workout_session.completed_at_epoch_ms",
       [](auto& s) { s.completed_at_epoch_ms = s.started_at_epoch_ms - 1; }},
      {"workout_session.exercises", [](auto& s) { first_exercise(s).sets.clear(); }},
      {"workout_session.exercises", [](auto& s) { s.exercises.clear(), s.notes.clear(); }},
      {"workout_session.exercises[0].structural_type",
       [](auto& s) {
         first_exercise(s).structural_type = ExerciseStructuralType::kUnspecified;
         first_exercise(s).sets.clear();
       }},
      {"workout_session.exercises[0].joint_flag",
       [](auto& s) { first_exercise(s).joint_flag = JointFlag::kUnspecified; }},
      {"workout_session.exercises[0].stimulus_rating",
       [](auto& s) { first_exercise(s).stimulus_rating = StimulusRating::kUnspecified; }},
      // validate_performed_set, rebased onto the session path.
      {"workout_session.exercises[0].sets[0].set_kind",
       [](auto& s) { first_set(s).set_kind = SetKind::kUnspecified; }},
      {"workout_session.exercises[0].sets[0].clusters[0].reps_completed",
       [](auto& s) { first_cluster(s).reps_completed = -1; }},
  });
}

TEST_CASE("WorkoutSession numbers must be finite and weights within 0 to 2000 kg",
          "[lift_core][session]") {
  const std::string set = "workout_session.exercises[0].sets[0]";
  const std::string snapshot = "workout_session.exercises[0].equipment_profile_snapshot";
  check_problems({
      {snapshot + ".load_increment_kg", [](auto& s) { snapshot_of(s).load_increment_kg = kInf; }},
      {snapshot + ".attributes.bench_angle_deg",
       [](auto& s) { snapshot_of(s).attributes.bench_angle_deg = kNan; }},
      {set + ".avg_rep_time_sec", [](auto& s) { first_set(s).avg_rep_time_sec = kInf; }},
      {set + ".clusters[0].weight_kg", [](auto& s) { first_cluster(s).weight_kg = kNan; }},
      {set + ".clusters[0].rir", [](auto& s) { first_cluster(s).rir = kNan; }},
      {set + ".clusters[0].weight_kg", [](auto& s) { first_cluster(s).weight_kg = 2000.5; }},
      {set + ".clusters[0].followup_target.target_weight_kg",
       [](auto& s) { followup_of(s).target_weight_kg = 2000.5; }},
      {set + ".prescribed_target_snapshot.target_weight_kg",
       [](auto& s) { target_of(s).target_weight_kg = 2000.5; }},
      {set + ".prescribed_target_snapshot.target_rir",
       [](auto& s) { target_of(s).target_rir = kNan; }},
  });
}

TEST_CASE("Ledger times must be positive", "[lift_core][session]") {
  check_problems({
      {"workout_session.started_at_epoch_ms", [](auto& s) { s.started_at_epoch_ms = 0; }},
      {"workout_session.started_at_epoch_ms", [](auto& s) { s.started_at_epoch_ms = -1; }},
      {"workout_session.notes[0].created_at_epoch_ms",
       [](auto& s) { s.notes[0].created_at_epoch_ms = 0; }},
  });
  CHECK(problem_of([](WorkoutSession& s) { s.started_at_epoch_ms = 1; }).empty());

  ScheduleAdjustment adjustment = make_valid_skipped_day_adjustment();
  adjustment.created_at_epoch_ms = 0;
  const auto result = validate_schedule_adjustment(adjustment);
  REQUIRE_FALSE(result.has_value());
  CHECK(result.error().source == "schedule_adjustment.created_at_epoch_ms");
}

namespace {

// An open proto3 enum can carry a number that names no value.
template <typename EnumT>
[[nodiscard]] EnumT unnamed(std::uint8_t number) {
  return std::bit_cast<EnumT>(number);
}

}  // namespace

TEST_CASE("Ledger enums must be named values", "[lift_core][session]") {
  const std::string exercise = "workout_session.exercises[0]";
  const std::string set = exercise + ".sets[0]";
  const std::string cluster = set + ".clusters[0]";
  check_problems({
      {"workout_session.phase_tag", [](auto& s) { s.phase_tag = unnamed<MesocyclePhase>(5); }},
      {"workout_session.readiness_tag",
       [](auto& s) { s.readiness_tag = unnamed<ReadinessTag>(4); }},
      {exercise + ".structural_type",
       [](auto& s) { first_exercise(s).structural_type = unnamed<ExerciseStructuralType>(5); }},
      {exercise + ".joint_flag",
       [](auto& s) { first_exercise(s).joint_flag = unnamed<JointFlag>(4); }},
      {exercise + ".stimulus_rating",
       [](auto& s) { first_exercise(s).stimulus_rating = unnamed<StimulusRating>(4); }},
      {set + ".set_kind", [](auto& s) { first_set(s).set_kind = unnamed<SetKind>(3); }},
      {cluster + ".cluster_type",
       [](auto& s) { first_cluster(s).cluster_type = unnamed<SetClusterType>(6); }},
      {cluster + ".weight_unit",
       [](auto& s) { first_cluster(s).weight_unit = unnamed<WeightUnit>(3); }},
      {cluster + ".followup_target.next_cluster_type",
       [](auto& s) { followup_of(s).next_cluster_type = unnamed<SetClusterType>(6); }},
  });

  const auto adjustment_path = [](const ScheduleAdjustment& adjustment) {
    const auto result = validate_schedule_adjustment(adjustment);
    return result.has_value() ? std::string{} : result.error().source.value_or("?");
  };
  ScheduleAdjustment kind = make_valid_skipped_day_adjustment();
  kind.kind = unnamed<ScheduleAdjustmentKind>(3);
  CHECK(adjustment_path(kind) == "schedule_adjustment.kind");
  ScheduleAdjustment mode = make_valid_skipped_day_adjustment();
  mode.resolution_mode = unnamed<ScheduleResolutionMode>(5);
  CHECK(adjustment_path(mode) == "schedule_adjustment.resolution_mode");
}

TEST_CASE("Every text field of a session must be valid UTF-8", "[lift_core][session]") {
  static const std::string bad = "\x80";
  const std::string exercise = "workout_session.exercises[0]";
  const std::string snapshot = exercise + ".equipment_profile_snapshot";
  const std::string attributes = snapshot + ".attributes";
  const std::string set = exercise + ".sets[0]";
  check_problems({
      {"workout_session.id", [](auto& s) { s.id = bad; }},
      {"workout_session.user_id", [](auto& s) { s.user_id = bad; }},
      {"workout_session.mesocycle_id", [](auto& s) { s.mesocycle_id = bad; }},
      {"workout_session.split_day_id", [](auto& s) { s.split_day_id = bad; }},
      {"workout_session.device_id", [](auto& s) { s.device_id = bad; }},
      {"workout_session.context_tags[0]", [](auto& s) { s.context_tags = {bad}; }},
      {exercise + ".id", [](auto& s) { first_exercise(s).id = bad; }},
      {exercise + ".program_slot_id", [](auto& s) { first_exercise(s).program_slot_id = bad; }},
      {exercise + ".planned_exercise_ref_id",
       [](auto& s) { first_exercise(s).planned_exercise_ref_id = bad; }},
      {exercise + ".actual_exercise_ref_id",
       [](auto& s) { first_exercise(s).actual_exercise_ref_id = bad; }},
      {exercise + ".swap_reason", [](auto& s) { first_exercise(s).swap_reason = bad; }},
      {exercise + ".superset_group_id", [](auto& s) { first_exercise(s).superset_group_id = bad; }},
      {snapshot + ".id", [](auto& s) { snapshot_of(s).id = bad; }},
      {snapshot + ".exercise_ref_id", [](auto& s) { snapshot_of(s).exercise_ref_id = bad; }},
      {snapshot + ".profile_name", [](auto& s) { snapshot_of(s).profile_name = bad; }},
      {attributes + ".j_hook_height",
       [](auto& s) { snapshot_of(s).attributes.j_hook_height = bad; }},
      {attributes + ".safety_pin_slot",
       [](auto& s) { snapshot_of(s).attributes.safety_pin_slot = bad; }},
      {attributes + ".cable_pulley_height",
       [](auto& s) { snapshot_of(s).attributes.cable_pulley_height = bad; }},
      {attributes + ".seat_slot", [](auto& s) { snapshot_of(s).attributes.seat_slot = bad; }},
      {attributes + ".attachment", [](auto& s) { snapshot_of(s).attributes.attachment = bad; }},
      {attributes + ".grip_width", [](auto& s) { snapshot_of(s).attributes.grip_width = bad; }},
      {attributes + ".custom_kv",
       [](auto& s) { snapshot_of(s).attributes.custom_kv = {{bad, "v"}}; }},
      {attributes + ".custom_kv",
       [](auto& s) { snapshot_of(s).attributes.custom_kv = {{"k", bad}}; }},
      {set + ".id", [](auto& s) { first_set(s).id = bad; }},
      {set + ".prescribed_target_snapshot.policy_version",
       [](auto& s) { target_of(s).policy_version = bad; }},
      {"workout_session.notes[0].id", [](auto& s) { s.notes[0].id = bad; }},
      {"workout_session.notes[0].content", [](auto& s) { s.notes[0].content = bad; }},
  });
}

TEST_CASE("Every text field of an adjustment must be valid UTF-8", "[lift_core][session]") {
  static const std::string bad = "\x80";
  const std::vector<std::pair<std::string, std::function<void(ScheduleAdjustment&)>>> cases{
      {"id", [](auto& a) { a.id = bad; }},
      {"user_id", [](auto& a) { a.user_id = bad; }},
      {"mesocycle_id", [](auto& a) { a.mesocycle_id = bad; }},
      {"planned_split_day_id", [](auto& a) { a.planned_split_day_id = bad; }},
      {"occurred_date", [](auto& a) { a.occurred_date = bad; }},
      {"replaced_muscle_group_id", [](auto& a) { a.replaced_muscle_group_id = bad; }},
      {"substitute_muscle_group_id", [](auto& a) { a.substitute_muscle_group_id = bad; }},
      {"reason", [](auto& a) { a.reason = bad; }},
  };
  for (const auto& [field, change] : cases) {
    INFO(field);
    ScheduleAdjustment adjustment = make_valid_skipped_day_adjustment();
    change(adjustment);
    const auto result = validate_schedule_adjustment(adjustment);
    REQUIRE_FALSE(result.has_value());
    CHECK(result.error().source == "schedule_adjustment." + field);
  }
}

// NOLINTNEXTLINE(readability-function-cognitive-complexity)
TEST_CASE("Ledger text must be valid UTF-8", "[lift_core][session]") {
  // Overlong, surrogate, above U+10FFFF, truncated, lone continuation byte.
  for (const std::string bad :
       {"\xC0\xAF", "\xED\xA0\x80", "\xF4\x90\x80\x80", "a\xE2\x82", "\x80"}) {
    CHECK(problem_of([&](WorkoutSession& s) { s.notes[0].content = bad; }) ==
          "workout_session.notes[0].content");
    CHECK(problem_of([&](WorkoutSession& s) { s.context_tags = {"ok", bad}; }) ==
          "workout_session.context_tags[1]");
    CHECK(problem_of([&](WorkoutSession& s) { snapshot_of(s).attributes.custom_kv["k"] = bad; }) ==
          "workout_session.exercises[0].equipment_profile_snapshot.attributes.custom_kv");

    const ScheduleAdjustment adjustment{
        .id = "adj",
        .user_id = "user_1",
        .mesocycle_id = "meso_1",
        .planned_split_day_id = "day_1",
        .occurred_date = "2026-01-05",
        .kind = ScheduleAdjustmentKind::kSkippedDay,
        .resolution_mode = ScheduleResolutionMode::kSkipAndContinue,
        .replaced_muscle_group_id = std::nullopt,
        .substitute_muscle_group_id = std::nullopt,
        .reason = bad,
        .apply_to_future_proposal_flag = false,
        .created_at_epoch_ms = 1,
    };
    CHECK_FALSE(validate_schedule_adjustment(adjustment).has_value());
  }
  // Two, three, and four byte characters.
  CHECK(problem_of([](WorkoutSession& s) {
          s.notes[0].content = "\xC3\xA9 \xE2\x82\xAC \xF0\x9F\x92\xAA";
        }).empty());
}

// NOLINTNEXTLINE(readability-function-cognitive-complexity)
TEST_CASE("Effective attribution puts a user's overlays over the master exercises",
          "[lift_core][balance]") {
  const MasterExercise bench = make_valid_bench_press();
  const auto overlay = [](std::string ref_id, std::optional<std::string> master_id) {
    return UserExerciseOverlay{
        .exercise_ref_id = std::move(ref_id),
        .user_id = "user_1",
        .master_exercise_id = std::move(master_id),
        .is_custom = false,
        .custom_name = std::nullopt,
        .custom_primary_muscle_id = std::nullopt,
        .custom_secondary_muscles = {},
        .is_benchmark_eligible_override = std::nullopt,
        .is_archived = true,
        .updated_at_epoch_ms = 1,
        .version = 1,
    };
  };

  UserExerciseOverlay renamed = overlay("renamed", bench.id);
  renamed.custom_primary_muscle_id = "  ";
  UserExerciseOverlay moved = overlay("moved", bench.id);
  moved.custom_primary_muscle_id = "mg_triceps";
  UserExerciseOverlay replaced = overlay("replaced", bench.id);
  replaced.custom_secondary_muscles = {{.muscle_group_id = "mg_lats", .volume_weight = 0.25}};
  UserExerciseOverlay custom = overlay("custom", std::nullopt);
  custom.is_custom = true;
  custom.custom_primary_muscle_id = "mg_calves";

  const auto result = make_effective_attributions(
      {bench}, {renamed, moved, replaced, custom, overlay("orphan", "gone")});
  REQUIRE(result.size() == 6);
  CHECK(result.at(bench.id) == make_exercise_attribution(bench));
  CHECK(result.at("renamed") == make_exercise_attribution(bench));
  CHECK(result.at("moved").primary_muscle_group_id == "mg_triceps");
  CHECK(result.at("moved").secondary_muscles ==
        std::vector<SecondaryMuscleWeight>{bench.secondary_muscles[1]});
  CHECK(result.at("replaced").primary_muscle_group_id == bench.primary_muscle_group_id);
  CHECK(result.at("replaced").secondary_muscles == replaced.custom_secondary_muscles);
  CHECK(result.at("custom").primary_muscle_group_id == "mg_calves");
  CHECK(result.at("custom").secondary_muscles.empty());
  CHECK(result.at("orphan").primary_muscle_group_id.empty());
}
