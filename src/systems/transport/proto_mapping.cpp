#include "systems/transport/proto_mapping.hpp"

#include <cstddef>
#include <cstdint>
#include <variant>

namespace lift_lab::transport {

namespace pb = liftlab::v1;

// =============================================================================
// Enum Conversions (lift_lab::core <-> liftlab::v1)
// =============================================================================

[[nodiscard]] core::WeightUnit from_proto(pb::WeightUnit val) noexcept {
  switch (val) {
    case pb::WEIGHT_UNIT_KG:
      return core::WeightUnit::kKg;
    case pb::WEIGHT_UNIT_LB:
      return core::WeightUnit::kLb;
    case pb::WEIGHT_UNIT_UNSPECIFIED:
    default:
      return core::WeightUnit::kUnspecified;
  }
}

[[nodiscard]] pb::WeightUnit to_proto(core::WeightUnit val) noexcept {
  switch (val) {
    case core::WeightUnit::kUnspecified:
      return pb::WEIGHT_UNIT_UNSPECIFIED;
    case core::WeightUnit::kKg:
      return pb::WEIGHT_UNIT_KG;
    case core::WeightUnit::kLb:
      return pb::WEIGHT_UNIT_LB;
  }
  return pb::WEIGHT_UNIT_UNSPECIFIED;
}

[[nodiscard]] pb::MuscleRegion to_proto(core::MuscleRegion val) noexcept {
  switch (val) {
    case core::MuscleRegion::kUnspecified:
      return pb::MUSCLE_REGION_UNSPECIFIED;
    case core::MuscleRegion::kUpperPush:
      return pb::MUSCLE_REGION_UPPER_PUSH;
    case core::MuscleRegion::kUpperPull:
      return pb::MUSCLE_REGION_UPPER_PULL;
    case core::MuscleRegion::kLowerQuad:
      return pb::MUSCLE_REGION_LOWER_QUAD;
    case core::MuscleRegion::kLowerHinge:
      return pb::MUSCLE_REGION_LOWER_HINGE;
    case core::MuscleRegion::kCore:
      return pb::MUSCLE_REGION_CORE;
    case core::MuscleRegion::kArms:
      return pb::MUSCLE_REGION_ARMS;
    case core::MuscleRegion::kCalvesForearms:
      return pb::MUSCLE_REGION_CALVES_FOREARMS;
    case core::MuscleRegion::kFullBody:
      return pb::MUSCLE_REGION_FULL_BODY;
  }
  return pb::MUSCLE_REGION_UNSPECIFIED;
}

[[nodiscard]] core::MovementPattern from_proto(pb::MovementPattern val) noexcept {
  switch (val) {
    case pb::MOVEMENT_PATTERN_HORIZONTAL_PUSH:
      return core::MovementPattern::kHorizontalPush;
    case pb::MOVEMENT_PATTERN_VERTICAL_PUSH:
      return core::MovementPattern::kVerticalPush;
    case pb::MOVEMENT_PATTERN_HORIZONTAL_PULL:
      return core::MovementPattern::kHorizontalPull;
    case pb::MOVEMENT_PATTERN_VERTICAL_PULL:
      return core::MovementPattern::kVerticalPull;
    case pb::MOVEMENT_PATTERN_SQUAT:
      return core::MovementPattern::kSquat;
    case pb::MOVEMENT_PATTERN_HINGE:
      return core::MovementPattern::kHinge;
    case pb::MOVEMENT_PATTERN_LUNGE:
      return core::MovementPattern::kLunge;
    case pb::MOVEMENT_PATTERN_ISOLATION:
      return core::MovementPattern::kIsolation;
    case pb::MOVEMENT_PATTERN_CARRY:
      return core::MovementPattern::kCarry;
    case pb::MOVEMENT_PATTERN_CORE:
      return core::MovementPattern::kCore;
    case pb::MOVEMENT_PATTERN_UNSPECIFIED:
    default:
      return core::MovementPattern::kUnspecified;
  }
}

[[nodiscard]] pb::MovementPattern to_proto(core::MovementPattern val) noexcept {
  switch (val) {
    case core::MovementPattern::kUnspecified:
      return pb::MOVEMENT_PATTERN_UNSPECIFIED;
    case core::MovementPattern::kHorizontalPush:
      return pb::MOVEMENT_PATTERN_HORIZONTAL_PUSH;
    case core::MovementPattern::kVerticalPush:
      return pb::MOVEMENT_PATTERN_VERTICAL_PUSH;
    case core::MovementPattern::kHorizontalPull:
      return pb::MOVEMENT_PATTERN_HORIZONTAL_PULL;
    case core::MovementPattern::kVerticalPull:
      return pb::MOVEMENT_PATTERN_VERTICAL_PULL;
    case core::MovementPattern::kSquat:
      return pb::MOVEMENT_PATTERN_SQUAT;
    case core::MovementPattern::kHinge:
      return pb::MOVEMENT_PATTERN_HINGE;
    case core::MovementPattern::kLunge:
      return pb::MOVEMENT_PATTERN_LUNGE;
    case core::MovementPattern::kIsolation:
      return pb::MOVEMENT_PATTERN_ISOLATION;
    case core::MovementPattern::kCarry:
      return pb::MOVEMENT_PATTERN_CARRY;
    case core::MovementPattern::kCore:
      return pb::MOVEMENT_PATTERN_CORE;
  }
  return pb::MOVEMENT_PATTERN_UNSPECIFIED;
}

[[nodiscard]] core::EquipmentCategory from_proto(pb::EquipmentCategory val) noexcept {
  switch (val) {
    case pb::EQUIPMENT_CATEGORY_BARBELL:
      return core::EquipmentCategory::kBarbell;
    case pb::EQUIPMENT_CATEGORY_DUMBBELL:
      return core::EquipmentCategory::kDumbbell;
    case pb::EQUIPMENT_CATEGORY_CABLE:
      return core::EquipmentCategory::kCable;
    case pb::EQUIPMENT_CATEGORY_MACHINE:
      return core::EquipmentCategory::kMachine;
    case pb::EQUIPMENT_CATEGORY_BODYWEIGHT:
      return core::EquipmentCategory::kBodyweight;
    case pb::EQUIPMENT_CATEGORY_SMITH_MACHINE:
      return core::EquipmentCategory::kSmithMachine;
    case pb::EQUIPMENT_CATEGORY_KETTLEBELL:
      return core::EquipmentCategory::kKettlebell;
    case pb::EQUIPMENT_CATEGORY_BAND:
      return core::EquipmentCategory::kBand;
    case pb::EQUIPMENT_CATEGORY_SPECIALTY:
      return core::EquipmentCategory::kSpecialty;
    case pb::EQUIPMENT_CATEGORY_UNSPECIFIED:
    default:
      return core::EquipmentCategory::kUnspecified;
  }
}

[[nodiscard]] pb::EquipmentCategory to_proto(core::EquipmentCategory val) noexcept {
  switch (val) {
    case core::EquipmentCategory::kUnspecified:
      return pb::EQUIPMENT_CATEGORY_UNSPECIFIED;
    case core::EquipmentCategory::kBarbell:
      return pb::EQUIPMENT_CATEGORY_BARBELL;
    case core::EquipmentCategory::kDumbbell:
      return pb::EQUIPMENT_CATEGORY_DUMBBELL;
    case core::EquipmentCategory::kCable:
      return pb::EQUIPMENT_CATEGORY_CABLE;
    case core::EquipmentCategory::kMachine:
      return pb::EQUIPMENT_CATEGORY_MACHINE;
    case core::EquipmentCategory::kBodyweight:
      return pb::EQUIPMENT_CATEGORY_BODYWEIGHT;
    case core::EquipmentCategory::kSmithMachine:
      return pb::EQUIPMENT_CATEGORY_SMITH_MACHINE;
    case core::EquipmentCategory::kKettlebell:
      return pb::EQUIPMENT_CATEGORY_KETTLEBELL;
    case core::EquipmentCategory::kBand:
      return pb::EQUIPMENT_CATEGORY_BAND;
    case core::EquipmentCategory::kSpecialty:
      return pb::EQUIPMENT_CATEGORY_SPECIALTY;
  }
  return pb::EQUIPMENT_CATEGORY_UNSPECIFIED;
}

[[nodiscard]] core::ProgramStatus from_proto(pb::ProgramStatus val) noexcept {
  switch (val) {
    case pb::PROGRAM_STATUS_DRAFT:
      return core::ProgramStatus::kDraft;
    case pb::PROGRAM_STATUS_ACTIVE:
      return core::ProgramStatus::kActive;
    case pb::PROGRAM_STATUS_COMPLETED:
      return core::ProgramStatus::kCompleted;
    case pb::PROGRAM_STATUS_ARCHIVED:
      return core::ProgramStatus::kArchived;
    case pb::PROGRAM_STATUS_UNSPECIFIED:
    default:
      return core::ProgramStatus::kUnspecified;
  }
}

[[nodiscard]] pb::ProgramStatus to_proto(core::ProgramStatus val) noexcept {
  switch (val) {
    case core::ProgramStatus::kUnspecified:
      return pb::PROGRAM_STATUS_UNSPECIFIED;
    case core::ProgramStatus::kDraft:
      return pb::PROGRAM_STATUS_DRAFT;
    case core::ProgramStatus::kActive:
      return pb::PROGRAM_STATUS_ACTIVE;
    case core::ProgramStatus::kCompleted:
      return pb::PROGRAM_STATUS_COMPLETED;
    case core::ProgramStatus::kArchived:
      return pb::PROGRAM_STATUS_ARCHIVED;
  }
  return pb::PROGRAM_STATUS_UNSPECIFIED;
}

[[nodiscard]] core::MesocyclePhase from_proto(pb::MesocyclePhase val) noexcept {
  switch (val) {
    case pb::MESOCYCLE_PHASE_INITIAL:
      return core::MesocyclePhase::kInitial;
    case pb::MESOCYCLE_PHASE_INTENSE:
      return core::MesocyclePhase::kIntense;
    case pb::MESOCYCLE_PHASE_DELOAD:
      return core::MesocyclePhase::kDeload;
    case pb::MESOCYCLE_PHASE_BENCHMARK:
      return core::MesocyclePhase::kBenchmark;
    case pb::MESOCYCLE_PHASE_UNSPECIFIED:
    default:
      return core::MesocyclePhase::kUnspecified;
  }
}

[[nodiscard]] pb::MesocyclePhase to_proto(core::MesocyclePhase val) noexcept {
  switch (val) {
    case core::MesocyclePhase::kUnspecified:
      return pb::MESOCYCLE_PHASE_UNSPECIFIED;
    case core::MesocyclePhase::kInitial:
      return pb::MESOCYCLE_PHASE_INITIAL;
    case core::MesocyclePhase::kIntense:
      return pb::MESOCYCLE_PHASE_INTENSE;
    case core::MesocyclePhase::kDeload:
      return pb::MESOCYCLE_PHASE_DELOAD;
    case core::MesocyclePhase::kBenchmark:
      return pb::MESOCYCLE_PHASE_BENCHMARK;
  }
  return pb::MESOCYCLE_PHASE_UNSPECIFIED;
}

[[nodiscard]] core::ExerciseStructuralType from_proto(pb::ExerciseStructuralType val) noexcept {
  switch (val) {
    case pb::EXERCISE_STRUCTURAL_TYPE_STANDARD:
      return core::ExerciseStructuralType::kStandard;
    case pb::EXERCISE_STRUCTURAL_TYPE_GIANT_SET:
      return core::ExerciseStructuralType::kGiantSet;
    case pb::EXERCISE_STRUCTURAL_TYPE_MYOREP_MATCH:
      return core::ExerciseStructuralType::kMyorepMatch;
    case pb::EXERCISE_STRUCTURAL_TYPE_SUPERSET:
      return core::ExerciseStructuralType::kSuperset;
    case pb::EXERCISE_STRUCTURAL_TYPE_UNSPECIFIED:
    default:
      return core::ExerciseStructuralType::kUnspecified;
  }
}

[[nodiscard]] pb::ExerciseStructuralType to_proto(core::ExerciseStructuralType val) noexcept {
  switch (val) {
    case core::ExerciseStructuralType::kUnspecified:
      return pb::EXERCISE_STRUCTURAL_TYPE_UNSPECIFIED;
    case core::ExerciseStructuralType::kStandard:
      return pb::EXERCISE_STRUCTURAL_TYPE_STANDARD;
    case core::ExerciseStructuralType::kGiantSet:
      return pb::EXERCISE_STRUCTURAL_TYPE_GIANT_SET;
    case core::ExerciseStructuralType::kMyorepMatch:
      return pb::EXERCISE_STRUCTURAL_TYPE_MYOREP_MATCH;
    case core::ExerciseStructuralType::kSuperset:
      return pb::EXERCISE_STRUCTURAL_TYPE_SUPERSET;
  }
  return pb::EXERCISE_STRUCTURAL_TYPE_UNSPECIFIED;
}

[[nodiscard]] core::IntensifierType from_proto(pb::IntensifierType val) noexcept {
  switch (val) {
    case pb::INTENSIFIER_TYPE_NONE:
      return core::IntensifierType::kNone;
    case pb::INTENSIFIER_TYPE_DROPSET:
      return core::IntensifierType::kDropset;
    case pb::INTENSIFIER_TYPE_MYOREP:
      return core::IntensifierType::kMyorep;
    case pb::INTENSIFIER_TYPE_LONG_LENGTH_PARTIALS:
      return core::IntensifierType::kLongLengthPartials;
    case pb::INTENSIFIER_TYPE_UNSPECIFIED:
    default:
      return core::IntensifierType::kUnspecified;
  }
}

[[nodiscard]] pb::IntensifierType to_proto(core::IntensifierType val) noexcept {
  switch (val) {
    case core::IntensifierType::kUnspecified:
      return pb::INTENSIFIER_TYPE_UNSPECIFIED;
    case core::IntensifierType::kNone:
      return pb::INTENSIFIER_TYPE_NONE;
    case core::IntensifierType::kDropset:
      return pb::INTENSIFIER_TYPE_DROPSET;
    case core::IntensifierType::kMyorep:
      return pb::INTENSIFIER_TYPE_MYOREP;
    case core::IntensifierType::kLongLengthPartials:
      return pb::INTENSIFIER_TYPE_LONG_LENGTH_PARTIALS;
  }
  return pb::INTENSIFIER_TYPE_UNSPECIFIED;
}

[[nodiscard]] core::PinnedNoteStatus from_proto(pb::PinnedNoteStatus val) noexcept {
  switch (val) {
    case pb::PINNED_NOTE_STATUS_ACTIVE:
      return core::PinnedNoteStatus::kActive;
    case pb::PINNED_NOTE_STATUS_DISMISSED:
      return core::PinnedNoteStatus::kDismissed;
    case pb::PINNED_NOTE_STATUS_UNSPECIFIED:
    default:
      return core::PinnedNoteStatus::kUnspecified;
  }
}

[[nodiscard]] pb::PinnedNoteStatus to_proto(core::PinnedNoteStatus val) noexcept {
  switch (val) {
    case core::PinnedNoteStatus::kUnspecified:
      return pb::PINNED_NOTE_STATUS_UNSPECIFIED;
    case core::PinnedNoteStatus::kActive:
      return pb::PINNED_NOTE_STATUS_ACTIVE;
    case core::PinnedNoteStatus::kDismissed:
      return pb::PINNED_NOTE_STATUS_DISMISSED;
  }
  return pb::PINNED_NOTE_STATUS_UNSPECIFIED;
}

[[nodiscard]] pb::MuscleGuardrailStatus to_proto(core::MuscleGuardrailStatus val) noexcept {
  switch (val) {
    case core::MuscleGuardrailStatus::kUnspecified:
      return pb::MUSCLE_GUARDRAIL_STATUS_UNSPECIFIED;
    case core::MuscleGuardrailStatus::kUnderTrained:
      return pb::MUSCLE_GUARDRAIL_STATUS_UNDER_TRAINED;
    case core::MuscleGuardrailStatus::kOptimal:
      return pb::MUSCLE_GUARDRAIL_STATUS_OPTIMAL;
    case core::MuscleGuardrailStatus::kApproachingLimit:
      return pb::MUSCLE_GUARDRAIL_STATUS_APPROACHING_LIMIT;
    case core::MuscleGuardrailStatus::kOverTrained:
      return pb::MUSCLE_GUARDRAIL_STATUS_OVER_TRAINED;
  }
  return pb::MUSCLE_GUARDRAIL_STATUS_UNSPECIFIED;
}

// =============================================================================
// Domain Entity Conversions (lift_lab::core <-> liftlab::v1)
// =============================================================================

void to_proto(const core::MuscleGroup& src, pb::MuscleGroup* dst) {
  dst->set_id(src.id);
  dst->set_name(src.name);
  dst->set_region(to_proto(src.region));
  dst->set_default_recovery_hours(src.default_recovery_hours);
  dst->set_default_min_freq_per_week(src.default_min_freq_per_week);
  dst->set_default_max_freq_per_week(src.default_max_freq_per_week);
}

[[nodiscard]] core::SecondaryMuscleWeight from_proto(const pb::SecondaryMuscleWeight& src) {
  return core::SecondaryMuscleWeight{
      .muscle_group_id = src.muscle_group_id(),
      .volume_weight = src.volume_weight(),
  };
}

void to_proto(const core::SecondaryMuscleWeight& src, pb::SecondaryMuscleWeight* dst) {
  dst->set_muscle_group_id(src.muscle_group_id);
  dst->set_volume_weight(src.volume_weight);
}

[[nodiscard]] core::MasterExercise from_proto(const pb::MasterExercise& src) {
  core::MasterExercise out;
  out.id = src.id();
  out.canonical_name = src.canonical_name();
  out.movement_pattern = from_proto(src.movement_pattern());
  out.equipment_category = from_proto(src.equipment_category());
  out.primary_muscle_group_id = src.primary_muscle_group_id();
  out.secondary_muscles.reserve(static_cast<std::size_t>(src.secondary_muscles_size()));
  for (const auto& sm : src.secondary_muscles()) {
    out.secondary_muscles.push_back(from_proto(sm));
  }
  out.is_benchmark_eligible = src.is_benchmark_eligible();
  out.biomechanical_profile = src.biomechanical_profile();
  if (src.has_created_at()) {
    out.created_at_epoch_ms = src.created_at().epoch_ms();
  }
  return out;
}

void to_proto(const core::MasterExercise& src, pb::MasterExercise* dst) {
  dst->set_id(src.id);
  dst->set_canonical_name(src.canonical_name);
  dst->set_movement_pattern(to_proto(src.movement_pattern));
  dst->set_equipment_category(to_proto(src.equipment_category));
  dst->set_primary_muscle_group_id(src.primary_muscle_group_id);
  for (const auto& sm : src.secondary_muscles) {
    to_proto(sm, dst->add_secondary_muscles());
  }
  dst->set_is_benchmark_eligible(src.is_benchmark_eligible);
  dst->set_biomechanical_profile(src.biomechanical_profile);
  dst->mutable_created_at()->set_epoch_ms(src.created_at_epoch_ms);
}

[[nodiscard]] core::UserExerciseOverlay from_proto(const pb::UserExerciseOverlay& src) {
  core::UserExerciseOverlay out;
  out.exercise_ref_id = src.exercise_ref_id();
  out.user_id = src.user_id();
  if (src.has_master_exercise_id()) {
    out.master_exercise_id = src.master_exercise_id();
  }
  out.is_custom = src.is_custom();
  if (src.has_custom_name()) {
    out.custom_name = src.custom_name();
  }
  if (src.has_custom_primary_muscle_id()) {
    out.custom_primary_muscle_id = src.custom_primary_muscle_id();
  }
  out.custom_secondary_muscles.reserve(
      static_cast<std::size_t>(src.custom_secondary_muscles_size()));
  for (const auto& sm : src.custom_secondary_muscles()) {
    out.custom_secondary_muscles.push_back(from_proto(sm));
  }
  if (src.has_is_benchmark_eligible_override()) {
    out.is_benchmark_eligible_override = src.is_benchmark_eligible_override();
  }
  out.is_archived = src.is_archived();
  if (src.has_updated_at()) {
    out.updated_at_epoch_ms = src.updated_at().epoch_ms();
  }
  out.version = src.version();
  return out;
}

void to_proto(const core::UserExerciseOverlay& src, pb::UserExerciseOverlay* dst) {
  dst->set_exercise_ref_id(src.exercise_ref_id);
  dst->set_user_id(src.user_id);
  if (src.master_exercise_id.has_value()) {
    dst->set_master_exercise_id(*src.master_exercise_id);
  }
  dst->set_is_custom(src.is_custom);
  if (src.custom_name.has_value()) {
    dst->set_custom_name(*src.custom_name);
  }
  if (src.custom_primary_muscle_id.has_value()) {
    dst->set_custom_primary_muscle_id(*src.custom_primary_muscle_id);
  }
  for (const auto& sm : src.custom_secondary_muscles) {
    to_proto(sm, dst->add_custom_secondary_muscles());
  }
  if (src.is_benchmark_eligible_override.has_value()) {
    dst->set_is_benchmark_eligible_override(*src.is_benchmark_eligible_override);
  }
  dst->set_is_archived(src.is_archived);
  dst->mutable_updated_at()->set_epoch_ms(src.updated_at_epoch_ms);
  dst->set_version(src.version);
}

[[nodiscard]] core::EquipmentSetupAttributes from_proto(const pb::EquipmentSetupAttributes& src) {
  core::EquipmentSetupAttributes out;
  if (src.has_bench_angle_deg()) {
    out.bench_angle_deg = src.bench_angle_deg();
  }
  if (src.has_j_hook_height()) {
    out.j_hook_height = src.j_hook_height();
  }
  if (src.has_safety_pin_slot()) {
    out.safety_pin_slot = src.safety_pin_slot();
  }
  if (src.has_cable_pulley_height()) {
    out.cable_pulley_height = src.cable_pulley_height();
  }
  if (src.has_seat_slot()) {
    out.seat_slot = src.seat_slot();
  }
  if (src.has_attachment()) {
    out.attachment = src.attachment();
  }
  if (src.has_grip_width()) {
    out.grip_width = src.grip_width();
  }
  for (const auto& [k, v] : src.custom_kv()) {
    out.custom_kv.emplace(k, v);
  }
  return out;
}

void to_proto(const core::EquipmentSetupAttributes& src, pb::EquipmentSetupAttributes* dst) {
  if (src.bench_angle_deg.has_value()) {
    dst->set_bench_angle_deg(*src.bench_angle_deg);
  }
  if (src.j_hook_height.has_value()) {
    dst->set_j_hook_height(*src.j_hook_height);
  }
  if (src.safety_pin_slot.has_value()) {
    dst->set_safety_pin_slot(*src.safety_pin_slot);
  }
  if (src.cable_pulley_height.has_value()) {
    dst->set_cable_pulley_height(*src.cable_pulley_height);
  }
  if (src.seat_slot.has_value()) {
    dst->set_seat_slot(*src.seat_slot);
  }
  if (src.attachment.has_value()) {
    dst->set_attachment(*src.attachment);
  }
  if (src.grip_width.has_value()) {
    dst->set_grip_width(*src.grip_width);
  }
  for (const auto& [k, v] : src.custom_kv) {
    (*dst->mutable_custom_kv())[k] = v;
  }
}

[[nodiscard]] core::EquipmentSetupProfile from_proto(const pb::EquipmentSetupProfile& src) {
  core::EquipmentSetupProfile out;
  out.id = src.id();
  out.user_id = src.user_id();
  out.exercise_ref_id = src.exercise_ref_id();
  out.profile_name = src.profile_name();
  out.is_default = src.is_default();
  if (src.has_attributes()) {
    out.attributes = from_proto(src.attributes());
  }
  out.load_increment_kg = src.load_increment_kg();
  if (src.has_updated_at()) {
    out.updated_at_epoch_ms = src.updated_at().epoch_ms();
  }
  out.version = src.version();
  return out;
}

void to_proto(const core::EquipmentSetupProfile& src, pb::EquipmentSetupProfile* dst) {
  dst->set_id(src.id);
  dst->set_user_id(src.user_id);
  dst->set_exercise_ref_id(src.exercise_ref_id);
  dst->set_profile_name(src.profile_name);
  dst->set_is_default(src.is_default);
  to_proto(src.attributes, dst->mutable_attributes());
  dst->set_load_increment_kg(src.load_increment_kg);
  dst->mutable_updated_at()->set_epoch_ms(src.updated_at_epoch_ms);
  dst->set_version(src.version);
}

[[nodiscard]] core::PinnedNote from_proto(const pb::PinnedNote& src) {
  core::PinnedNote out;
  out.id = src.id();
  out.user_id = src.user_id();
  out.exercise_ref_id = src.exercise_ref_id();
  if (src.has_program_id()) {
    out.program_id = src.program_id();
  }
  out.content = src.content();
  out.status = from_proto(src.status());
  if (src.has_updated_at()) {
    out.updated_at_epoch_ms = src.updated_at().epoch_ms();
  }
  out.version = src.version();
  return out;
}

void to_proto(const core::PinnedNote& src, pb::PinnedNote* dst) {
  dst->set_id(src.id);
  dst->set_user_id(src.user_id);
  dst->set_exercise_ref_id(src.exercise_ref_id);
  if (src.program_id.has_value()) {
    dst->set_program_id(*src.program_id);
  }
  dst->set_content(src.content);
  dst->set_status(to_proto(src.status));
  dst->mutable_updated_at()->set_epoch_ms(src.updated_at_epoch_ms);
  dst->set_version(src.version);
}

[[nodiscard]] core::PhaseWeekPlan from_proto(const pb::PhaseWeekPlan& src) noexcept {
  return core::PhaseWeekPlan{
      .initial_weeks = src.initial_weeks(),
      .intense_weeks = src.intense_weeks(),
      .deload_weeks = src.deload_weeks(),
      .benchmark_weeks = src.benchmark_weeks(),
  };
}

void to_proto(const core::PhaseWeekPlan& src, pb::PhaseWeekPlan* dst) {
  dst->set_initial_weeks(src.initial_weeks);
  dst->set_intense_weeks(src.intense_weeks);
  dst->set_deload_weeks(src.deload_weeks);
  dst->set_benchmark_weeks(src.benchmark_weeks);
}

[[nodiscard]] core::PlannedWarmupSet from_proto(const pb::PlannedWarmupSet& src) noexcept {
  core::PlannedWarmupSet out;
  out.sets = src.sets();
  out.reps = src.reps();
  if (src.has_weight_kg()) {
    out.weight_kg = src.weight_kg();
  }
  out.weight_unit = from_proto(src.weight_unit());
  return out;
}

void to_proto(const core::PlannedWarmupSet& src, pb::PlannedWarmupSet* dst) {
  dst->set_sets(src.sets);
  dst->set_reps(src.reps);
  if (src.weight_kg.has_value()) {
    dst->set_weight_kg(*src.weight_kg);
  }
  dst->set_weight_unit(to_proto(src.weight_unit));
}

[[nodiscard]] core::TargetRepSpec from_proto(const pb::TargetRepSpec& src) noexcept {
  switch (src.spec_case()) {
    case pb::TargetRepSpec::kRepRange:
      return core::TargetRepSpec::from_rep_range(src.rep_range().min_reps(),
                                                 src.rep_range().max_reps());
    case pb::TargetRepSpec::kTotalRepPool:
      return core::TargetRepSpec::from_total_rep_pool(src.total_rep_pool());
    case pb::TargetRepSpec::SPEC_NOT_SET:
      return core::TargetRepSpec{};
  }
  return core::TargetRepSpec{};
}

void to_proto(const core::TargetRepSpec& src, pb::TargetRepSpec* dst) {
  if (src.has_rep_range()) {
    const auto& rr = std::get<core::RepRange>(src.spec);
    auto* out = dst->mutable_rep_range();
    out->set_min_reps(rr.min_reps);
    out->set_max_reps(rr.max_reps);
  } else if (src.has_total_rep_pool()) {
    dst->set_total_rep_pool(std::get<std::int32_t>(src.spec));
  }
}

[[nodiscard]] core::ProgramExerciseSlot from_proto(const pb::ProgramExerciseSlot& src) {
  core::ProgramExerciseSlot out;
  out.id = src.id();
  out.split_day_id = src.split_day_id();
  out.order_index = src.order_index();
  out.exercise_ref_id = src.exercise_ref_id();
  if (src.has_equipment_profile_id()) {
    out.equipment_profile_id = src.equipment_profile_id();
  }
  out.structural_type = from_proto(src.structural_type());
  if (src.has_superset_group_id()) {
    out.superset_group_id = src.superset_group_id();
  }
  out.is_benchmark = src.is_benchmark();
  out.planned_warmups.reserve(static_cast<std::size_t>(src.planned_warmups_size()));
  for (const auto& wu : src.planned_warmups()) {
    out.planned_warmups.push_back(from_proto(wu));
  }
  out.target_sets = src.target_sets();
  if (src.has_target_rep_spec()) {
    out.target_rep_spec = from_proto(src.target_rep_spec());
  }
  if (src.has_starting_weight_kg()) {
    out.starting_weight_kg = src.starting_weight_kg();
  }
  out.weight_unit = from_proto(src.weight_unit());
  out.default_intensifier = from_proto(src.default_intensifier());
  out.program_comments = src.program_comments();
  return out;
}

void to_proto(const core::ProgramExerciseSlot& src, pb::ProgramExerciseSlot* dst) {
  dst->set_id(src.id);
  dst->set_split_day_id(src.split_day_id);
  dst->set_order_index(src.order_index);
  dst->set_exercise_ref_id(src.exercise_ref_id);
  if (src.equipment_profile_id.has_value()) {
    dst->set_equipment_profile_id(*src.equipment_profile_id);
  }
  dst->set_structural_type(to_proto(src.structural_type));
  if (src.superset_group_id.has_value()) {
    dst->set_superset_group_id(*src.superset_group_id);
  }
  dst->set_is_benchmark(src.is_benchmark);
  for (const auto& wu : src.planned_warmups) {
    to_proto(wu, dst->add_planned_warmups());
  }
  dst->set_target_sets(src.target_sets);
  if (!src.target_rep_spec.is_unspecified()) {
    to_proto(src.target_rep_spec, dst->mutable_target_rep_spec());
  }
  if (src.starting_weight_kg.has_value()) {
    dst->set_starting_weight_kg(*src.starting_weight_kg);
  }
  dst->set_weight_unit(to_proto(src.weight_unit));
  dst->set_default_intensifier(to_proto(src.default_intensifier));
  dst->set_program_comments(src.program_comments);
}

[[nodiscard]] core::WorkoutSplitDay from_proto(const pb::WorkoutSplitDay& src) {
  core::WorkoutSplitDay out;
  out.id = src.id();
  out.program_id = src.program_id();
  out.day_index = src.day_index();
  out.name = src.name();
  out.target_muscle_group_ids.reserve(static_cast<std::size_t>(src.target_muscle_group_ids_size()));
  for (const auto& mg : src.target_muscle_group_ids()) {
    out.target_muscle_group_ids.push_back(mg);
  }
  out.slots.reserve(static_cast<std::size_t>(src.slots_size()));
  for (const auto& slot : src.slots()) {
    out.slots.push_back(from_proto(slot));
  }
  return out;
}

void to_proto(const core::WorkoutSplitDay& src, pb::WorkoutSplitDay* dst) {
  dst->set_id(src.id);
  dst->set_program_id(src.program_id);
  dst->set_day_index(src.day_index);
  dst->set_name(src.name);
  for (const auto& mg : src.target_muscle_group_ids) {
    dst->add_target_muscle_group_ids(mg);
  }
  for (const auto& slot : src.slots) {
    to_proto(slot, dst->add_slots());
  }
}

[[nodiscard]] core::Mesocycle from_proto(const pb::Mesocycle& src) {
  core::Mesocycle out;
  out.id = src.id();
  out.program_id = src.program_id();
  out.user_id = src.user_id();
  out.cycle_number = src.cycle_number();
  out.current_phase = from_proto(src.current_phase());
  if (src.has_phase_week_plan()) {
    out.phase_week_plan = from_proto(src.phase_week_plan());
  }
  if (src.has_start_date()) {
    out.start_date_epoch_ms = src.start_date().epoch_ms();
  }
  if (src.has_end_date_epoch_ms()) {
    out.end_date_epoch_ms = src.end_date_epoch_ms();
  }
  out.benchmark_discontinuous = src.benchmark_discontinuous();
  return out;
}

void to_proto(const core::Mesocycle& src, pb::Mesocycle* dst) {
  dst->set_id(src.id);
  dst->set_program_id(src.program_id);
  dst->set_user_id(src.user_id);
  dst->set_cycle_number(src.cycle_number);
  dst->set_current_phase(to_proto(src.current_phase));
  to_proto(src.phase_week_plan, dst->mutable_phase_week_plan());
  dst->mutable_start_date()->set_epoch_ms(src.start_date_epoch_ms);
  if (src.end_date_epoch_ms.has_value()) {
    dst->set_end_date_epoch_ms(*src.end_date_epoch_ms);
  }
  dst->set_benchmark_discontinuous(src.benchmark_discontinuous);
}

[[nodiscard]] core::Program from_proto(const pb::Program& src) {
  core::Program out;
  out.id = src.id();
  out.user_id = src.user_id();
  out.name = src.name();
  out.goal = src.goal();
  out.status = from_proto(src.status());
  out.history_window_x = src.history_window_x();
  if (src.has_created_at()) {
    out.created_at_epoch_ms = src.created_at().epoch_ms();
  }
  if (src.has_updated_at()) {
    out.updated_at_epoch_ms = src.updated_at().epoch_ms();
  }
  out.split_days.reserve(static_cast<std::size_t>(src.split_days_size()));
  for (const auto& day : src.split_days()) {
    out.split_days.push_back(from_proto(day));
  }
  if (src.has_active_mesocycle()) {
    out.active_mesocycle = from_proto(src.active_mesocycle());
  }
  out.version = src.version();
  return out;
}

void to_proto(const core::Program& src, pb::Program* dst) {
  dst->set_id(src.id);
  dst->set_user_id(src.user_id);
  dst->set_name(src.name);
  dst->set_goal(src.goal);
  dst->set_status(to_proto(src.status));
  dst->set_history_window_x(src.history_window_x);
  dst->mutable_created_at()->set_epoch_ms(src.created_at_epoch_ms);
  dst->mutable_updated_at()->set_epoch_ms(src.updated_at_epoch_ms);
  for (const auto& day : src.split_days) {
    to_proto(day, dst->add_split_days());
  }
  if (src.active_mesocycle.has_value()) {
    to_proto(*src.active_mesocycle, dst->mutable_active_mesocycle());
  }
  dst->set_version(src.version);
}

void to_proto(const core::MuscleGroupBalanceState& src, pb::MuscleGroupBalanceState* dst) {
  dst->set_user_id(src.user_id);
  dst->set_muscle_group_id(src.muscle_group_id);
  dst->set_rolling_7d_sessions(src.rolling_7d_sessions);
  dst->set_days_since_last_hit(src.days_since_last_hit);
  dst->set_rolling_7d_effective_sets(src.rolling_7d_effective_sets);
  if (src.rolling_7d_effective_load.has_value()) {
    dst->set_rolling_7d_effective_load(*src.rolling_7d_effective_load);
  }
  dst->set_guardrail_status(to_proto(src.guardrail_status));
  dst->set_guardrail_reason(src.guardrail_reason);
}

// =============================================================================
// Workout Ledger and Hydration Conversions
// =============================================================================

[[nodiscard]] core::SetKind from_proto(pb::SetKind val) noexcept {
  switch (val) {
    case pb::SET_KIND_WARMUP:
      return core::SetKind::kWarmup;
    case pb::SET_KIND_WORKING:
      return core::SetKind::kWorking;
    case pb::SET_KIND_UNSPECIFIED:
    default:
      return core::SetKind::kUnspecified;
  }
}

[[nodiscard]] pb::SetKind to_proto(core::SetKind val) noexcept {
  switch (val) {
    case core::SetKind::kUnspecified:
      return pb::SET_KIND_UNSPECIFIED;
    case core::SetKind::kWarmup:
      return pb::SET_KIND_WARMUP;
    case core::SetKind::kWorking:
      return pb::SET_KIND_WORKING;
  }
  return pb::SET_KIND_UNSPECIFIED;
}

[[nodiscard]] core::SetClusterType from_proto(pb::SetClusterType val) noexcept {
  switch (val) {
    case pb::SET_CLUSTER_TYPE_PRIMARY:
      return core::SetClusterType::kPrimary;
    case pb::SET_CLUSTER_TYPE_DROPSET:
      return core::SetClusterType::kDropset;
    case pb::SET_CLUSTER_TYPE_MYOREP_MINI:
      return core::SetClusterType::kMyorepMini;
    case pb::SET_CLUSTER_TYPE_MYOREP_MATCH_MINI:
      return core::SetClusterType::kMyorepMatchMini;
    case pb::SET_CLUSTER_TYPE_LONG_LENGTH_PARTIAL:
      return core::SetClusterType::kLongLengthPartial;
    case pb::SET_CLUSTER_TYPE_UNSPECIFIED:
    default:
      return core::SetClusterType::kUnspecified;
  }
}

[[nodiscard]] pb::SetClusterType to_proto(core::SetClusterType val) noexcept {
  switch (val) {
    case core::SetClusterType::kUnspecified:
      return pb::SET_CLUSTER_TYPE_UNSPECIFIED;
    case core::SetClusterType::kPrimary:
      return pb::SET_CLUSTER_TYPE_PRIMARY;
    case core::SetClusterType::kDropset:
      return pb::SET_CLUSTER_TYPE_DROPSET;
    case core::SetClusterType::kMyorepMini:
      return pb::SET_CLUSTER_TYPE_MYOREP_MINI;
    case core::SetClusterType::kMyorepMatchMini:
      return pb::SET_CLUSTER_TYPE_MYOREP_MATCH_MINI;
    case core::SetClusterType::kLongLengthPartial:
      return pb::SET_CLUSTER_TYPE_LONG_LENGTH_PARTIAL;
  }
  return pb::SET_CLUSTER_TYPE_UNSPECIFIED;
}

[[nodiscard]] core::ScheduleAdjustmentKind from_proto(pb::ScheduleAdjustmentKind val) noexcept {
  switch (val) {
    case pb::SCHEDULE_ADJUSTMENT_KIND_SKIPPED_DAY:
      return core::ScheduleAdjustmentKind::kSkippedDay;
    case pb::SCHEDULE_ADJUSTMENT_KIND_MUSCLE_GROUP_OVERRIDE:
      return core::ScheduleAdjustmentKind::kMuscleGroupOverride;
    case pb::SCHEDULE_ADJUSTMENT_KIND_UNSPECIFIED:
    default:
      return core::ScheduleAdjustmentKind::kUnspecified;
  }
}

[[nodiscard]] pb::ScheduleAdjustmentKind to_proto(core::ScheduleAdjustmentKind val) noexcept {
  switch (val) {
    case core::ScheduleAdjustmentKind::kUnspecified:
      return pb::SCHEDULE_ADJUSTMENT_KIND_UNSPECIFIED;
    case core::ScheduleAdjustmentKind::kSkippedDay:
      return pb::SCHEDULE_ADJUSTMENT_KIND_SKIPPED_DAY;
    case core::ScheduleAdjustmentKind::kMuscleGroupOverride:
      return pb::SCHEDULE_ADJUSTMENT_KIND_MUSCLE_GROUP_OVERRIDE;
  }
  return pb::SCHEDULE_ADJUSTMENT_KIND_UNSPECIFIED;
}

[[nodiscard]] core::ScheduleResolutionMode from_proto(pb::ScheduleResolutionMode val) noexcept {
  switch (val) {
    case pb::SCHEDULE_RESOLUTION_MODE_SHIFT_SCHEDULE:
      return core::ScheduleResolutionMode::kShiftSchedule;
    case pb::SCHEDULE_RESOLUTION_MODE_SKIP_AND_CONTINUE:
      return core::ScheduleResolutionMode::kSkipAndContinue;
    case pb::SCHEDULE_RESOLUTION_MODE_REDISTRIBUTE_UNDERTRAINED:
      return core::ScheduleResolutionMode::kRedistributeUndertrained;
    case pb::SCHEDULE_RESOLUTION_MODE_REPLACE_MUSCLE_GROUP:
      return core::ScheduleResolutionMode::kReplaceMuscleGroup;
    case pb::SCHEDULE_RESOLUTION_MODE_UNSPECIFIED:
    default:
      return core::ScheduleResolutionMode::kUnspecified;
  }
}

[[nodiscard]] pb::ScheduleResolutionMode to_proto(core::ScheduleResolutionMode val) noexcept {
  switch (val) {
    case core::ScheduleResolutionMode::kUnspecified:
      return pb::SCHEDULE_RESOLUTION_MODE_UNSPECIFIED;
    case core::ScheduleResolutionMode::kShiftSchedule:
      return pb::SCHEDULE_RESOLUTION_MODE_SHIFT_SCHEDULE;
    case core::ScheduleResolutionMode::kSkipAndContinue:
      return pb::SCHEDULE_RESOLUTION_MODE_SKIP_AND_CONTINUE;
    case core::ScheduleResolutionMode::kRedistributeUndertrained:
      return pb::SCHEDULE_RESOLUTION_MODE_REDISTRIBUTE_UNDERTRAINED;
    case core::ScheduleResolutionMode::kReplaceMuscleGroup:
      return pb::SCHEDULE_RESOLUTION_MODE_REPLACE_MUSCLE_GROUP;
  }
  return pb::SCHEDULE_RESOLUTION_MODE_UNSPECIFIED;
}

[[nodiscard]] core::SessionSyncStatus from_proto(pb::SessionSyncStatus val) noexcept {
  switch (val) {
    case pb::SESSION_SYNC_STATUS_LOCAL_DRAFT:
      return core::SessionSyncStatus::kLocalDraft;
    case pb::SESSION_SYNC_STATUS_PENDING_SYNC:
      return core::SessionSyncStatus::kPendingSync;
    case pb::SESSION_SYNC_STATUS_SYNCED:
      return core::SessionSyncStatus::kSynced;
    case pb::SESSION_SYNC_STATUS_UNSPECIFIED:
    default:
      return core::SessionSyncStatus::kUnspecified;
  }
}

[[nodiscard]] pb::SessionSyncStatus to_proto(core::SessionSyncStatus val) noexcept {
  switch (val) {
    case core::SessionSyncStatus::kUnspecified:
      return pb::SESSION_SYNC_STATUS_UNSPECIFIED;
    case core::SessionSyncStatus::kLocalDraft:
      return pb::SESSION_SYNC_STATUS_LOCAL_DRAFT;
    case core::SessionSyncStatus::kPendingSync:
      return pb::SESSION_SYNC_STATUS_PENDING_SYNC;
    case core::SessionSyncStatus::kSynced:
      return pb::SESSION_SYNC_STATUS_SYNCED;
  }
  return pb::SESSION_SYNC_STATUS_UNSPECIFIED;
}

[[nodiscard]] core::ReadinessTag from_proto(pb::ReadinessTag val) noexcept {
  switch (val) {
    case pb::READINESS_TAG_LOW:
      return core::ReadinessTag::kLow;
    case pb::READINESS_TAG_NORMAL:
      return core::ReadinessTag::kNormal;
    case pb::READINESS_TAG_HIGH:
      return core::ReadinessTag::kHigh;
    case pb::READINESS_TAG_UNSPECIFIED:
    default:
      return core::ReadinessTag::kUnspecified;
  }
}

[[nodiscard]] pb::ReadinessTag to_proto(core::ReadinessTag val) noexcept {
  switch (val) {
    case core::ReadinessTag::kUnspecified:
      return pb::READINESS_TAG_UNSPECIFIED;
    case core::ReadinessTag::kLow:
      return pb::READINESS_TAG_LOW;
    case core::ReadinessTag::kNormal:
      return pb::READINESS_TAG_NORMAL;
    case core::ReadinessTag::kHigh:
      return pb::READINESS_TAG_HIGH;
  }
  return pb::READINESS_TAG_UNSPECIFIED;
}

[[nodiscard]] core::JointFlag from_proto(pb::JointFlag val) noexcept {
  switch (val) {
    case pb::JOINT_FLAG_OK:
      return core::JointFlag::kOk;
    case pb::JOINT_FLAG_TIGHT:
      return core::JointFlag::kTight;
    case pb::JOINT_FLAG_PAIN:
      return core::JointFlag::kPain;
    case pb::JOINT_FLAG_UNSPECIFIED:
    default:
      return core::JointFlag::kUnspecified;
  }
}

[[nodiscard]] pb::JointFlag to_proto(core::JointFlag val) noexcept {
  switch (val) {
    case core::JointFlag::kUnspecified:
      return pb::JOINT_FLAG_UNSPECIFIED;
    case core::JointFlag::kOk:
      return pb::JOINT_FLAG_OK;
    case core::JointFlag::kTight:
      return pb::JOINT_FLAG_TIGHT;
    case core::JointFlag::kPain:
      return pb::JOINT_FLAG_PAIN;
  }
  return pb::JOINT_FLAG_UNSPECIFIED;
}

[[nodiscard]] core::StimulusRating from_proto(pb::StimulusRating val) noexcept {
  switch (val) {
    case pb::STIMULUS_RATING_LOW:
      return core::StimulusRating::kLow;
    case pb::STIMULUS_RATING_MED:
      return core::StimulusRating::kMed;
    case pb::STIMULUS_RATING_HIGH:
      return core::StimulusRating::kHigh;
    case pb::STIMULUS_RATING_UNSPECIFIED:
    default:
      return core::StimulusRating::kUnspecified;
  }
}

[[nodiscard]] pb::StimulusRating to_proto(core::StimulusRating val) noexcept {
  switch (val) {
    case core::StimulusRating::kUnspecified:
      return pb::STIMULUS_RATING_UNSPECIFIED;
    case core::StimulusRating::kLow:
      return pb::STIMULUS_RATING_LOW;
    case core::StimulusRating::kMed:
      return pb::STIMULUS_RATING_MED;
    case core::StimulusRating::kHigh:
      return pb::STIMULUS_RATING_HIGH;
  }
  return pb::STIMULUS_RATING_UNSPECIFIED;
}

[[nodiscard]] core::FollowupClusterTarget from_proto(
    const pb::FollowupClusterTarget& src) noexcept {
  return core::FollowupClusterTarget{
      .next_cluster_type = from_proto(src.next_cluster_type()),
      .target_weight_kg = src.target_weight_kg(),
      .target_reps = src.target_reps(),
  };
}

void to_proto(const core::FollowupClusterTarget& src, pb::FollowupClusterTarget* dst) {
  dst->set_next_cluster_type(to_proto(src.next_cluster_type));
  dst->set_target_weight_kg(src.target_weight_kg);
  dst->set_target_reps(src.target_reps);
}

[[nodiscard]] core::SetClusterEntry from_proto(const pb::SetClusterEntry& src) {
  core::SetClusterEntry out;
  out.cluster_index = src.cluster_index();
  out.cluster_type = from_proto(src.cluster_type());
  out.weight_kg = src.weight_kg();
  out.weight_unit = from_proto(src.weight_unit());
  // Not sent is not 0, a missed lift. The validator refuses -1.
  out.reps_completed = src.has_reps_completed() ? src.reps_completed() : -1;
  if (src.has_rir()) {
    out.rir = src.rir();
  }
  if (src.has_failure_rep_marker()) {
    out.failure_rep_marker = src.failure_rep_marker();
  }
  if (src.has_predicted_failure_rep()) {
    out.predicted_failure_rep = src.predicted_failure_rep();
  }
  if (src.has_followup_target()) {
    out.followup_target = from_proto(src.followup_target());
  }
  if (src.has_intra_cluster_rest_sec()) {
    out.intra_cluster_rest_sec = src.intra_cluster_rest_sec();
  }
  return out;
}

void to_proto(const core::SetClusterEntry& src, pb::SetClusterEntry* dst) {
  dst->set_cluster_index(src.cluster_index);
  dst->set_cluster_type(to_proto(src.cluster_type));
  dst->set_weight_kg(src.weight_kg);
  dst->set_weight_unit(to_proto(src.weight_unit));
  dst->set_reps_completed(src.reps_completed);
  if (src.rir.has_value()) {
    dst->set_rir(*src.rir);
  }
  if (src.failure_rep_marker.has_value()) {
    dst->set_failure_rep_marker(*src.failure_rep_marker);
  }
  if (src.predicted_failure_rep.has_value()) {
    dst->set_predicted_failure_rep(*src.predicted_failure_rep);
  }
  if (src.followup_target.has_value()) {
    to_proto(*src.followup_target, dst->mutable_followup_target());
  }
  if (src.intra_cluster_rest_sec.has_value()) {
    dst->set_intra_cluster_rest_sec(*src.intra_cluster_rest_sec);
  }
}

[[nodiscard]] core::PrescribedSetTarget from_proto(const pb::PrescribedSetTarget& src) {
  core::PrescribedSetTarget out;
  out.target_weight_kg = src.target_weight_kg();
  out.target_reps = src.target_reps();
  if (src.has_target_rir()) {
    out.target_rir = src.target_rir();
  }
  out.policy_version = src.policy_version();
  return out;
}

void to_proto(const core::PrescribedSetTarget& src, pb::PrescribedSetTarget* dst) {
  dst->set_target_weight_kg(src.target_weight_kg);
  dst->set_target_reps(src.target_reps);
  if (src.target_rir.has_value()) {
    dst->set_target_rir(*src.target_rir);
  }
  dst->set_policy_version(src.policy_version);
}

[[nodiscard]] core::PerformedSet from_proto(const pb::PerformedSet& src) {
  core::PerformedSet out;
  out.id = src.id();
  out.performed_exercise_id = src.performed_exercise_id();
  out.set_index = src.set_index();
  out.set_kind = from_proto(src.set_kind());
  if (src.has_rest_before_sec()) {
    out.rest_before_sec = src.rest_before_sec();
  }
  if (src.has_set_duration_sec()) {
    out.set_duration_sec = src.set_duration_sec();
  }
  if (src.has_avg_rep_time_sec()) {
    out.avg_rep_time_sec = src.avg_rep_time_sec();
  }
  if (src.has_prescribed_target_snapshot()) {
    out.prescribed_target_snapshot = from_proto(src.prescribed_target_snapshot());
  }
  out.clusters.reserve(static_cast<std::size_t>(src.clusters_size()));
  for (const auto& cluster : src.clusters()) {
    out.clusters.push_back(from_proto(cluster));
  }
  return out;
}

void to_proto(const core::PerformedSet& src, pb::PerformedSet* dst) {
  dst->set_id(src.id);
  dst->set_performed_exercise_id(src.performed_exercise_id);
  dst->set_set_index(src.set_index);
  dst->set_set_kind(to_proto(src.set_kind));
  if (src.rest_before_sec.has_value()) {
    dst->set_rest_before_sec(*src.rest_before_sec);
  }
  if (src.set_duration_sec.has_value()) {
    dst->set_set_duration_sec(*src.set_duration_sec);
  }
  if (src.avg_rep_time_sec.has_value()) {
    dst->set_avg_rep_time_sec(*src.avg_rep_time_sec);
  }
  if (src.prescribed_target_snapshot.has_value()) {
    to_proto(*src.prescribed_target_snapshot, dst->mutable_prescribed_target_snapshot());
  }
  for (const auto& cluster : src.clusters) {
    to_proto(cluster, dst->add_clusters());
  }
}

[[nodiscard]] core::PerformedExercise from_proto(const pb::PerformedExercise& src) {
  core::PerformedExercise out;
  out.id = src.id();
  out.session_id = src.session_id();
  if (src.has_program_slot_id()) {
    out.program_slot_id = src.program_slot_id();
  }
  out.planned_exercise_ref_id = src.planned_exercise_ref_id();
  out.actual_exercise_ref_id = src.actual_exercise_ref_id();
  if (src.has_swap_reason()) {
    out.swap_reason = src.swap_reason();
  }
  if (src.has_superset_group_id()) {
    out.superset_group_id = src.superset_group_id();
  }
  out.execution_order = src.execution_order();
  out.structural_type = from_proto(src.structural_type());
  if (src.has_equipment_profile_snapshot()) {
    out.equipment_profile_snapshot = from_proto(src.equipment_profile_snapshot());
  }
  if (src.has_rep_target_established()) {
    out.rep_target_established = src.rep_target_established();
  }
  if (src.has_total_rep_pool_target()) {
    out.total_rep_pool_target = src.total_rep_pool_target();
  }
  out.timer_enabled = src.timer_enabled();
  if (src.has_joint_flag()) {
    out.joint_flag = from_proto(src.joint_flag());
  }
  if (src.has_stimulus_rating()) {
    out.stimulus_rating = from_proto(src.stimulus_rating());
  }
  out.sets.reserve(static_cast<std::size_t>(src.sets_size()));
  for (const auto& set : src.sets()) {
    out.sets.push_back(from_proto(set));
  }
  return out;
}

void to_proto(const core::PerformedExercise& src, pb::PerformedExercise* dst) {
  dst->set_id(src.id);
  dst->set_session_id(src.session_id);
  if (src.program_slot_id.has_value()) {
    dst->set_program_slot_id(*src.program_slot_id);
  }
  dst->set_planned_exercise_ref_id(src.planned_exercise_ref_id);
  dst->set_actual_exercise_ref_id(src.actual_exercise_ref_id);
  if (src.swap_reason.has_value()) {
    dst->set_swap_reason(*src.swap_reason);
  }
  if (src.superset_group_id.has_value()) {
    dst->set_superset_group_id(*src.superset_group_id);
  }
  dst->set_execution_order(src.execution_order);
  dst->set_structural_type(to_proto(src.structural_type));
  if (src.equipment_profile_snapshot.has_value()) {
    to_proto(*src.equipment_profile_snapshot, dst->mutable_equipment_profile_snapshot());
  }
  if (src.rep_target_established.has_value()) {
    dst->set_rep_target_established(*src.rep_target_established);
  }
  if (src.total_rep_pool_target.has_value()) {
    dst->set_total_rep_pool_target(*src.total_rep_pool_target);
  }
  dst->set_timer_enabled(src.timer_enabled);
  if (src.joint_flag.has_value()) {
    dst->set_joint_flag(to_proto(*src.joint_flag));
  }
  if (src.stimulus_rating.has_value()) {
    dst->set_stimulus_rating(to_proto(*src.stimulus_rating));
  }
  for (const auto& set : src.sets) {
    to_proto(set, dst->add_sets());
  }
}

[[nodiscard]] core::SessionLogNote from_proto(const pb::SessionLogNote& src) {
  core::SessionLogNote out;
  out.id = src.id();
  out.user_id = src.user_id();
  out.session_id = src.session_id();
  if (src.has_performed_exercise_id()) {
    out.performed_exercise_id = src.performed_exercise_id();
  }
  out.content = src.content();
  if (src.has_created_at()) {
    out.created_at_epoch_ms = src.created_at().epoch_ms();
  }
  return out;
}

void to_proto(const core::SessionLogNote& src, pb::SessionLogNote* dst) {
  dst->set_id(src.id);
  dst->set_user_id(src.user_id);
  dst->set_session_id(src.session_id);
  if (src.performed_exercise_id.has_value()) {
    dst->set_performed_exercise_id(*src.performed_exercise_id);
  }
  dst->set_content(src.content);
  dst->mutable_created_at()->set_epoch_ms(src.created_at_epoch_ms);
}

[[nodiscard]] core::WorkoutSession from_proto(const pb::WorkoutSession& src) {
  core::WorkoutSession out;
  out.id = src.id();
  out.user_id = src.user_id();
  out.mesocycle_id = src.mesocycle_id();
  out.split_day_id = src.split_day_id();
  out.phase_tag = from_proto(src.phase_tag());
  if (src.has_started_at()) {
    out.started_at_epoch_ms = src.started_at().epoch_ms();
  }
  if (src.has_completed_at_epoch_ms()) {
    out.completed_at_epoch_ms = src.completed_at_epoch_ms();
  }
  out.device_id = src.device_id();
  out.sync_status = from_proto(src.sync_status());
  if (src.has_readiness_tag()) {
    out.readiness_tag = from_proto(src.readiness_tag());
  }
  out.context_tags.assign(src.context_tags().begin(), src.context_tags().end());
  out.exercises.reserve(static_cast<std::size_t>(src.exercises_size()));
  for (const auto& exercise : src.exercises()) {
    out.exercises.push_back(from_proto(exercise));
  }
  out.notes.reserve(static_cast<std::size_t>(src.notes_size()));
  for (const auto& note : src.notes()) {
    out.notes.push_back(from_proto(note));
  }
  return out;
}

[[nodiscard]] core::ScheduleAdjustment from_proto(const pb::ScheduleAdjustment& src) {
  core::ScheduleAdjustment out;
  out.id = src.id();
  out.user_id = src.user_id();
  out.mesocycle_id = src.mesocycle_id();
  out.planned_split_day_id = src.planned_split_day_id();
  out.occurred_date = src.occurred_date();
  out.kind = from_proto(src.kind());
  out.resolution_mode = from_proto(src.resolution_mode());
  if (src.has_replaced_muscle_group_id()) {
    out.replaced_muscle_group_id = src.replaced_muscle_group_id();
  }
  if (src.has_substitute_muscle_group_id()) {
    out.substitute_muscle_group_id = src.substitute_muscle_group_id();
  }
  if (src.has_reason()) {
    out.reason = src.reason();
  }
  out.apply_to_future_proposal_flag = src.apply_to_future_proposal_flag();
  if (src.has_created_at()) {
    out.created_at_epoch_ms = src.created_at().epoch_ms();
  }
  return out;
}

void to_proto(const session_sync::HydrationBundleReply& src, pb::HydrationBundle* dst) {
  dst->mutable_hydration_epoch()->set_epoch_ms(src.hydration_epoch_ms);
  for (const auto& summary : src.active_programs) {
    auto* out = dst->add_active_programs();
    out->set_program_id(summary.program_id);
    out->set_name(summary.name);
  }
  if (src.program.has_value()) {
    to_proto(*src.program, dst->mutable_program());
  }
  if (src.next_split_day_id.has_value()) {
    dst->set_next_split_day_id(*src.next_split_day_id);
  }
  for (const auto& exercise : src.master_exercises) {
    to_proto(exercise, dst->add_master_exercises());
  }
  for (const auto& overlay : src.overlays) {
    to_proto(overlay, dst->add_overlays());
  }
  for (const auto& profile : src.equipment_profiles) {
    to_proto(profile, dst->add_equipment_profiles());
  }
  for (const auto& note : src.pinned_notes) {
    to_proto(note, dst->add_pinned_notes());
  }
  for (const auto& group : src.muscle_groups) {
    to_proto(group, dst->add_muscle_groups());
  }
  for (const auto& history : src.exercise_history) {
    auto* out_history = dst->add_exercise_history();
    out_history->set_actual_exercise_ref_id(history.exercise_ref_id);
    for (const auto& entry : history.entries) {
      auto* out = out_history->add_entries();
      out->set_session_id(entry.session_id);
      out->set_mesocycle_id(entry.mesocycle_id);
      out->set_split_day_id(entry.split_day_id);
      out->set_phase_tag(to_proto(entry.phase_tag));
      out->mutable_started_at()->set_epoch_ms(entry.started_at_epoch_ms);
      to_proto(entry.exercise, out->mutable_exercise());
      for (const auto& note : entry.notes) {
        to_proto(note, out->add_notes());
      }
    }
  }
  for (const auto& state : src.muscle_group_balance) {
    to_proto(state, dst->add_muscle_group_balance());
  }
  for (const auto& session : src.recent_sessions) {
    auto* out = dst->add_recent_sessions();
    out->set_session_id(session.session_id);
    out->set_mesocycle_id(session.mesocycle_id);
    out->set_split_day_id(session.split_day_id);
    out->set_split_day_name(session.split_day_name);
    out->set_program_name(session.program_name);
    out->mutable_started_at()->set_epoch_ms(session.started_at_epoch_ms);
    if (session.completed_at_epoch_ms.has_value()) {
      out->mutable_completed_at()->set_epoch_ms(*session.completed_at_epoch_ms);
    }
    out->set_exercise_count(session.exercise_count);
    out->set_working_set_count(session.working_set_count);
  }
}

}  // namespace lift_lab::transport
