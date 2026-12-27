#ifndef LIFT_CORE_VALIDATORS_HPP_
#define LIFT_CORE_VALIDATORS_HPP_

#include <cstddef>
#include <cstdint>
#include <map>
#include <string>

#include "lift_core/core_types.hpp"

namespace lift_lab::core {

// Authoring bounds, shared with the Program Builder UI.
inline constexpr std::int32_t kMaxHistoryWindow = 20;
inline constexpr std::int32_t kMaxTargetSets = 20;
inline constexpr std::int32_t kMaxTargetReps = 100;
inline constexpr std::int32_t kMaxTotalRepPool = 200;
inline constexpr std::int32_t kMaxPhaseWeeks = 52;
inline constexpr std::int32_t kMaxWarmupSets = 10;
inline constexpr std::int32_t kMaxWarmupReps = 50;
inline constexpr double kMaxWeightKg = 2000.0;
inline constexpr double kMaxLoadIncrementKg = 100.0;
inline constexpr std::size_t kMinSupersetSize = 2;

// Validates a canonical append-only MasterExercise definition.
[[nodiscard]] CoreResult<void> validate_master_exercise(const MasterExercise& exercise);

// Enforces that an existing MasterExercise cannot be destructively modified.
// Returns CoreErrorCode::kInvalidArgument if existing.id != candidate.id.
// Returns CoreErrorCode::kImmutableEntityViolation if candidate alters any
// immutable field of an existing MasterExercise with the same id.
[[nodiscard]] CoreResult<void> validate_master_exercise_append_only(
    const MasterExercise& existing, const MasterExercise& candidate);

// Validates a ProgramExerciseSlot, including benchmark eligibility and optional
// starting weight. When slot.is_benchmark == true, requires
// structural_type == ExerciseStructuralType::kStandard,
// exercise_is_benchmark_eligible == true, AND
// default_intensifier == IntensifierType::kNone.
[[nodiscard]] CoreResult<void> validate_program_exercise_slot(const ProgramExerciseSlot& slot,
                                                              bool exercise_is_benchmark_eligible);

// Validates a unified PerformedSet and its ordered SetClusterEntry sequence.
[[nodiscard]] CoreResult<void> validate_performed_set(
    const PerformedSet& set,
    ExerciseStructuralType structural_type = ExerciseStructuralType::kStandard);

// Validates a finished WorkoutSession before it enters the ledger and returns the
// first problem, with its field path. Parent IDs and user IDs of children may be
// empty (the store fills them in) or must match. sync_status is not checked.
[[nodiscard]] CoreResult<void> validate_workout_session(const WorkoutSession& session);

// Validates a ScheduleAdjustment (skipped day or muscle-group override).
[[nodiscard]] CoreResult<void> validate_schedule_adjustment(const ScheduleAdjustment& adjustment);

// Validates a full Program including its split days, exercise slots, superset
// groups, and optional active mesocycle. exercise_benchmark_eligibility maps
// exercise_ref_id -> is_benchmark_eligible (defaults to false).
[[nodiscard]] CoreResult<void> validate_program(
    const Program& program, const std::map<std::string, bool>& exercise_benchmark_eligibility = {});

}  // namespace lift_lab::core

#endif  // LIFT_CORE_VALIDATORS_HPP_
