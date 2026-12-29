#ifndef LIFT_CORE_BALANCE_HPP_
#define LIFT_CORE_BALANCE_HPP_

#include <cstdint>
#include <map>
#include <string>
#include <vector>

#include "lift_core/core_types.hpp"

namespace lift_lab::core {

inline constexpr std::int64_t kMsPerHour = 3'600'000LL;
inline constexpr std::int64_t kMsPerDay = 86'400'000LL;
inline constexpr std::int32_t kRollingWindowDays = 7;
inline constexpr std::int64_t kRollingWindowMs =
    static_cast<std::int64_t>(kRollingWindowDays) * kMsPerDay;

inline constexpr double kPrimaryEffectiveSetWeight = 1.0;
inline constexpr std::int32_t kDefaultMinFreqPerWeek = 2;
inline constexpr std::int32_t kDefaultMaxFreqPerWeek = 4;
inline constexpr std::int32_t kDefaultRecoveryHours = 48;
inline constexpr double kDefaultMinEffectiveSetsPerWeek = 6.0;
inline constexpr double kDefaultMaxEffectiveSetsPerWeek = 20.0;
inline constexpr double kDefaultApproachingLimitRatio = 0.85;

struct BalanceGuardrailThresholds {
  std::int32_t min_freq_per_week{kDefaultMinFreqPerWeek};
  std::int32_t max_freq_per_week{kDefaultMaxFreqPerWeek};
  std::int32_t recovery_hours{kDefaultRecoveryHours};
  double min_effective_sets_per_week{kDefaultMinEffectiveSetsPerWeek};
  double max_effective_sets_per_week{kDefaultMaxEffectiveSetsPerWeek};
  double approaching_limit_ratio{kDefaultApproachingLimitRatio};

  [[nodiscard]] bool operator==(const BalanceGuardrailThresholds&) const = default;
};

struct ExerciseMuscleAttribution {
  std::string primary_muscle_group_id;
  std::vector<SecondaryMuscleWeight> secondary_muscles;

  [[nodiscard]] bool operator==(const ExerciseMuscleAttribution&) const = default;
};

[[nodiscard]] ExerciseMuscleAttribution make_exercise_attribution(const MasterExercise& exercise);

// Effective attribution per exercise_ref_id: each master exercise, then the
// overlays on top. Pass one user's overlays, archived ones included.
[[nodiscard]] std::map<std::string, ExerciseMuscleAttribution> make_effective_attributions(
    const std::vector<MasterExercise>& master_exercises,
    const std::vector<UserExerciseOverlay>& overlays);

struct MuscleGroupBalanceInput {
  std::string user_id;
  TimestampMs as_of_epoch_ms{0};
  std::vector<MuscleGroup> muscle_groups;
  std::map<std::string, ExerciseMuscleAttribution> exercise_attributions;
  BalanceGuardrailThresholds default_thresholds{};
  std::map<std::string, BalanceGuardrailThresholds> thresholds_by_muscle_group;
};

// Computes rolling 7-day muscle-group frequency, days_since_last_hit (-1 when
// never hit), effective sets (1.0 primary, secondary.volume_weight secondary,
// 0.0 warmup or missed lift), rolling_7d_effective_load (std::nullopt in Phases 1-3), and
// guardrail status/reason.
[[nodiscard]] CoreResult<std::vector<MuscleGroupBalanceState>> compute_rolling_7d_balance(
    const MuscleGroupBalanceInput& input, const std::vector<WorkoutSession>& sessions);

// Computes projected weekly muscle-group frequency, effective sets, and
// guardrail status over a planned Program's split days (Desktop Program Builder
// live preview). Always sets days_since_last_hit = kNeverHitDays (-1) because a
// static weekly plan has no session timestamps.
[[nodiscard]] CoreResult<std::vector<MuscleGroupBalanceState>> compute_planned_program_balance(
    const MuscleGroupBalanceInput& input, const Program& program);

}  // namespace lift_lab::core

#endif  // LIFT_CORE_BALANCE_HPP_
