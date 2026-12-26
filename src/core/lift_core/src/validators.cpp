#include "lift_core/validators.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <map>
#include <set>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "lift_core/metrics.hpp"

namespace lift_lab::core {

namespace {

constexpr double kMinSecondaryWeight = 0.0;
constexpr double kMaxSecondaryWeight = 1.0;
constexpr std::size_t kIsoDateLength = 10;
constexpr std::size_t kIsoDateDash1 = 4;
constexpr std::size_t kIsoDateDash2 = 7;
constexpr std::int32_t kMinValidYear = 1900;
constexpr std::int32_t kMaxValidYear = 9999;
constexpr std::int32_t kMonthsPerYear = 12;
constexpr std::int32_t kFebruaryMonth = 2;
constexpr std::int32_t kLeapYearDiv4 = 4;
constexpr std::int32_t kLeapYearDiv100 = 100;
constexpr std::int32_t kLeapYearDiv400 = 400;
constexpr std::int32_t kDecimalBase = 10;
constexpr std::size_t kSingleTrailingPartialClusterCount = 2;

[[nodiscard]] bool is_blank(std::string_view text) noexcept {
  return std::ranges::all_of(
      text, [](unsigned char ch) { return ch == ' ' || ch == '\t' || ch == '\r' || ch == '\n'; });
}

[[nodiscard]] bool is_ascii_digit(char ch) noexcept { return ch >= '0' && ch <= '9'; }

[[nodiscard]] bool parse_fixed_digits(std::string_view text, std::size_t offset, std::size_t count,
                                      std::int32_t& out) noexcept {
  if (offset + count > text.size()) {
    return false;
  }
  std::int32_t value = 0;
  for (std::size_t idx = 0; idx < count; ++idx) {
    const char ch = text[offset + idx];
    if (!is_ascii_digit(ch)) {
      return false;
    }
    value = (value * kDecimalBase) + static_cast<std::int32_t>(ch - '0');
  }
  out = value;
  return true;
}

[[nodiscard]] bool is_leap_year(std::int32_t year) noexcept {
  return ((year % kLeapYearDiv4 == 0) && (year % kLeapYearDiv100 != 0)) ||
         (year % kLeapYearDiv400 == 0);
}

[[nodiscard]] bool is_valid_iso_date(std::string_view date) noexcept {
  if (date.size() != kIsoDateLength || date[kIsoDateDash1] != '-' || date[kIsoDateDash2] != '-') {
    return false;
  }
  std::int32_t year = 0;
  std::int32_t month = 0;
  std::int32_t day = 0;
  constexpr std::size_t kYearDigits = 4;
  constexpr std::size_t kMonthOffset = 5;
  constexpr std::size_t kDayOffset = 8;
  constexpr std::size_t kTwoDigits = 2;
  if (!parse_fixed_digits(date, 0, kYearDigits, year) ||
      !parse_fixed_digits(date, kMonthOffset, kTwoDigits, month) ||
      !parse_fixed_digits(date, kDayOffset, kTwoDigits, day)) {
    return false;
  }
  if (year < kMinValidYear || year > kMaxValidYear || month < 1 || month > kMonthsPerYear) {
    return false;
  }
  constexpr std::array<std::int32_t, 12> kDaysPerMonth = {
      31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31,
  };
  constexpr std::int32_t kLeapFebDays = 29;
  const std::int32_t max_day = (month == kFebruaryMonth && is_leap_year(year))
                                   ? kLeapFebDays
                                   : kDaysPerMonth[static_cast<std::size_t>(month - 1)];
  return day >= 1 && day <= max_day;
}

[[nodiscard]] std::string indexed_field(std::string_view base, std::size_t index,
                                        std::string_view leaf) {
  std::string path(base);
  path.push_back('[');
  path.append(std::to_string(index));
  path.push_back(']');
  if (!leaf.empty()) {
    path.push_back('.');
    path.append(leaf);
  }
  return path;
}

[[nodiscard]] CoreResult<void> validate_secondary_muscles(
    std::string_view primary_muscle_group_id,
    const std::vector<SecondaryMuscleWeight>& secondary_muscles, std::string_view field_prefix) {
  std::set<std::string_view> seen_secondary;
  for (std::size_t idx = 0; idx < secondary_muscles.size(); ++idx) {
    const auto& entry = secondary_muscles[idx];
    if (is_blank(entry.muscle_group_id)) {
      return ws::unexpected_error(CoreErrorCode::kInvalidField,
                                  "secondary muscle_group_id must be non-empty",
                                  indexed_field(field_prefix, idx, "muscle_group_id"));
    }
    if (entry.muscle_group_id == primary_muscle_group_id) {
      return ws::unexpected_error(
          CoreErrorCode::kInvalidDomainInvariant,
          "secondary muscle_group_id must not duplicate primary_muscle_group_id",
          indexed_field(field_prefix, idx, "muscle_group_id"),
          {"muscle_group_id=" + entry.muscle_group_id});
    }
    if (!seen_secondary.insert(entry.muscle_group_id).second) {
      return ws::unexpected_error(CoreErrorCode::kInvalidDomainInvariant,
                                  "duplicate secondary muscle_group_id entry",
                                  indexed_field(field_prefix, idx, "muscle_group_id"),
                                  {"muscle_group_id=" + entry.muscle_group_id});
    }
    if (!std::isfinite(entry.volume_weight) || entry.volume_weight <= kMinSecondaryWeight ||
        entry.volume_weight > kMaxSecondaryWeight) {
      return ws::unexpected_error(
          CoreErrorCode::kInvalidDomainInvariant,
          "secondary muscle volume_weight must be finite and within (0.0, 1.0]",
          indexed_field(field_prefix, idx, "volume_weight"),
          {"muscle_group_id=" + entry.muscle_group_id});
    }
  }
  return {};
}

[[nodiscard]] CoreResult<void> validate_planned_warmups(
    const std::vector<PlannedWarmupSet>& warmups) {
  for (std::size_t idx = 0; idx < warmups.size(); ++idx) {
    const auto& warmup = warmups[idx];
    if (warmup.sets < 1 || warmup.sets > kMaxWarmupSets) {
      return ws::unexpected_error(
          CoreErrorCode::kInvalidField, "planned warmup sets must be within [1, 10]",
          indexed_field("program_exercise_slot.planned_warmups", idx, "sets"));
    }
    if (warmup.reps < 1 || warmup.reps > kMaxWarmupReps) {
      return ws::unexpected_error(
          CoreErrorCode::kInvalidField, "planned warmup reps must be within [1, 50]",
          indexed_field("program_exercise_slot.planned_warmups", idx, "reps"));
    }
    if (warmup.weight_kg.has_value()) {
      if (!std::isfinite(*warmup.weight_kg) || *warmup.weight_kg < 0.0 ||
          *warmup.weight_kg > kMaxWeightKg) {
        return ws::unexpected_error(
            CoreErrorCode::kInvalidField,
            "planned warmup weight_kg must be finite and within [0.0, 2000.0]",
            indexed_field("program_exercise_slot.planned_warmups", idx, "weight_kg"));
      }
      if (warmup.weight_unit == WeightUnit::kUnspecified) {
        return ws::unexpected_error(
            CoreErrorCode::kInvalidField,
            "planned warmup weight_unit must be specified when weight_kg is provided",
            indexed_field("program_exercise_slot.planned_warmups", idx, "weight_unit"));
      }
    }
  }
  return {};
}

[[nodiscard]] CoreResult<void> validate_target_rep_spec(const TargetRepSpec& spec) {
  if (spec.is_unspecified()) {
    return ws::unexpected_error(CoreErrorCode::kInvalidField,
                                "target_rep_spec must specify either rep_range or total_rep_pool",
                                "program_exercise_slot.target_rep_spec");
  }
  if (const auto* range = std::get_if<RepRange>(&spec.spec); range != nullptr) {
    if (range->min_reps < 1 || range->min_reps > kMaxTargetReps) {
      return ws::unexpected_error(CoreErrorCode::kInvalidField,
                                  "target_rep_spec.rep_range.min_reps must be within [1, 100]",
                                  "program_exercise_slot.target_rep_spec.rep_range.min_reps");
    }
    if (range->max_reps < range->min_reps) {
      return ws::unexpected_error(CoreErrorCode::kInvalidField,
                                  "target_rep_spec.rep_range.max_reps must be >= min_reps",
                                  "program_exercise_slot.target_rep_spec.rep_range.max_reps");
    }
    if (range->max_reps > kMaxTargetReps) {
      return ws::unexpected_error(CoreErrorCode::kInvalidField,
                                  "target_rep_spec.rep_range.max_reps must be within [1, 100]",
                                  "program_exercise_slot.target_rep_spec.rep_range.max_reps");
    }
    return {};
  }
  if (const auto* total_rep_pool = std::get_if<std::int32_t>(&spec.spec);
      total_rep_pool != nullptr) {
    if (*total_rep_pool < 1 || *total_rep_pool > kMaxTotalRepPool) {
      return ws::unexpected_error(CoreErrorCode::kInvalidField,
                                  "target_rep_spec.total_rep_pool must be within [1, 200]",
                                  "program_exercise_slot.target_rep_spec.total_rep_pool");
    }
    return {};
  }
  return ws::unexpected_error(CoreErrorCode::kInvalidField,
                              "target_rep_spec must specify either rep_range or total_rep_pool",
                              "program_exercise_slot.target_rep_spec");
}

[[nodiscard]] CoreResult<void> validate_prescribed_target_snapshot(
    const PrescribedSetTarget& snap) {
  if (!std::isfinite(snap.target_weight_kg) || snap.target_weight_kg < 0.0) {
    return ws::unexpected_error(
        CoreErrorCode::kInvalidField,
        "prescribed_target_snapshot.target_weight_kg must be finite and >= 0.0",
        "performed_set.prescribed_target_snapshot.target_weight_kg");
  }
  if (snap.target_reps < 1) {
    return ws::unexpected_error(CoreErrorCode::kInvalidField,
                                "prescribed_target_snapshot.target_reps must be >= 1",
                                "performed_set.prescribed_target_snapshot.target_reps");
  }
  if (snap.target_rir.has_value() && (!std::isfinite(*snap.target_rir) ||
                                      *snap.target_rir < kMinRir || *snap.target_rir > kMaxRir)) {
    return ws::unexpected_error(
        CoreErrorCode::kInvalidField,
        "prescribed_target_snapshot.target_rir must be finite and within [0.0, 10.0]",
        "performed_set.prescribed_target_snapshot.target_rir");
  }
  return {};
}

[[nodiscard]] CoreResult<void> validate_followup_target(const FollowupClusterTarget& target,
                                                        std::size_t idx) {
  if (target.next_cluster_type == SetClusterType::kUnspecified) {
    return ws::unexpected_error(
        CoreErrorCode::kInvalidSetCluster, "followup_target.next_cluster_type must be specified",
        indexed_field("performed_set.clusters", idx, "followup_target.next_cluster_type"));
  }
  if (target.next_cluster_type == SetClusterType::kPrimary) {
    return ws::unexpected_error(
        CoreErrorCode::kInvalidSetCluster, "followup_target.next_cluster_type must not be kPrimary",
        indexed_field("performed_set.clusters", idx, "followup_target.next_cluster_type"));
  }
  if (!std::isfinite(target.target_weight_kg) || target.target_weight_kg < 0.0) {
    return ws::unexpected_error(
        CoreErrorCode::kInvalidSetCluster,
        "followup_target.target_weight_kg must be finite and >= 0.0",
        indexed_field("performed_set.clusters", idx, "followup_target.target_weight_kg"));
  }
  if (target.target_reps < 1) {
    return ws::unexpected_error(
        CoreErrorCode::kInvalidSetCluster, "followup_target.target_reps must be >= 1",
        indexed_field("performed_set.clusters", idx, "followup_target.target_reps"));
  }
  return {};
}

[[nodiscard]] CoreResult<void> validate_single_cluster_entry(const SetClusterEntry& cluster,
                                                             std::size_t idx) {
  if (std::cmp_not_equal(cluster.cluster_index, idx)) {
    return ws::unexpected_error(
        CoreErrorCode::kInvalidSetCluster, "cluster_index must be strictly sequential 0..N-1",
        indexed_field("performed_set.clusters", idx, "cluster_index"),
        {"expected=" + std::to_string(idx), "actual=" + std::to_string(cluster.cluster_index)});
  }
  if (cluster.cluster_type == SetClusterType::kUnspecified) {
    return ws::unexpected_error(CoreErrorCode::kInvalidSetCluster,
                                "cluster_type must not be unspecified",
                                indexed_field("performed_set.clusters", idx, "cluster_type"));
  }
  if (!std::isfinite(cluster.weight_kg) || cluster.weight_kg < 0.0) {
    return ws::unexpected_error(CoreErrorCode::kInvalidSetCluster,
                                "cluster weight_kg must be finite and >= 0.0",
                                indexed_field("performed_set.clusters", idx, "weight_kg"));
  }
  if (cluster.weight_unit == WeightUnit::kUnspecified) {
    return ws::unexpected_error(CoreErrorCode::kInvalidSetCluster,
                                "cluster weight_unit must not be unspecified",
                                indexed_field("performed_set.clusters", idx, "weight_unit"));
  }
  if (cluster.reps_completed < 1) {
    return ws::unexpected_error(CoreErrorCode::kInvalidSetCluster,
                                "cluster reps_completed must be >= 1",
                                indexed_field("performed_set.clusters", idx, "reps_completed"));
  }
  if (cluster.rir.has_value()) {
    if (!std::isfinite(*cluster.rir) || *cluster.rir < kMinRir || *cluster.rir > kMaxRir) {
      return ws::unexpected_error(CoreErrorCode::kInvalidSetCluster,
                                  "cluster rir must be finite and within [0.0, 10.0]",
                                  indexed_field("performed_set.clusters", idx, "rir"));
    }
  }
  if (cluster.intra_cluster_rest_sec.has_value() && *cluster.intra_cluster_rest_sec < 0) {
    return ws::unexpected_error(
        CoreErrorCode::kInvalidSetCluster, "intra_cluster_rest_sec must be >= 0",
        indexed_field("performed_set.clusters", idx, "intra_cluster_rest_sec"));
  }
  if (cluster.failure_rep_marker.has_value() && *cluster.failure_rep_marker < 1) {
    return ws::unexpected_error(CoreErrorCode::kInvalidSetCluster,
                                "failure_rep_marker must be >= 1",
                                indexed_field("performed_set.clusters", idx, "failure_rep_marker"));
  }
  if (cluster.predicted_failure_rep.has_value() && *cluster.predicted_failure_rep < 1) {
    return ws::unexpected_error(
        CoreErrorCode::kInvalidSetCluster, "predicted_failure_rep must be >= 1",
        indexed_field("performed_set.clusters", idx, "predicted_failure_rep"));
  }
  if (cluster.followup_target.has_value()) {
    return validate_followup_target(*cluster.followup_target, idx);
  }
  return {};
}

[[nodiscard]] CoreResult<void> validate_cluster_sequence(const PerformedSet& set,
                                                         ExerciseStructuralType structural_type) {
  if (set.clusters.empty()) {
    return ws::unexpected_error(CoreErrorCode::kInvalidSetCluster,
                                "performed_set.clusters must contain at least one cluster",
                                "performed_set.clusters");
  }
  for (std::size_t idx = 0; idx < set.clusters.size(); ++idx) {
    if (auto entry_res = validate_single_cluster_entry(set.clusters[idx], idx); !entry_res) {
      return entry_res;
    }
  }
  if (set.clusters[0].cluster_type != SetClusterType::kPrimary) {
    return ws::unexpected_error(CoreErrorCode::kInvalidSetCluster,
                                "clusters[0] must have cluster_type kPrimary",
                                "performed_set.clusters[0].cluster_type");
  }

  if (set.set_kind == SetKind::kWarmup) {
    if (set.clusters.size() > 1) {
      return ws::unexpected_error(CoreErrorCode::kInvalidSetCluster,
                                  "warmup sets may only contain a single kPrimary cluster",
                                  "performed_set.clusters[1].cluster_type");
    }
    return {};
  }

  if (set.clusters.size() == 1) {
    return {};
  }

  const SetClusterType followup_type = set.clusters[1].cluster_type;
  if (followup_type == SetClusterType::kPrimary) {
    return ws::unexpected_error(CoreErrorCode::kInvalidSetCluster,
                                "follow-up cluster must not repeat kPrimary",
                                "performed_set.clusters[1].cluster_type");
  }
  if (followup_type == SetClusterType::kMyorepMatchMini &&
      structural_type != ExerciseStructuralType::kMyorepMatch) {
    return ws::unexpected_error(
        CoreErrorCode::kInvalidSetCluster,
        "kMyorepMatchMini clusters require ExerciseStructuralType::kMyorepMatch",
        "performed_set.clusters[1].cluster_type");
  }
  if (followup_type == SetClusterType::kLongLengthPartial &&
      set.clusters.size() != kSingleTrailingPartialClusterCount) {
    return ws::unexpected_error(CoreErrorCode::kInvalidSetCluster,
                                "kLongLengthPartial allows only a single trailing partial cluster",
                                "performed_set.clusters[2].cluster_type");
  }

  for (std::size_t idx = 1; idx < set.clusters.size(); ++idx) {
    const auto& cluster = set.clusters[idx];
    if (cluster.cluster_type != followup_type) {
      return ws::unexpected_error(
          CoreErrorCode::kInvalidSetCluster,
          "mixed intensifier cluster types within a single PerformedSet are not allowed",
          indexed_field("performed_set.clusters", idx, "cluster_type"));
    }
    if (followup_type == SetClusterType::kDropset &&
        cluster.weight_kg > set.clusters[idx - 1].weight_kg) {
      return ws::unexpected_error(
          CoreErrorCode::kInvalidSetCluster,
          "dropset cluster weight_kg must be <= preceding cluster weight_kg",
          indexed_field("performed_set.clusters", idx, "weight_kg"));
    }
  }
  return {};
}

[[nodiscard]] CoreResult<void> validate_mesocycle(const Mesocycle& meso,
                                                  std::string_view expected_program_id,
                                                  std::string_view expected_user_id) {
  if (is_blank(meso.id)) {
    return ws::unexpected_error(CoreErrorCode::kInvalidField, "mesocycle.id must be non-empty",
                                "program.active_mesocycle.id");
  }
  if (meso.program_id != expected_program_id) {
    return ws::unexpected_error(CoreErrorCode::kInvalidDomainInvariant,
                                "mesocycle.program_id must match program.id",
                                "program.active_mesocycle.program_id");
  }
  if (meso.user_id != expected_user_id) {
    return ws::unexpected_error(CoreErrorCode::kInvalidDomainInvariant,
                                "mesocycle.user_id must match program.user_id",
                                "program.active_mesocycle.user_id");
  }
  if (meso.cycle_number < 1) {
    return ws::unexpected_error(CoreErrorCode::kInvalidField, "mesocycle.cycle_number must be >= 1",
                                "program.active_mesocycle.cycle_number");
  }
  if (meso.current_phase == MesocyclePhase::kUnspecified) {
    return ws::unexpected_error(CoreErrorCode::kInvalidField,
                                "mesocycle.current_phase must not be unspecified",
                                "program.active_mesocycle.current_phase");
  }
  const auto& plan = meso.phase_week_plan;
  const std::array<std::pair<std::string_view, std::int32_t>, 4> week_counts = {{
      {"initial_weeks", plan.initial_weeks},
      {"intense_weeks", plan.intense_weeks},
      {"deload_weeks", plan.deload_weeks},
      {"benchmark_weeks", plan.benchmark_weeks},
  }};
  for (const auto& [field, weeks] : week_counts) {
    if (weeks < 0 || weeks > kMaxPhaseWeeks) {
      return ws::unexpected_error(
          CoreErrorCode::kInvalidField,
          "phase_week_plan." + std::string(field) + " must be within [0, 52]",
          "program.active_mesocycle.phase_week_plan." + std::string(field));
    }
  }
  const std::int64_t total_weeks = static_cast<std::int64_t>(plan.initial_weeks) +
                                   static_cast<std::int64_t>(plan.intense_weeks) +
                                   static_cast<std::int64_t>(plan.deload_weeks) +
                                   static_cast<std::int64_t>(plan.benchmark_weeks);
  if (total_weeks < 1) {
    return ws::unexpected_error(CoreErrorCode::kInvalidDomainInvariant,
                                "phase_week_plan must schedule at least 1 total week",
                                "program.active_mesocycle.phase_week_plan");
  }
  if (meso.end_date_epoch_ms.has_value() && *meso.end_date_epoch_ms < meso.start_date_epoch_ms) {
    return ws::unexpected_error(CoreErrorCode::kInvalidDomainInvariant,
                                "mesocycle.end_date_epoch_ms must be >= start_date_epoch_ms",
                                "program.active_mesocycle.end_date_epoch_ms");
  }
  return {};
}

// A superset group is 2+ superset slots sharing superset_group_id, adjacent when
// the day's slots are ordered by order_index.
[[nodiscard]] CoreResult<void> validate_superset_groups(const WorkoutSplitDay& day,
                                                        std::size_t day_idx) {
  std::vector<std::size_t> order;
  order.reserve(day.slots.size());
  for (std::size_t idx = 0; idx < day.slots.size(); ++idx) {
    order.push_back(idx);
  }
  std::ranges::sort(order, [&day](std::size_t lhs, std::size_t rhs) {
    return day.slots[lhs].order_index < day.slots[rhs].order_index;
  });

  std::map<std::string_view, std::vector<std::size_t>> positions_by_group;
  for (std::size_t position = 0; position < order.size(); ++position) {
    const auto& slot = day.slots[order[position]];
    if (slot.structural_type == ExerciseStructuralType::kSuperset &&
        slot.superset_group_id.has_value()) {
      positions_by_group[*slot.superset_group_id].push_back(position);
    }
  }

  const auto group_path = [day_idx, &order](std::size_t position) {
    return indexed_field("program.split_days", day_idx,
                         indexed_field("slots", order[position], "superset_group_id"));
  };
  for (const auto& [group_id, positions] : positions_by_group) {
    if (positions.size() < kMinSupersetSize) {
      return ws::unexpected_error(
          CoreErrorCode::kInvalidDomainInvariant,
          "superset requires at least 2 exercises with the same superset_group_id",
          group_path(positions.front()), {"superset_group_id=" + std::string(group_id)});
    }
    for (std::size_t idx = 1; idx < positions.size(); ++idx) {
      if (positions[idx] != positions[idx - 1] + 1) {
        return ws::unexpected_error(
            CoreErrorCode::kInvalidDomainInvariant, "superset exercises must be consecutive",
            group_path(positions[idx]), {"superset_group_id=" + std::string(group_id)});
      }
    }
  }
  return {};
}

[[nodiscard]] CoreResult<void> validate_split_day(
    const WorkoutSplitDay& day, std::size_t day_idx, std::string_view program_id,
    const std::map<std::string, bool>& exercise_benchmark_eligibility,
    std::set<std::string_view>& seen_day_ids, std::set<std::int32_t>& seen_day_indices,
    std::set<std::string_view>& seen_slot_ids) {
  if (is_blank(day.id)) {
    return ws::unexpected_error(CoreErrorCode::kInvalidField, "split_day.id must be non-empty",
                                indexed_field("program.split_days", day_idx, "id"));
  }
  if (!seen_day_ids.insert(day.id).second) {
    return ws::unexpected_error(CoreErrorCode::kInvalidDomainInvariant, "duplicate split_day.id",
                                indexed_field("program.split_days", day_idx, "id"),
                                {"split_day_id=" + day.id});
  }
  if (day.program_id != program_id) {
    return ws::unexpected_error(CoreErrorCode::kInvalidDomainInvariant,
                                "split_day.program_id must match program.id",
                                indexed_field("program.split_days", day_idx, "program_id"));
  }
  if (day.day_index < 0 || !seen_day_indices.insert(day.day_index).second) {
    return ws::unexpected_error(CoreErrorCode::kInvalidDomainInvariant,
                                "split_day.day_index must be >= 0 and unique",
                                indexed_field("program.split_days", day_idx, "day_index"));
  }
  if (is_blank(day.name)) {
    return ws::unexpected_error(CoreErrorCode::kInvalidField, "split_day.name must be non-empty",
                                indexed_field("program.split_days", day_idx, "name"));
  }
  if (day.slots.empty()) {
    return ws::unexpected_error(CoreErrorCode::kInvalidDomainInvariant,
                                "split_day.slots must contain at least one exercise slot",
                                indexed_field("program.split_days", day_idx, "slots"));
  }

  std::set<std::int32_t> seen_order_indices;
  for (std::size_t slot_idx = 0; slot_idx < day.slots.size(); ++slot_idx) {
    const auto& slot = day.slots[slot_idx];
    if (!seen_slot_ids.insert(slot.id).second) {
      return ws::unexpected_error(
          CoreErrorCode::kInvalidDomainInvariant, "duplicate program_exercise_slot.id",
          indexed_field("program.split_days", day_idx, indexed_field("slots", slot_idx, "id")),
          {"slot_id=" + slot.id});
    }
    if (slot.split_day_id != day.id) {
      return ws::unexpected_error(
          CoreErrorCode::kInvalidDomainInvariant,
          "program_exercise_slot.split_day_id must match parent split_day.id",
          indexed_field("program.split_days", day_idx,
                        indexed_field("slots", slot_idx, "split_day_id")));
    }
    if (!seen_order_indices.insert(slot.order_index).second) {
      return ws::unexpected_error(CoreErrorCode::kInvalidDomainInvariant,
                                  "duplicate program_exercise_slot.order_index within split day",
                                  indexed_field("program.split_days", day_idx,
                                                indexed_field("slots", slot_idx, "order_index")));
    }
    const auto elig_it = exercise_benchmark_eligibility.find(slot.exercise_ref_id);
    const bool is_eligible =
        (elig_it != exercise_benchmark_eligibility.end()) ? elig_it->second : false;
    if (auto slot_res = validate_program_exercise_slot(slot, is_eligible); !slot_res) {
      CoreError error = ws::with_context(
          slot_res.error(), "split_day_id=" + day.id + ",slot_index=" + std::to_string(slot_idx));
      // Rebase the standalone slot path onto its position in the program.
      constexpr std::string_view kSlotPrefix = "program_exercise_slot";
      if (error.source.has_value() && error.source->starts_with(kSlotPrefix)) {
        error.source =
            indexed_field("program.split_days", day_idx, indexed_field("slots", slot_idx, "")) +
            error.source->substr(kSlotPrefix.size());
      }
      return ws::unexpected_error(std::move(error));
    }
  }
  return validate_superset_groups(day, day_idx);
}

[[nodiscard]] CoreResult<void> validate_slot_superset_group(const ProgramExerciseSlot& slot) {
  if (slot.superset_group_id.has_value() && is_blank(*slot.superset_group_id)) {
    return ws::unexpected_error(CoreErrorCode::kInvalidField,
                                "program_exercise_slot.superset_group_id must be non-empty when "
                                "set",
                                "program_exercise_slot.superset_group_id");
  }
  if (slot.structural_type == ExerciseStructuralType::kSuperset &&
      !slot.superset_group_id.has_value()) {
    return ws::unexpected_error(CoreErrorCode::kInvalidDomainInvariant,
                                "superset structural_type requires a non-empty superset_group_id",
                                "program_exercise_slot.superset_group_id");
  }
  if (slot.structural_type != ExerciseStructuralType::kSuperset &&
      slot.superset_group_id.has_value()) {
    return ws::unexpected_error(CoreErrorCode::kInvalidDomainInvariant,
                                "superset_group_id is only allowed on superset slots",
                                "program_exercise_slot.superset_group_id");
  }
  return {};
}

[[nodiscard]] CoreResult<void> validate_benchmark_slot(const ProgramExerciseSlot& slot,
                                                       bool exercise_is_benchmark_eligible) {
  if (slot.structural_type != ExerciseStructuralType::kStandard) {
    return ws::unexpected_error(CoreErrorCode::kBenchmarkEligibilityViolation,
                                "is_benchmark requires structural_type to be kStandard",
                                "program_exercise_slot.is_benchmark",
                                {"field=structural_type", "slot_id=" + slot.id});
  }
  if (!exercise_is_benchmark_eligible) {
    return ws::unexpected_error(
        CoreErrorCode::kBenchmarkEligibilityViolation,
        "is_benchmark requires exercise_is_benchmark_eligible to be true",
        "program_exercise_slot.is_benchmark",
        {"field=exercise_is_benchmark_eligible", "exercise_ref_id=" + slot.exercise_ref_id});
  }
  if (slot.default_intensifier != IntensifierType::kNone &&
      slot.default_intensifier != IntensifierType::kUnspecified) {
    return ws::unexpected_error(CoreErrorCode::kBenchmarkEligibilityViolation,
                                "is_benchmark requires default_intensifier to be kNone",
                                "program_exercise_slot.is_benchmark",
                                {"field=default_intensifier", "slot_id=" + slot.id});
  }
  return {};
}

}  // namespace

CoreResult<void> validate_master_exercise(const MasterExercise& exercise) {
  if (is_blank(exercise.id)) {
    return ws::unexpected_error(CoreErrorCode::kInvalidField,
                                "master_exercise.id must be non-empty", "master_exercise.id");
  }
  if (is_blank(exercise.canonical_name)) {
    return ws::unexpected_error(CoreErrorCode::kInvalidField,
                                "master_exercise.canonical_name must be non-empty",
                                "master_exercise.canonical_name");
  }
  if (exercise.movement_pattern == MovementPattern::kUnspecified) {
    return ws::unexpected_error(CoreErrorCode::kInvalidField,
                                "master_exercise.movement_pattern must not be unspecified",
                                "master_exercise.movement_pattern");
  }
  if (exercise.equipment_category == EquipmentCategory::kUnspecified) {
    return ws::unexpected_error(CoreErrorCode::kInvalidField,
                                "master_exercise.equipment_category must not be unspecified",
                                "master_exercise.equipment_category");
  }
  if (is_blank(exercise.primary_muscle_group_id)) {
    return ws::unexpected_error(CoreErrorCode::kInvalidField,
                                "master_exercise.primary_muscle_group_id must be non-empty",
                                "master_exercise.primary_muscle_group_id");
  }
  return validate_secondary_muscles(exercise.primary_muscle_group_id, exercise.secondary_muscles,
                                    "master_exercise.secondary_muscles");
}

CoreResult<void> validate_master_exercise_append_only(const MasterExercise& existing,
                                                      const MasterExercise& candidate) {
  if (auto valid = validate_master_exercise(candidate); !valid) {
    return valid;
  }
  if (existing.id != candidate.id) {
    return ws::unexpected_error(CoreErrorCode::kInvalidArgument,
                                "master_exercise append-only comparison requires matching ids",
                                "master_exercise.id");
  }
  if (existing != candidate) {
    return ws::unexpected_error(CoreErrorCode::kImmutableEntityViolation,
                                "MasterExercise is append-only and cannot be destructively "
                                "modified",
                                "master_exercise", {"id=" + existing.id});
  }
  return {};
}

CoreResult<void> validate_program_exercise_slot(const ProgramExerciseSlot& slot,
                                                bool exercise_is_benchmark_eligible) {
  if (is_blank(slot.id)) {
    return ws::unexpected_error(CoreErrorCode::kInvalidField,
                                "program_exercise_slot.id must be non-empty",
                                "program_exercise_slot.id");
  }
  if (is_blank(slot.split_day_id)) {
    return ws::unexpected_error(CoreErrorCode::kInvalidField,
                                "program_exercise_slot.split_day_id must be non-empty",
                                "program_exercise_slot.split_day_id");
  }
  if (slot.order_index < 0) {
    return ws::unexpected_error(CoreErrorCode::kInvalidField,
                                "program_exercise_slot.order_index must be >= 0",
                                "program_exercise_slot.order_index");
  }
  if (is_blank(slot.exercise_ref_id)) {
    return ws::unexpected_error(CoreErrorCode::kInvalidField,
                                "program_exercise_slot.exercise_ref_id must be non-empty",
                                "program_exercise_slot.exercise_ref_id");
  }
  if (slot.structural_type == ExerciseStructuralType::kUnspecified) {
    return ws::unexpected_error(CoreErrorCode::kInvalidField,
                                "program_exercise_slot.structural_type must not be unspecified",
                                "program_exercise_slot.structural_type");
  }
  if (auto group_res = validate_slot_superset_group(slot); !group_res) {
    return group_res;
  }
  if (slot.is_benchmark) {
    if (auto bench_res = validate_benchmark_slot(slot, exercise_is_benchmark_eligible);
        !bench_res) {
      return bench_res;
    }
  }
  if (slot.target_sets < 1 || slot.target_sets > kMaxTargetSets) {
    return ws::unexpected_error(CoreErrorCode::kInvalidField,
                                "program_exercise_slot.target_sets must be within [1, 20]",
                                "program_exercise_slot.target_sets");
  }
  if (auto rep_res = validate_target_rep_spec(slot.target_rep_spec); !rep_res) {
    return rep_res;
  }
  if (slot.starting_weight_kg.has_value()) {
    if (!std::isfinite(*slot.starting_weight_kg) || *slot.starting_weight_kg < 0.0 ||
        *slot.starting_weight_kg > kMaxWeightKg) {
      return ws::unexpected_error(
          CoreErrorCode::kInvalidDomainInvariant,
          "program_exercise_slot.starting_weight_kg must be finite and within [0.0, 2000.0]",
          "program_exercise_slot.starting_weight_kg");
    }
  }
  if (slot.weight_unit == WeightUnit::kUnspecified) {
    return ws::unexpected_error(CoreErrorCode::kInvalidField,
                                "program_exercise_slot.weight_unit must not be unspecified",
                                "program_exercise_slot.weight_unit");
  }
  if (slot.default_intensifier == IntensifierType::kUnspecified) {
    return ws::unexpected_error(CoreErrorCode::kInvalidField,
                                "program_exercise_slot.default_intensifier must not be unspecified",
                                "program_exercise_slot.default_intensifier");
  }
  return validate_planned_warmups(slot.planned_warmups);
}

CoreResult<void> validate_performed_set(const PerformedSet& set,
                                        ExerciseStructuralType structural_type) {
  if (is_blank(set.id)) {
    return ws::unexpected_error(CoreErrorCode::kInvalidField, "performed_set.id must be non-empty",
                                "performed_set.id");
  }
  if (is_blank(set.performed_exercise_id)) {
    return ws::unexpected_error(CoreErrorCode::kInvalidField,
                                "performed_set.performed_exercise_id must be non-empty",
                                "performed_set.performed_exercise_id");
  }
  if (set.set_index < 0) {
    return ws::unexpected_error(CoreErrorCode::kInvalidField,
                                "performed_set.set_index must be >= 0", "performed_set.set_index");
  }
  if (set.set_kind == SetKind::kUnspecified) {
    return ws::unexpected_error(CoreErrorCode::kInvalidField,
                                "performed_set.set_kind must not be unspecified",
                                "performed_set.set_kind");
  }
  if (structural_type == ExerciseStructuralType::kUnspecified) {
    return ws::unexpected_error(CoreErrorCode::kInvalidField,
                                "structural_type must not be unspecified",
                                "performed_exercise.structural_type");
  }
  if (set.rest_before_sec.has_value() && *set.rest_before_sec < 0) {
    return ws::unexpected_error(CoreErrorCode::kInvalidField,
                                "performed_set.rest_before_sec must be >= 0",
                                "performed_set.rest_before_sec");
  }
  if (set.set_duration_sec.has_value() && *set.set_duration_sec < 0) {
    return ws::unexpected_error(CoreErrorCode::kInvalidField,
                                "performed_set.set_duration_sec must be >= 0",
                                "performed_set.set_duration_sec");
  }
  if (set.avg_rep_time_sec.has_value()) {
    if (!std::isfinite(*set.avg_rep_time_sec) || *set.avg_rep_time_sec <= 0.0) {
      return ws::unexpected_error(CoreErrorCode::kInvalidDomainInvariant,
                                  "performed_set.avg_rep_time_sec must be finite and > 0.0 when "
                                  "set",
                                  "performed_set.avg_rep_time_sec");
    }
    if (!set.set_duration_sec.has_value() || *set.set_duration_sec <= 0) {
      return ws::unexpected_error(
          CoreErrorCode::kInvalidDomainInvariant,
          "performed_set.avg_rep_time_sec must be std::nullopt when set is untimed",
          "performed_set.avg_rep_time_sec");
    }
  }
  if (set.prescribed_target_snapshot.has_value()) {
    if (auto snap_res = validate_prescribed_target_snapshot(*set.prescribed_target_snapshot);
        !snap_res) {
      return snap_res;
    }
  }
  return validate_cluster_sequence(set, structural_type);
}

CoreResult<void> validate_schedule_adjustment(const ScheduleAdjustment& adjustment) {
  if (is_blank(adjustment.id)) {
    return ws::unexpected_error(CoreErrorCode::kInvalidScheduleAdjustment,
                                "schedule_adjustment.id must be non-empty",
                                "schedule_adjustment.id");
  }
  if (is_blank(adjustment.user_id)) {
    return ws::unexpected_error(CoreErrorCode::kInvalidScheduleAdjustment,
                                "schedule_adjustment.user_id must be non-empty",
                                "schedule_adjustment.user_id");
  }
  if (is_blank(adjustment.mesocycle_id)) {
    return ws::unexpected_error(CoreErrorCode::kInvalidScheduleAdjustment,
                                "schedule_adjustment.mesocycle_id must be non-empty",
                                "schedule_adjustment.mesocycle_id");
  }
  if (is_blank(adjustment.planned_split_day_id)) {
    return ws::unexpected_error(CoreErrorCode::kInvalidScheduleAdjustment,
                                "schedule_adjustment.planned_split_day_id must be non-empty",
                                "schedule_adjustment.planned_split_day_id");
  }
  if (!is_valid_iso_date(adjustment.occurred_date)) {
    return ws::unexpected_error(CoreErrorCode::kInvalidScheduleAdjustment,
                                "schedule_adjustment.occurred_date must be a valid YYYY-MM-DD date",
                                "schedule_adjustment.occurred_date",
                                {"occurred_date=" + adjustment.occurred_date});
  }
  if (adjustment.kind == ScheduleAdjustmentKind::kUnspecified) {
    return ws::unexpected_error(CoreErrorCode::kInvalidScheduleAdjustment,
                                "schedule_adjustment.kind must not be unspecified",
                                "schedule_adjustment.kind");
  }
  if (adjustment.resolution_mode == ScheduleResolutionMode::kUnspecified) {
    return ws::unexpected_error(CoreErrorCode::kInvalidScheduleAdjustment,
                                "schedule_adjustment.resolution_mode must not be unspecified",
                                "schedule_adjustment.resolution_mode");
  }

  if (adjustment.kind == ScheduleAdjustmentKind::kSkippedDay) {
    if (adjustment.resolution_mode == ScheduleResolutionMode::kReplaceMuscleGroup) {
      return ws::unexpected_error(
          CoreErrorCode::kInvalidScheduleAdjustment,
          "kSkippedDay must use kShiftSchedule, kSkipAndContinue, or kRedistributeUndertrained",
          "schedule_adjustment.resolution_mode");
    }
    return {};
  }

  if (adjustment.resolution_mode != ScheduleResolutionMode::kReplaceMuscleGroup) {
    return ws::unexpected_error(CoreErrorCode::kInvalidScheduleAdjustment,
                                "kMuscleGroupOverride requires resolution_mode kReplaceMuscleGroup",
                                "schedule_adjustment.resolution_mode");
  }
  if (!adjustment.replaced_muscle_group_id.has_value() ||
      is_blank(*adjustment.replaced_muscle_group_id)) {
    return ws::unexpected_error(
        CoreErrorCode::kInvalidScheduleAdjustment,
        "kMuscleGroupOverride requires a non-empty replaced_muscle_group_id",
        "schedule_adjustment.replaced_muscle_group_id");
  }
  if (!adjustment.substitute_muscle_group_id.has_value() ||
      is_blank(*adjustment.substitute_muscle_group_id)) {
    return ws::unexpected_error(
        CoreErrorCode::kInvalidScheduleAdjustment,
        "kMuscleGroupOverride requires a non-empty substitute_muscle_group_id",
        "schedule_adjustment.substitute_muscle_group_id");
  }
  if (*adjustment.replaced_muscle_group_id == *adjustment.substitute_muscle_group_id) {
    return ws::unexpected_error(
        CoreErrorCode::kInvalidScheduleAdjustment,
        "replaced_muscle_group_id and substitute_muscle_group_id must be distinct",
        "schedule_adjustment.substitute_muscle_group_id",
        {"muscle_group_id=" + *adjustment.replaced_muscle_group_id});
  }
  return {};
}

CoreResult<void> validate_program(
    const Program& program, const std::map<std::string, bool>& exercise_benchmark_eligibility) {
  if (is_blank(program.id)) {
    return ws::unexpected_error(CoreErrorCode::kInvalidField, "program.id must be non-empty",
                                "program.id");
  }
  if (is_blank(program.user_id)) {
    return ws::unexpected_error(CoreErrorCode::kInvalidField, "program.user_id must be non-empty",
                                "program.user_id");
  }
  if (program.version < 0) {
    return ws::unexpected_error(CoreErrorCode::kInvalidField, "program.version must be >= 0",
                                "program.version");
  }
  if (is_blank(program.name)) {
    return ws::unexpected_error(CoreErrorCode::kInvalidField, "program.name must be non-empty",
                                "program.name");
  }
  if (program.status == ProgramStatus::kUnspecified) {
    return ws::unexpected_error(CoreErrorCode::kInvalidField,
                                "program.status must not be unspecified", "program.status");
  }
  if (program.history_window_x < 1 || program.history_window_x > kMaxHistoryWindow) {
    return ws::unexpected_error(CoreErrorCode::kInvalidField,
                                "program.history_window_x must be within [1, 20]",
                                "program.history_window_x");
  }
  if (program.split_days.empty()) {
    return ws::unexpected_error(CoreErrorCode::kInvalidDomainInvariant,
                                "program.split_days must contain at least one split day",
                                "program.split_days");
  }

  std::set<std::string_view> seen_day_ids;
  std::set<std::int32_t> seen_day_indices;
  std::set<std::string_view> seen_slot_ids;

  for (std::size_t day_idx = 0; day_idx < program.split_days.size(); ++day_idx) {
    if (auto day_res = validate_split_day(program.split_days[day_idx], day_idx, program.id,
                                          exercise_benchmark_eligibility, seen_day_ids,
                                          seen_day_indices, seen_slot_ids);
        !day_res) {
      return day_res;
    }
  }

  if (program.active_mesocycle.has_value()) {
    return validate_mesocycle(*program.active_mesocycle, program.id, program.user_id);
  }
  return {};
}

}  // namespace lift_lab::core
