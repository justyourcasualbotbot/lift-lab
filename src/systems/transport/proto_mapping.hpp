#ifndef LIFT_LAB_SYSTEMS_TRANSPORT_PROTO_MAPPING_HPP_
#define LIFT_LAB_SYSTEMS_TRANSPORT_PROTO_MAPPING_HPP_

#include <lift_core/core_types.hpp>

#include "common.pb.h"
#include "domain.pb.h"
#include "sync_api.pb.h"
#include "systems/session_sync/session_sync_types.hpp"

// lift_core <-> liftlab::v1. An unknown wire enum value maps to kUnspecified.
namespace lift_lab::transport {

// =============================================================================
// Enum Conversions (lift_lab::core <-> liftlab::v1)
// =============================================================================
[[nodiscard]] core::WeightUnit from_proto(liftlab::v1::WeightUnit val) noexcept;
[[nodiscard]] liftlab::v1::WeightUnit to_proto(core::WeightUnit val) noexcept;
[[nodiscard]] liftlab::v1::MuscleRegion to_proto(core::MuscleRegion val) noexcept;
[[nodiscard]] core::MovementPattern from_proto(liftlab::v1::MovementPattern val) noexcept;
[[nodiscard]] liftlab::v1::MovementPattern to_proto(core::MovementPattern val) noexcept;
[[nodiscard]] core::EquipmentCategory from_proto(liftlab::v1::EquipmentCategory val) noexcept;
[[nodiscard]] liftlab::v1::EquipmentCategory to_proto(core::EquipmentCategory val) noexcept;
[[nodiscard]] core::ProgramStatus from_proto(liftlab::v1::ProgramStatus val) noexcept;
[[nodiscard]] liftlab::v1::ProgramStatus to_proto(core::ProgramStatus val) noexcept;
[[nodiscard]] core::MesocyclePhase from_proto(liftlab::v1::MesocyclePhase val) noexcept;
[[nodiscard]] liftlab::v1::MesocyclePhase to_proto(core::MesocyclePhase val) noexcept;
[[nodiscard]] core::ExerciseStructuralType from_proto(
    liftlab::v1::ExerciseStructuralType val) noexcept;
[[nodiscard]] liftlab::v1::ExerciseStructuralType to_proto(
    core::ExerciseStructuralType val) noexcept;
[[nodiscard]] core::IntensifierType from_proto(liftlab::v1::IntensifierType val) noexcept;
[[nodiscard]] liftlab::v1::IntensifierType to_proto(core::IntensifierType val) noexcept;
[[nodiscard]] core::PinnedNoteStatus from_proto(liftlab::v1::PinnedNoteStatus val) noexcept;
[[nodiscard]] liftlab::v1::PinnedNoteStatus to_proto(core::PinnedNoteStatus val) noexcept;
[[nodiscard]] liftlab::v1::MuscleGuardrailStatus to_proto(core::MuscleGuardrailStatus val) noexcept;
// =============================================================================
// Domain Entity Conversions (lift_lab::core <-> liftlab::v1)
// =============================================================================
void to_proto(const core::MuscleGroup& src, liftlab::v1::MuscleGroup* dst);
[[nodiscard]] core::SecondaryMuscleWeight from_proto(const liftlab::v1::SecondaryMuscleWeight& src);
void to_proto(const core::SecondaryMuscleWeight& src, liftlab::v1::SecondaryMuscleWeight* dst);
[[nodiscard]] core::MasterExercise from_proto(const liftlab::v1::MasterExercise& src);
void to_proto(const core::MasterExercise& src, liftlab::v1::MasterExercise* dst);
[[nodiscard]] core::UserExerciseOverlay from_proto(const liftlab::v1::UserExerciseOverlay& src);
void to_proto(const core::UserExerciseOverlay& src, liftlab::v1::UserExerciseOverlay* dst);
[[nodiscard]] core::EquipmentSetupAttributes from_proto(
    const liftlab::v1::EquipmentSetupAttributes& src);
void to_proto(const core::EquipmentSetupAttributes& src,
              liftlab::v1::EquipmentSetupAttributes* dst);
[[nodiscard]] core::EquipmentSetupProfile from_proto(const liftlab::v1::EquipmentSetupProfile& src);
void to_proto(const core::EquipmentSetupProfile& src, liftlab::v1::EquipmentSetupProfile* dst);
[[nodiscard]] core::PinnedNote from_proto(const liftlab::v1::PinnedNote& src);
void to_proto(const core::PinnedNote& src, liftlab::v1::PinnedNote* dst);
[[nodiscard]] core::PhaseWeekPlan from_proto(const liftlab::v1::PhaseWeekPlan& src) noexcept;
void to_proto(const core::PhaseWeekPlan& src, liftlab::v1::PhaseWeekPlan* dst);
[[nodiscard]] core::PlannedWarmupSet from_proto(const liftlab::v1::PlannedWarmupSet& src) noexcept;
void to_proto(const core::PlannedWarmupSet& src, liftlab::v1::PlannedWarmupSet* dst);
[[nodiscard]] core::TargetRepSpec from_proto(const liftlab::v1::TargetRepSpec& src) noexcept;
void to_proto(const core::TargetRepSpec& src, liftlab::v1::TargetRepSpec* dst);
[[nodiscard]] core::ProgramExerciseSlot from_proto(const liftlab::v1::ProgramExerciseSlot& src);
void to_proto(const core::ProgramExerciseSlot& src, liftlab::v1::ProgramExerciseSlot* dst);
[[nodiscard]] core::WorkoutSplitDay from_proto(const liftlab::v1::WorkoutSplitDay& src);
void to_proto(const core::WorkoutSplitDay& src, liftlab::v1::WorkoutSplitDay* dst);
[[nodiscard]] core::Mesocycle from_proto(const liftlab::v1::Mesocycle& src);
void to_proto(const core::Mesocycle& src, liftlab::v1::Mesocycle* dst);
[[nodiscard]] core::Program from_proto(const liftlab::v1::Program& src);
void to_proto(const core::Program& src, liftlab::v1::Program* dst);
void to_proto(const core::MuscleGroupBalanceState& src, liftlab::v1::MuscleGroupBalanceState* dst);

// =============================================================================
// Workout Ledger and Hydration Conversions
// =============================================================================
[[nodiscard]] core::SetKind from_proto(liftlab::v1::SetKind val) noexcept;
[[nodiscard]] liftlab::v1::SetKind to_proto(core::SetKind val) noexcept;
[[nodiscard]] core::SetClusterType from_proto(liftlab::v1::SetClusterType val) noexcept;
[[nodiscard]] liftlab::v1::SetClusterType to_proto(core::SetClusterType val) noexcept;
[[nodiscard]] core::ScheduleAdjustmentKind from_proto(
    liftlab::v1::ScheduleAdjustmentKind val) noexcept;
[[nodiscard]] liftlab::v1::ScheduleAdjustmentKind to_proto(
    core::ScheduleAdjustmentKind val) noexcept;
[[nodiscard]] core::ScheduleResolutionMode from_proto(
    liftlab::v1::ScheduleResolutionMode val) noexcept;
[[nodiscard]] liftlab::v1::ScheduleResolutionMode to_proto(
    core::ScheduleResolutionMode val) noexcept;
[[nodiscard]] core::SessionSyncStatus from_proto(liftlab::v1::SessionSyncStatus val) noexcept;
[[nodiscard]] liftlab::v1::SessionSyncStatus to_proto(core::SessionSyncStatus val) noexcept;
[[nodiscard]] core::ReadinessTag from_proto(liftlab::v1::ReadinessTag val) noexcept;
[[nodiscard]] liftlab::v1::ReadinessTag to_proto(core::ReadinessTag val) noexcept;
[[nodiscard]] core::JointFlag from_proto(liftlab::v1::JointFlag val) noexcept;
[[nodiscard]] liftlab::v1::JointFlag to_proto(core::JointFlag val) noexcept;
[[nodiscard]] core::StimulusRating from_proto(liftlab::v1::StimulusRating val) noexcept;
[[nodiscard]] liftlab::v1::StimulusRating to_proto(core::StimulusRating val) noexcept;

[[nodiscard]] core::FollowupClusterTarget from_proto(
    const liftlab::v1::FollowupClusterTarget& src) noexcept;
void to_proto(const core::FollowupClusterTarget& src, liftlab::v1::FollowupClusterTarget* dst);
[[nodiscard]] core::SetClusterEntry from_proto(const liftlab::v1::SetClusterEntry& src);
void to_proto(const core::SetClusterEntry& src, liftlab::v1::SetClusterEntry* dst);
[[nodiscard]] core::PrescribedSetTarget from_proto(const liftlab::v1::PrescribedSetTarget& src);
void to_proto(const core::PrescribedSetTarget& src, liftlab::v1::PrescribedSetTarget* dst);
[[nodiscard]] core::PerformedSet from_proto(const liftlab::v1::PerformedSet& src);
void to_proto(const core::PerformedSet& src, liftlab::v1::PerformedSet* dst);
[[nodiscard]] core::PerformedExercise from_proto(const liftlab::v1::PerformedExercise& src);
void to_proto(const core::PerformedExercise& src, liftlab::v1::PerformedExercise* dst);
[[nodiscard]] core::SessionLogNote from_proto(const liftlab::v1::SessionLogNote& src);
void to_proto(const core::SessionLogNote& src, liftlab::v1::SessionLogNote* dst);
[[nodiscard]] core::WorkoutSession from_proto(const liftlab::v1::WorkoutSession& src);
[[nodiscard]] core::ScheduleAdjustment from_proto(const liftlab::v1::ScheduleAdjustment& src);
void to_proto(const session_sync::HydrationBundleReply& src, liftlab::v1::HydrationBundle* dst);

}  // namespace lift_lab::transport

#endif  // LIFT_LAB_SYSTEMS_TRANSPORT_PROTO_MAPPING_HPP_
