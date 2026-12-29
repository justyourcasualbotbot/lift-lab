#include "lift_core/balance.hpp"

#include <algorithm>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <map>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <vector>

#include "lift_core/metrics.hpp"

namespace lift_lab::core {

namespace {

constexpr double kMinSecondaryWeight = 0.0;
constexpr double kMaxSecondaryWeight = 1.0;
constexpr std::int32_t kTenthsScale = 10;

[[nodiscard]] bool is_blank(std::string_view text) noexcept {
  return std::ranges::all_of(
      text, [](unsigned char ch) { return ch == ' ' || ch == '\t' || ch == '\r' || ch == '\n'; });
}

void append_clause(std::string& reason, std::string_view clause) {
  if (!reason.empty()) {
    reason.append("; ");
  }
  reason.append(clause);
}

// Formats a non-negative double to 1 decimal place without iostreams/locale.
[[nodiscard]] std::string format_one_decimal(double value) {
  const auto scaled = static_cast<std::int64_t>(std::llround(value * kTenthsScale));
  const std::int64_t whole = scaled / kTenthsScale;
  const std::int64_t frac = (scaled >= 0) ? (scaled % kTenthsScale) : (-(scaled % kTenthsScale));
  return std::to_string(whole) + "." + std::to_string(frac);
}

[[nodiscard]] BalanceGuardrailThresholds resolve_thresholds(const MuscleGroupBalanceInput& input,
                                                            const MuscleGroup& muscle) {
  if (const auto iter = input.thresholds_by_muscle_group.find(muscle.id);
      iter != input.thresholds_by_muscle_group.end()) {
    return iter->second;
  }
  BalanceGuardrailThresholds resolved = input.default_thresholds;
  if (muscle.default_min_freq_per_week > 0) {
    resolved.min_freq_per_week = muscle.default_min_freq_per_week;
  }
  if (muscle.default_max_freq_per_week > 0) {
    resolved.max_freq_per_week = muscle.default_max_freq_per_week;
  }
  if (muscle.default_recovery_hours > 0) {
    resolved.recovery_hours = muscle.default_recovery_hours;
  }
  return resolved;
}

[[nodiscard]] CoreResult<void> validate_thresholds(const BalanceGuardrailThresholds& thresholds,
                                                   std::string_view muscle_group_id) {
  if (thresholds.min_freq_per_week < 0 || thresholds.max_freq_per_week < 1 ||
      thresholds.max_freq_per_week < thresholds.min_freq_per_week) {
    return ws::unexpected_error(
        CoreErrorCode::kInvalidBalanceInput, "frequency guardrail thresholds are invalid",
        "balance.thresholds.freq_per_week", {"muscle_group_id=" + std::string(muscle_group_id)});
  }
  if (thresholds.recovery_hours < 0) {
    return ws::unexpected_error(CoreErrorCode::kInvalidBalanceInput, "recovery_hours must be >= 0",
                                "balance.thresholds.recovery_hours",
                                {"muscle_group_id=" + std::string(muscle_group_id)});
  }
  if (!std::isfinite(thresholds.min_effective_sets_per_week) ||
      thresholds.min_effective_sets_per_week < 0.0 ||
      !std::isfinite(thresholds.max_effective_sets_per_week) ||
      thresholds.max_effective_sets_per_week <= 0.0 ||
      thresholds.max_effective_sets_per_week < thresholds.min_effective_sets_per_week) {
    return ws::unexpected_error(CoreErrorCode::kInvalidBalanceInput,
                                "effective set guardrail thresholds are invalid",
                                "balance.thresholds.effective_sets_per_week",
                                {"muscle_group_id=" + std::string(muscle_group_id)});
  }
  if (!std::isfinite(thresholds.approaching_limit_ratio) ||
      thresholds.approaching_limit_ratio <= 0.0 || thresholds.approaching_limit_ratio > 1.0) {
    return ws::unexpected_error(CoreErrorCode::kInvalidBalanceInput,
                                "approaching_limit_ratio must be finite and within (0.0, 1.0]",
                                "balance.thresholds.approaching_limit_ratio",
                                {"muscle_group_id=" + std::string(muscle_group_id)});
  }
  return {};
}

[[nodiscard]] CoreResult<void> validate_attribution(const ExerciseMuscleAttribution& attribution,
                                                    std::string_view exercise_ref_id) {
  if (is_blank(attribution.primary_muscle_group_id)) {
    return ws::unexpected_error(CoreErrorCode::kInvalidBalanceInput,
                                "exercise primary_muscle_group_id must be non-empty",
                                "balance.exercise_attributions.primary_muscle_group_id",
                                {"exercise_ref_id=" + std::string(exercise_ref_id)});
  }
  std::set<std::string_view> seen;
  for (const auto& secondary : attribution.secondary_muscles) {
    if (is_blank(secondary.muscle_group_id) ||
        secondary.muscle_group_id == attribution.primary_muscle_group_id ||
        !seen.insert(secondary.muscle_group_id).second) {
      return ws::unexpected_error(CoreErrorCode::kInvalidBalanceInput,
                                  "exercise secondary muscle_group_id must be non-empty and "
                                  "distinct",
                                  "balance.exercise_attributions.secondary_muscles",
                                  {"exercise_ref_id=" + std::string(exercise_ref_id)});
    }
    if (!std::isfinite(secondary.volume_weight) || secondary.volume_weight <= kMinSecondaryWeight ||
        secondary.volume_weight > kMaxSecondaryWeight) {
      return ws::unexpected_error(
          CoreErrorCode::kInvalidBalanceInput,
          "secondary muscle volume_weight must be finite and within (0.0, 1.0]",
          "balance.exercise_attributions.secondary_muscles.volume_weight",
          {"exercise_ref_id=" + std::string(exercise_ref_id)});
    }
  }
  return {};
}

[[nodiscard]] CoreResult<std::map<std::string, BalanceGuardrailThresholds>> validate_balance_input(
    const MuscleGroupBalanceInput& input) {
  if (is_blank(input.user_id)) {
    return ws::unexpected_error(CoreErrorCode::kInvalidBalanceInput,
                                "balance input user_id must be non-empty", "balance.user_id");
  }
  if (input.muscle_groups.empty()) {
    return ws::unexpected_error(CoreErrorCode::kInvalidBalanceInput,
                                "balance input muscle_groups must be non-empty",
                                "balance.muscle_groups");
  }

  std::map<std::string, BalanceGuardrailThresholds> resolved_map;
  for (const auto& muscle : input.muscle_groups) {
    if (is_blank(muscle.id)) {
      return ws::unexpected_error(CoreErrorCode::kInvalidBalanceInput,
                                  "muscle_group.id must be non-empty", "balance.muscle_groups.id");
    }
    const BalanceGuardrailThresholds resolved = resolve_thresholds(input, muscle);
    if (auto thresh_res = validate_thresholds(resolved, muscle.id); !thresh_res) {
      return ws::unexpected_error(thresh_res.error());
    }
    if (!resolved_map.emplace(muscle.id, resolved).second) {
      return ws::unexpected_error(CoreErrorCode::kInvalidBalanceInput,
                                  "duplicate muscle_group.id in balance input",
                                  "balance.muscle_groups.id", {"muscle_group_id=" + muscle.id});
    }
  }
  return resolved_map;
}

struct GuardrailAssessment {
  MuscleGuardrailStatus status{MuscleGuardrailStatus::kOptimal};
  std::string reason;
};

[[nodiscard]] std::optional<GuardrailAssessment> assess_over_trained(
    std::int32_t sessions_7d, double effective_sets_7d,
    const BalanceGuardrailThresholds& thresholds) {
  const bool over_sets = effective_sets_7d > thresholds.max_effective_sets_per_week;
  const bool over_freq = sessions_7d > thresholds.max_freq_per_week;
  if (!over_sets && !over_freq) {
    return std::nullopt;
  }
  std::string reason;
  if (over_sets) {
    append_clause(reason, "Effective sets (" + format_one_decimal(effective_sets_7d) +
                              ") exceed weekly maximum (" +
                              format_one_decimal(thresholds.max_effective_sets_per_week) + ")");
  }
  if (over_freq) {
    append_clause(reason, "Weekly frequency (" + std::to_string(sessions_7d) +
                              " sessions) exceeds maximum (" +
                              std::to_string(thresholds.max_freq_per_week) + ")");
  }
  return GuardrailAssessment{.status = MuscleGuardrailStatus::kOverTrained,
                             .reason = std::move(reason)};
}

[[nodiscard]] std::optional<GuardrailAssessment> assess_approaching_limit(
    std::int32_t sessions_7d, double effective_sets_7d, std::optional<double> hours_since_last_hit,
    const BalanceGuardrailThresholds& thresholds) {
  const double approaching_sets_threshold =
      thresholds.max_effective_sets_per_week * thresholds.approaching_limit_ratio;
  const bool approaching_sets = effective_sets_7d >= approaching_sets_threshold;
  const bool at_max_freq = (sessions_7d == thresholds.max_freq_per_week) &&
                           (thresholds.max_freq_per_week > thresholds.min_freq_per_week) &&
                           (effective_sets_7d >= thresholds.min_effective_sets_per_week);
  const bool recovery_tight_at_cap =
      hours_since_last_hit.has_value() &&
      (*hours_since_last_hit < static_cast<double>(thresholds.recovery_hours)) &&
      (sessions_7d >= thresholds.max_freq_per_week);
  if (!approaching_sets && !at_max_freq && !recovery_tight_at_cap) {
    return std::nullopt;
  }
  std::string reason;
  if (approaching_sets) {
    append_clause(reason, "Effective sets (" + format_one_decimal(effective_sets_7d) +
                              ") are approaching weekly maximum (" +
                              format_one_decimal(thresholds.max_effective_sets_per_week) + ")");
  }
  if (at_max_freq) {
    append_clause(reason, "Weekly frequency (" + std::to_string(sessions_7d) +
                              " sessions) is at weekly limit (" +
                              std::to_string(thresholds.max_freq_per_week) + ")");
  }
  if (recovery_tight_at_cap) {
    append_clause(reason, "Within " + std::to_string(thresholds.recovery_hours) +
                              "h recovery window at weekly frequency limit");
  }
  return GuardrailAssessment{.status = MuscleGuardrailStatus::kApproachingLimit,
                             .reason = std::move(reason)};
}

[[nodiscard]] std::optional<GuardrailAssessment> assess_under_trained(
    std::int32_t sessions_7d, double effective_sets_7d,
    const BalanceGuardrailThresholds& thresholds) {
  const bool under_sets = effective_sets_7d < thresholds.min_effective_sets_per_week;
  const bool under_freq = sessions_7d < thresholds.min_freq_per_week;
  if (!under_sets && !under_freq) {
    return std::nullopt;
  }
  std::string reason;
  if (under_sets) {
    append_clause(reason, "Effective sets (" + format_one_decimal(effective_sets_7d) +
                              ") below weekly minimum (" +
                              format_one_decimal(thresholds.min_effective_sets_per_week) + ")");
  }
  if (under_freq) {
    append_clause(reason, "Weekly frequency (" + std::to_string(sessions_7d) +
                              " sessions) below minimum (" +
                              std::to_string(thresholds.min_freq_per_week) + ")");
  }
  return GuardrailAssessment{.status = MuscleGuardrailStatus::kUnderTrained,
                             .reason = std::move(reason)};
}

[[nodiscard]] GuardrailAssessment classify_guardrail(std::int32_t sessions_7d,
                                                     double effective_sets_7d,
                                                     std::optional<double> hours_since_last_hit,
                                                     const BalanceGuardrailThresholds& thresholds) {
  if (auto over = assess_over_trained(sessions_7d, effective_sets_7d, thresholds); over) {
    return *over;
  }
  if (auto approaching = assess_approaching_limit(sessions_7d, effective_sets_7d,
                                                  hours_since_last_hit, thresholds);
      approaching) {
    return *approaching;
  }
  if (auto under = assess_under_trained(sessions_7d, effective_sets_7d, thresholds); under) {
    return *under;
  }
  return GuardrailAssessment{
      .status = MuscleGuardrailStatus::kOptimal,
      .reason = "Optimal weekly balance (" + format_one_decimal(effective_sets_7d) +
                " effective sets, " + std::to_string(sessions_7d) + " sessions)",
  };
}

struct MuscleAccumulator {
  double effective_sets{0.0};
  std::set<std::size_t> session_indices;
  std::optional<TimestampMs> last_hit_epoch_ms;
};

[[nodiscard]] std::int32_t count_working_sets(const PerformedExercise& performed_ex) noexcept {
  std::int32_t working_sets = 0;
  for (const auto& set : performed_ex.sets) {
    if (counts_as_working_set(set)) {
      ++working_sets;
    }
  }
  return working_sets;
}

void apply_attribution_hit(std::map<std::string, MuscleAccumulator>& accumulators,
                           const ExerciseMuscleAttribution& attribution, std::int32_t working_sets,
                           std::size_t session_idx, std::optional<TimestampMs> session_ts,
                           bool count_in_window) {
  const auto record_hit = [&](const std::string& muscle_id, double weight_per_set) {
    auto acc_it = accumulators.find(muscle_id);
    if (acc_it == accumulators.end()) {
      return;
    }
    auto& acc = acc_it->second;
    if (session_ts.has_value() &&
        (!acc.last_hit_epoch_ms.has_value() || *session_ts > *acc.last_hit_epoch_ms)) {
      acc.last_hit_epoch_ms = session_ts;
    }
    if (count_in_window) {
      acc.effective_sets += static_cast<double>(working_sets) * weight_per_set;
      acc.session_indices.insert(session_idx);
    }
  };

  record_hit(attribution.primary_muscle_group_id, kPrimaryEffectiveSetWeight);
  for (const auto& secondary : attribution.secondary_muscles) {
    record_hit(secondary.muscle_group_id, secondary.volume_weight);
  }
}

[[nodiscard]] CoreResult<const ExerciseMuscleAttribution*> lookup_valid_attribution(
    const MuscleGroupBalanceInput& input, const std::string& exercise_ref_id,
    std::string_view error_source) {
  const auto attr_it = input.exercise_attributions.find(exercise_ref_id);
  if (attr_it == input.exercise_attributions.end()) {
    return ws::unexpected_error(CoreErrorCode::kInvalidBalanceInput,
                                "unknown exercise_ref_id in exercise_attributions", error_source,
                                {"exercise_ref_id=" + exercise_ref_id});
  }
  if (auto attr_valid = validate_attribution(attr_it->second, exercise_ref_id); !attr_valid) {
    return ws::unexpected_error(attr_valid.error());
  }
  return &attr_it->second;
}

[[nodiscard]] CoreResult<void> accumulate_session(
    const MuscleGroupBalanceInput& input, const WorkoutSession& session, std::size_t session_idx,
    TimestampMs window_start, std::map<std::string, MuscleAccumulator>& accumulators) {
  const TimestampMs session_ts =
      session.completed_at_epoch_ms.value_or(session.started_at_epoch_ms);
  if (session_ts > input.as_of_epoch_ms) {
    return {};
  }
  const bool in_rolling_window = session_ts >= window_start;

  for (const auto& performed_ex : session.exercises) {
    const std::int32_t working_sets = count_working_sets(performed_ex);
    if (working_sets == 0) {
      continue;
    }
    auto attr_res = lookup_valid_attribution(input, performed_ex.actual_exercise_ref_id,
                                             "workout_session.exercises.actual_exercise_ref_id");
    if (!attr_res) {
      return ws::unexpected_error(attr_res.error());
    }
    apply_attribution_hit(accumulators, **attr_res, working_sets, session_idx, session_ts,
                          in_rolling_window);
  }
  return {};
}

[[nodiscard]] CoreResult<void> accumulate_split_day(
    const MuscleGroupBalanceInput& input, const WorkoutSplitDay& day, std::size_t day_idx,
    std::map<std::string, MuscleAccumulator>& accumulators) {
  for (const auto& slot : day.slots) {
    if (slot.target_sets < 0) {
      return ws::unexpected_error(CoreErrorCode::kInvalidBalanceInput,
                                  "program slot target_sets must be >= 0",
                                  "program.split_days.slots.target_sets", {"slot_id=" + slot.id});
    }
    if (slot.target_sets == 0) {
      continue;
    }
    auto attr_res = lookup_valid_attribution(input, slot.exercise_ref_id,
                                             "program.split_days.slots.exercise_ref_id");
    if (!attr_res) {
      return ws::unexpected_error(attr_res.error());
    }
    apply_attribution_hit(accumulators, **attr_res, slot.target_sets, day_idx, std::nullopt, true);
  }
  return {};
}

[[nodiscard]] std::vector<MuscleGroupBalanceState> materialize_balance_states(
    const MuscleGroupBalanceInput& input,
    const std::map<std::string, MuscleAccumulator>& accumulators,
    const std::map<std::string, BalanceGuardrailThresholds>& resolved_thresholds,
    bool compute_recency) {
  std::vector<MuscleGroupBalanceState> results;
  results.reserve(input.muscle_groups.size());

  for (const auto& muscle : input.muscle_groups) {
    const auto acc_it = accumulators.find(muscle.id);
    const auto thresh_it = resolved_thresholds.find(muscle.id);
    if (acc_it == accumulators.end() || thresh_it == resolved_thresholds.end()) {
      continue;
    }
    const auto& acc = acc_it->second;
    const auto& thresholds = thresh_it->second;
    const auto sessions_7d = static_cast<std::int32_t>(acc.session_indices.size());

    std::int32_t days_since_last_hit = kNeverHitDays;
    std::optional<double> hours_since_last_hit = std::nullopt;
    if (compute_recency && acc.last_hit_epoch_ms.has_value()) {
      const std::int64_t elapsed_ms = input.as_of_epoch_ms - *acc.last_hit_epoch_ms;
      days_since_last_hit = static_cast<std::int32_t>(elapsed_ms / kMsPerDay);
      hours_since_last_hit = static_cast<double>(elapsed_ms) / static_cast<double>(kMsPerHour);
    }

    const GuardrailAssessment assessment =
        classify_guardrail(sessions_7d, acc.effective_sets, hours_since_last_hit, thresholds);

    results.push_back(MuscleGroupBalanceState{
        .user_id = input.user_id,
        .muscle_group_id = muscle.id,
        .rolling_7d_sessions = sessions_7d,
        .days_since_last_hit = days_since_last_hit,
        .rolling_7d_effective_sets = acc.effective_sets,
        .rolling_7d_effective_load = std::nullopt,
        .guardrail_status = assessment.status,
        .guardrail_reason = assessment.reason,
    });
  }
  return results;
}

// Overlay values replace the master's. A new primary muscle is dropped from the
// inherited secondaries; a custom exercise has no master to inherit from.
[[nodiscard]] ExerciseMuscleAttribution attribute_overlay(
    const UserExerciseOverlay& overlay,
    const std::map<std::string_view, const MasterExercise*>& master_by_id) {
  if (overlay.is_custom) {
    return ExerciseMuscleAttribution{
        .primary_muscle_group_id = overlay.custom_primary_muscle_id.value_or(std::string{}),
        .secondary_muscles = overlay.custom_secondary_muscles,
    };
  }

  const std::string_view lookup_id = overlay.master_exercise_id.has_value()
                                         ? std::string_view(*overlay.master_exercise_id)
                                         : std::string_view(overlay.exercise_ref_id);
  ExerciseMuscleAttribution attribution{};
  if (const auto master = master_by_id.find(lookup_id); master != master_by_id.end()) {
    attribution = make_exercise_attribution(*master->second);
  }
  if (overlay.custom_primary_muscle_id.has_value() &&
      !is_blank(*overlay.custom_primary_muscle_id)) {
    attribution.primary_muscle_group_id = *overlay.custom_primary_muscle_id;
    if (overlay.custom_secondary_muscles.empty()) {
      std::erase_if(attribution.secondary_muscles, [&](const SecondaryMuscleWeight& item) {
        return item.muscle_group_id == attribution.primary_muscle_group_id;
      });
    }
  }
  if (!overlay.custom_secondary_muscles.empty()) {
    attribution.secondary_muscles = overlay.custom_secondary_muscles;
  }
  return attribution;
}

}  // namespace

ExerciseMuscleAttribution make_exercise_attribution(const MasterExercise& exercise) {
  return ExerciseMuscleAttribution{
      .primary_muscle_group_id = exercise.primary_muscle_group_id,
      .secondary_muscles = exercise.secondary_muscles,
  };
}

std::map<std::string, ExerciseMuscleAttribution> make_effective_attributions(
    const std::vector<MasterExercise>& master_exercises,
    const std::vector<UserExerciseOverlay>& overlays) {
  std::map<std::string, ExerciseMuscleAttribution> attributions;
  std::map<std::string_view, const MasterExercise*> master_by_id;
  for (const auto& exercise : master_exercises) {
    master_by_id.emplace(exercise.id, &exercise);
    attributions[exercise.id] = make_exercise_attribution(exercise);
  }
  for (const auto& overlay : overlays) {
    attributions[overlay.exercise_ref_id] = attribute_overlay(overlay, master_by_id);
  }
  return attributions;
}

CoreResult<std::vector<MuscleGroupBalanceState>> compute_rolling_7d_balance(
    const MuscleGroupBalanceInput& input, const std::vector<WorkoutSession>& sessions) {
  auto thresholds_res = validate_balance_input(input);
  if (!thresholds_res) {
    return ws::unexpected_error(thresholds_res.error());
  }

  std::map<std::string, MuscleAccumulator> accumulators;
  for (const auto& muscle : input.muscle_groups) {
    accumulators.emplace(muscle.id, MuscleAccumulator{});
  }

  const TimestampMs window_start = input.as_of_epoch_ms - kRollingWindowMs;
  for (std::size_t session_idx = 0; session_idx < sessions.size(); ++session_idx) {
    if (sessions[session_idx].user_id != input.user_id) {
      return ws::unexpected_error(CoreErrorCode::kInvalidBalanceInput,
                                  "workout_session.user_id must match balance input user_id",
                                  "workout_session.user_id",
                                  {"session_id=" + sessions[session_idx].id});
    }
    if (auto res = accumulate_session(input, sessions[session_idx], session_idx, window_start,
                                      accumulators);
        !res) {
      return ws::unexpected_error(res.error());
    }
  }
  return materialize_balance_states(input, accumulators, *thresholds_res, true);
}

CoreResult<std::vector<MuscleGroupBalanceState>> compute_planned_program_balance(
    const MuscleGroupBalanceInput& input, const Program& program) {
  auto thresholds_res = validate_balance_input(input);
  if (!thresholds_res) {
    return ws::unexpected_error(thresholds_res.error());
  }

  std::map<std::string, MuscleAccumulator> accumulators;
  for (const auto& muscle : input.muscle_groups) {
    accumulators.emplace(muscle.id, MuscleAccumulator{});
  }

  if (program.user_id != input.user_id) {
    return ws::unexpected_error(CoreErrorCode::kInvalidBalanceInput,
                                "program.user_id must match balance input user_id",
                                "program.user_id");
  }

  for (std::size_t day_idx = 0; day_idx < program.split_days.size(); ++day_idx) {
    if (auto res = accumulate_split_day(input, program.split_days[day_idx], day_idx, accumulators);
        !res) {
      return ws::unexpected_error(res.error());
    }
  }
  return materialize_balance_states(input, accumulators, *thresholds_res, false);
}

}  // namespace lift_lab::core
