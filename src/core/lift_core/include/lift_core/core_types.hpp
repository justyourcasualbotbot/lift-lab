#ifndef LIFT_CORE_CORE_TYPES_HPP_
#define LIFT_CORE_CORE_TYPES_HPP_

#include <ws/error/error.h>

#include <cstdint>
#include <map>
#include <optional>
#include <string>
#include <string_view>
#include <variant>
#include <vector>

namespace lift_lab::core {

enum class CoreErrorCode : std::uint16_t {
  kInvalidArgument = 1,
  kInvalidField = 2,
  kInvalidDomainInvariant = 3,
  kBenchmarkEligibilityViolation = 4,
  kInvalidSetCluster = 5,
  kInvalidScheduleAdjustment = 6,
  kInvalidMetricInput = 7,
  kInvalidBalanceInput = 8,
  kImmutableEntityViolation = 9,
};

using CoreError = ws::Error<CoreErrorCode>;

template <typename T>
using CoreResult = ws::Result<T, CoreErrorCode>;

[[nodiscard]] constexpr std::string_view to_string(CoreErrorCode code) noexcept {
  switch (code) {
    case CoreErrorCode::kInvalidArgument:
      return "invalid_argument";
    case CoreErrorCode::kInvalidField:
      return "invalid_field";
    case CoreErrorCode::kInvalidDomainInvariant:
      return "invalid_domain_invariant";
    case CoreErrorCode::kBenchmarkEligibilityViolation:
      return "benchmark_eligibility_violation";
    case CoreErrorCode::kInvalidSetCluster:
      return "invalid_set_cluster";
    case CoreErrorCode::kInvalidScheduleAdjustment:
      return "invalid_schedule_adjustment";
    case CoreErrorCode::kInvalidMetricInput:
      return "invalid_metric_input";
    case CoreErrorCode::kInvalidBalanceInput:
      return "invalid_balance_input";
    case CoreErrorCode::kImmutableEntityViolation:
      return "immutable_entity_violation";
  }
  return "unknown_core_error";
}

using TimestampMs = std::int64_t;

// Mirrors common.proto WeightUnit.
enum class WeightUnit : std::uint8_t {
  kUnspecified = 0,
  kKg = 1,
  kLb = 2,
};

// Mirrors domain.proto MuscleRegion.
enum class MuscleRegion : std::uint8_t {
  kUnspecified = 0,
  kUpperPush = 1,
  kUpperPull = 2,
  kLowerQuad = 3,
  kLowerHinge = 4,
  kCore = 5,
  kArms = 6,
  kCalvesForearms = 7,
  kFullBody = 8,
};

// Mirrors domain.proto MovementPattern.
enum class MovementPattern : std::uint8_t {
  kUnspecified = 0,
  kHorizontalPush = 1,
  kVerticalPush = 2,
  kHorizontalPull = 3,
  kVerticalPull = 4,
  kSquat = 5,
  kHinge = 6,
  kLunge = 7,
  kIsolation = 8,
  kCarry = 9,
  kCore = 10,
};

// Mirrors domain.proto EquipmentCategory.
enum class EquipmentCategory : std::uint8_t {
  kUnspecified = 0,
  kBarbell = 1,
  kDumbbell = 2,
  kCable = 3,
  kMachine = 4,
  kBodyweight = 5,
  kSmithMachine = 6,
  kKettlebell = 7,
  kBand = 8,
  kSpecialty = 9,
};

// Mirrors domain.proto ProgramStatus.
enum class ProgramStatus : std::uint8_t {
  kUnspecified = 0,
  kDraft = 1,
  kActive = 2,
  kCompleted = 3,
  kArchived = 4,
};

// Mirrors domain.proto MesocyclePhase.
enum class MesocyclePhase : std::uint8_t {
  kUnspecified = 0,
  kInitial = 1,
  kIntense = 2,
  kDeload = 3,
  kBenchmark = 4,
};

// Mirrors domain.proto ExerciseStructuralType.
enum class ExerciseStructuralType : std::uint8_t {
  kUnspecified = 0,
  kStandard = 1,
  kGiantSet = 2,
  kMyorepMatch = 3,
  kSuperset = 4,
};

// Mirrors domain.proto IntensifierType.
enum class IntensifierType : std::uint8_t {
  kUnspecified = 0,
  kNone = 1,
  kDropset = 2,
  kMyorep = 3,
  kLongLengthPartials = 4,
};

// Mirrors domain.proto SetKind.
enum class SetKind : std::uint8_t {
  kUnspecified = 0,
  kWarmup = 1,
  kWorking = 2,
};

// Mirrors domain.proto SetClusterType.
enum class SetClusterType : std::uint8_t {
  kUnspecified = 0,
  kPrimary = 1,
  kDropset = 2,
  kMyorepMini = 3,
  kMyorepMatchMini = 4,
  kLongLengthPartial = 5,
};

// Mirrors domain.proto ScheduleAdjustmentKind.
enum class ScheduleAdjustmentKind : std::uint8_t {
  kUnspecified = 0,
  kSkippedDay = 1,
  kMuscleGroupOverride = 2,
};

// Mirrors domain.proto ScheduleResolutionMode.
enum class ScheduleResolutionMode : std::uint8_t {
  kUnspecified = 0,
  kShiftSchedule = 1,
  kSkipAndContinue = 2,
  kRedistributeUndertrained = 3,
  kReplaceMuscleGroup = 4,
};

// Mirrors domain.proto MuscleGuardrailStatus.
enum class MuscleGuardrailStatus : std::uint8_t {
  kUnspecified = 0,
  kUnderTrained = 1,
  kOptimal = 2,
  kApproachingLimit = 3,
  kOverTrained = 4,
};

// Mirrors domain.proto SessionSyncStatus.
enum class SessionSyncStatus : std::uint8_t {
  kUnspecified = 0,
  kLocalDraft = 1,
  kPendingSync = 2,
  kSynced = 3,
};

// Mirrors domain.proto ReadinessTag.
enum class ReadinessTag : std::uint8_t {
  kUnspecified = 0,
  kLow = 1,
  kNormal = 2,
  kHigh = 3,
};

// Mirrors domain.proto JointFlag.
enum class JointFlag : std::uint8_t {
  kUnspecified = 0,
  kOk = 1,
  kTight = 2,
  kPain = 3,
};

// Mirrors domain.proto StimulusRating.
enum class StimulusRating : std::uint8_t {
  kUnspecified = 0,
  kLow = 1,
  kMed = 2,
  kHigh = 3,
};

// Mirrors domain.proto PinnedNoteStatus.
enum class PinnedNoteStatus : std::uint8_t {
  kUnspecified = 0,
  kActive = 1,
  kDismissed = 2,
};

// Mirrors domain.proto RecommendationKind.
enum class RecommendationKind : std::uint8_t {
  kUnspecified = 0,
  kSwapExercise = 1,
  kAddVolume = 2,
  kReduceVolume = 3,
  kTriggerDeload = 4,
  kRedistributeAfterSkip = 5,
};

// Mirrors domain.proto RecommendationStatus.
enum class RecommendationStatus : std::uint8_t {
  kUnspecified = 0,
  kPending = 1,
  kAccepted = 2,
  kRejected = 3,
  kDeferred = 4,
};

// Mirrors domain.proto MuscleGroup.
struct MuscleGroup {
  std::string id;
  std::string name;
  MuscleRegion region{MuscleRegion::kUnspecified};
  std::int32_t default_recovery_hours{0};
  std::int32_t default_min_freq_per_week{0};
  std::int32_t default_max_freq_per_week{0};

  [[nodiscard]] bool operator==(const MuscleGroup&) const = default;
};

// Mirrors domain.proto SecondaryMuscleWeight.
struct SecondaryMuscleWeight {
  static constexpr double kDefaultVolumeWeight = 0.5;

  std::string muscle_group_id;
  double volume_weight{kDefaultVolumeWeight};

  [[nodiscard]] bool operator==(const SecondaryMuscleWeight&) const = default;
};

// Mirrors domain.proto MasterExercise (global, append-only).
struct MasterExercise {
  std::string id;
  std::string canonical_name;
  MovementPattern movement_pattern{MovementPattern::kUnspecified};
  EquipmentCategory equipment_category{EquipmentCategory::kUnspecified};
  std::string primary_muscle_group_id;
  std::vector<SecondaryMuscleWeight> secondary_muscles;
  bool is_benchmark_eligible{false};
  std::string biomechanical_profile;
  TimestampMs created_at_epoch_ms{0};

  [[nodiscard]] bool operator==(const MasterExercise&) const = default;
};

// Mirrors domain.proto UserExerciseOverlay.
struct UserExerciseOverlay {
  std::string exercise_ref_id;
  std::string user_id;
  std::optional<std::string> master_exercise_id;
  bool is_custom{false};
  std::optional<std::string> custom_name;
  std::optional<std::string> custom_primary_muscle_id;
  std::vector<SecondaryMuscleWeight> custom_secondary_muscles;
  std::optional<bool> is_benchmark_eligible_override;
  bool is_archived{false};
  TimestampMs updated_at_epoch_ms{0};
  std::int64_t version{0};

  [[nodiscard]] bool operator==(const UserExerciseOverlay&) const = default;
};

// Mirrors domain.proto EquipmentSetupAttributes.
struct EquipmentSetupAttributes {
  std::optional<double> bench_angle_deg;
  std::optional<std::string> j_hook_height;
  std::optional<std::string> safety_pin_slot;
  std::optional<std::string> cable_pulley_height;
  std::optional<std::string> seat_slot;
  std::optional<std::string> attachment;
  std::optional<std::string> grip_width;
  std::map<std::string, std::string> custom_kv;

  [[nodiscard]] bool operator==(const EquipmentSetupAttributes&) const = default;
};

// Mirrors domain.proto EquipmentSetupProfile.
struct EquipmentSetupProfile {
  std::string id;
  std::string user_id;
  std::string exercise_ref_id;
  std::string profile_name;
  bool is_default{false};
  EquipmentSetupAttributes attributes;
  double load_increment_kg{0.0};
  TimestampMs updated_at_epoch_ms{0};
  std::int64_t version{0};

  [[nodiscard]] bool operator==(const EquipmentSetupProfile&) const = default;
};

// Mirrors domain.proto PinnedNote.
struct PinnedNote {
  std::string id;
  std::string user_id;
  std::string exercise_ref_id;
  std::optional<std::string> program_id;
  std::string content;
  PinnedNoteStatus status{PinnedNoteStatus::kUnspecified};
  TimestampMs updated_at_epoch_ms{0};
  std::int64_t version{0};

  [[nodiscard]] bool operator==(const PinnedNote&) const = default;
};

// Mirrors domain.proto SessionLogNote.
struct SessionLogNote {
  std::string id;
  std::string user_id;
  std::string session_id;
  std::optional<std::string> performed_exercise_id;
  std::string content;
  TimestampMs created_at_epoch_ms{0};

  [[nodiscard]] bool operator==(const SessionLogNote&) const = default;
};

// Mirrors domain.proto PhaseWeekPlan.
struct PhaseWeekPlan {
  std::int32_t initial_weeks{0};
  std::int32_t intense_weeks{0};
  std::int32_t deload_weeks{0};
  std::int32_t benchmark_weeks{0};

  [[nodiscard]] bool operator==(const PhaseWeekPlan&) const = default;
};

// Mirrors domain.proto PlannedWarmupSet.
struct PlannedWarmupSet {
  std::int32_t sets{0};
  std::int32_t reps{0};
  std::optional<double> weight_kg;
  WeightUnit weight_unit{WeightUnit::kUnspecified};

  [[nodiscard]] bool operator==(const PlannedWarmupSet&) const = default;
};

// Mirrors domain.proto RepRange.
struct RepRange {
  std::int32_t min_reps{0};
  std::int32_t max_reps{0};

  [[nodiscard]] bool operator==(const RepRange&) const = default;
};

// Mirrors domain.proto TargetRepSpec (oneof rep_range / total_rep_pool).
struct TargetRepSpec {
  std::variant<std::monostate, RepRange, std::int32_t> spec;

  [[nodiscard]] static constexpr TargetRepSpec from_rep_range(std::int32_t min_reps,
                                                              std::int32_t max_reps) noexcept {
    return TargetRepSpec{RepRange{min_reps, max_reps}};
  }

  [[nodiscard]] static constexpr TargetRepSpec from_total_rep_pool(
      std::int32_t total_rep_pool) noexcept {
    return TargetRepSpec{total_rep_pool};
  }

  [[nodiscard]] constexpr bool is_unspecified() const noexcept {
    return std::holds_alternative<std::monostate>(spec);
  }

  [[nodiscard]] constexpr bool has_rep_range() const noexcept {
    return std::holds_alternative<RepRange>(spec);
  }

  [[nodiscard]] constexpr bool has_total_rep_pool() const noexcept {
    return std::holds_alternative<std::int32_t>(spec);
  }

  [[nodiscard]] bool operator==(const TargetRepSpec&) const = default;
};

// Mirrors domain.proto ProgramExerciseSlot.
struct ProgramExerciseSlot {
  std::string id;
  std::string split_day_id;
  std::int32_t order_index{0};
  std::string exercise_ref_id;
  std::optional<std::string> equipment_profile_id;
  ExerciseStructuralType structural_type{ExerciseStructuralType::kUnspecified};
  std::optional<std::string> superset_group_id;
  bool is_benchmark{false};
  std::vector<PlannedWarmupSet> planned_warmups;
  std::int32_t target_sets{0};
  TargetRepSpec target_rep_spec;
  std::optional<double> starting_weight_kg;
  WeightUnit weight_unit{WeightUnit::kUnspecified};
  IntensifierType default_intensifier{IntensifierType::kUnspecified};
  std::string program_comments;

  [[nodiscard]] bool operator==(const ProgramExerciseSlot&) const = default;
};

// Mirrors domain.proto WorkoutSplitDay.
struct WorkoutSplitDay {
  std::string id;
  std::string program_id;
  std::int32_t day_index{0};
  std::string name;
  std::vector<std::string> target_muscle_group_ids;
  std::vector<ProgramExerciseSlot> slots;

  [[nodiscard]] bool operator==(const WorkoutSplitDay&) const = default;
};

// Mirrors domain.proto Mesocycle.
struct Mesocycle {
  std::string id;
  std::string program_id;
  std::string user_id;
  std::int32_t cycle_number{0};
  MesocyclePhase current_phase{MesocyclePhase::kUnspecified};
  PhaseWeekPlan phase_week_plan;
  TimestampMs start_date_epoch_ms{0};
  std::optional<TimestampMs> end_date_epoch_ms;
  bool benchmark_discontinuous{false};

  [[nodiscard]] bool operator==(const Mesocycle&) const = default;
};

// Mirrors domain.proto Program.
struct Program {
  std::string id;
  std::string user_id;
  std::string name;
  std::string goal;
  ProgramStatus status{ProgramStatus::kUnspecified};
  std::int32_t history_window_x{0};
  TimestampMs created_at_epoch_ms{0};
  TimestampMs updated_at_epoch_ms{0};
  std::vector<WorkoutSplitDay> split_days;
  std::optional<Mesocycle> active_mesocycle;
  // Optimistic-lock version: 0 = not stored yet.
  std::int64_t version{0};

  [[nodiscard]] bool operator==(const Program&) const = default;
};

// Mirrors domain.proto ScheduleAdjustment.
struct ScheduleAdjustment {
  std::string id;
  std::string user_id;
  std::string mesocycle_id;
  std::string planned_split_day_id;
  std::string occurred_date;  // Calendar date in YYYY-MM-DD format.
  ScheduleAdjustmentKind kind{ScheduleAdjustmentKind::kUnspecified};
  ScheduleResolutionMode resolution_mode{ScheduleResolutionMode::kUnspecified};
  std::optional<std::string> replaced_muscle_group_id;
  std::optional<std::string> substitute_muscle_group_id;
  std::optional<std::string> reason;
  bool apply_to_future_proposal_flag{false};
  TimestampMs created_at_epoch_ms{0};

  [[nodiscard]] bool operator==(const ScheduleAdjustment&) const = default;
};

// Sentinel for MuscleGroupBalanceState::days_since_last_hit when never hit.
inline constexpr std::int32_t kNeverHitDays = -1;

// Mirrors domain.proto MuscleGroupBalanceState.
struct MuscleGroupBalanceState {
  std::string user_id;
  std::string muscle_group_id;
  std::int32_t rolling_7d_sessions{0};
  std::int32_t days_since_last_hit{kNeverHitDays};
  double rolling_7d_effective_sets{0.0};
  std::optional<double> rolling_7d_effective_load;
  MuscleGuardrailStatus guardrail_status{MuscleGuardrailStatus::kUnspecified};
  std::string guardrail_reason;

  [[nodiscard]] bool operator==(const MuscleGroupBalanceState&) const = default;
};

// Mirrors domain.proto FollowupClusterTarget.
struct FollowupClusterTarget {
  SetClusterType next_cluster_type{SetClusterType::kUnspecified};
  double target_weight_kg{0.0};
  std::int32_t target_reps{0};

  [[nodiscard]] bool operator==(const FollowupClusterTarget&) const = default;
};

// Mirrors domain.proto SetClusterEntry.
struct SetClusterEntry {
  std::int32_t cluster_index{0};
  SetClusterType cluster_type{SetClusterType::kUnspecified};
  double weight_kg{0.0};
  WeightUnit weight_unit{WeightUnit::kUnspecified};
  std::int32_t reps_completed{0};
  std::optional<double> rir;
  std::optional<std::int32_t> failure_rep_marker;
  std::optional<std::int32_t> predicted_failure_rep;
  std::optional<FollowupClusterTarget> followup_target;
  std::optional<std::int32_t> intra_cluster_rest_sec;

  [[nodiscard]] bool operator==(const SetClusterEntry&) const = default;
};

// Mirrors domain.proto PrescribedSetTarget.
struct PrescribedSetTarget {
  double target_weight_kg{0.0};
  std::int32_t target_reps{0};
  std::optional<double> target_rir;
  std::string policy_version;

  [[nodiscard]] bool operator==(const PrescribedSetTarget&) const = default;
};

// Mirrors domain.proto PerformedSet.
struct PerformedSet {
  std::string id;
  std::string performed_exercise_id;
  std::int32_t set_index{0};
  SetKind set_kind{SetKind::kUnspecified};
  std::optional<std::int32_t> rest_before_sec;
  std::optional<std::int32_t> set_duration_sec;
  std::optional<double> avg_rep_time_sec;
  std::optional<PrescribedSetTarget> prescribed_target_snapshot;
  std::vector<SetClusterEntry> clusters;

  [[nodiscard]] bool operator==(const PerformedSet&) const = default;
};

// Mirrors domain.proto PerformedExercise.
struct PerformedExercise {
  std::string id;
  std::string session_id;
  std::optional<std::string> program_slot_id;
  std::string planned_exercise_ref_id;
  std::string actual_exercise_ref_id;
  std::optional<std::string> swap_reason;
  std::optional<std::string> superset_group_id;
  std::int32_t execution_order{0};
  ExerciseStructuralType structural_type{ExerciseStructuralType::kUnspecified};
  std::optional<EquipmentSetupProfile> equipment_profile_snapshot;
  std::optional<std::int32_t> rep_target_established;
  std::optional<std::int32_t> total_rep_pool_target;
  bool timer_enabled{false};
  std::optional<JointFlag> joint_flag;
  std::optional<StimulusRating> stimulus_rating;
  std::vector<PerformedSet> sets;

  [[nodiscard]] bool operator==(const PerformedExercise&) const = default;
};

// Mirrors domain.proto WorkoutSession.
struct WorkoutSession {
  std::string id;
  std::string user_id;
  std::string mesocycle_id;
  std::string split_day_id;
  MesocyclePhase phase_tag{MesocyclePhase::kUnspecified};
  TimestampMs started_at_epoch_ms{0};
  std::optional<TimestampMs> completed_at_epoch_ms;
  std::string device_id;
  SessionSyncStatus sync_status{SessionSyncStatus::kUnspecified};
  std::optional<ReadinessTag> readiness_tag;
  std::vector<std::string> context_tags;
  std::vector<PerformedExercise> exercises;
  std::vector<SessionLogNote> notes;

  [[nodiscard]] bool operator==(const WorkoutSession&) const = default;
};

// Mirrors domain.proto Recommendation.
struct Recommendation {
  std::string id;
  std::string user_id;
  std::string program_id;
  std::optional<std::string> program_slot_id;
  RecommendationKind kind{RecommendationKind::kUnspecified};
  RecommendationStatus status{RecommendationStatus::kUnspecified};
  std::string title;
  std::string rationale;
  std::map<std::string, std::string> evidence;
  TimestampMs created_at_epoch_ms{0};
  std::optional<TimestampMs> resolved_at_epoch_ms;

  [[nodiscard]] bool operator==(const Recommendation&) const = default;
};

}  // namespace lift_lab::core

#endif  // LIFT_CORE_CORE_TYPES_HPP_
