#include "lift_core/metrics.hpp"

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <optional>

namespace lift_lab::core {

CoreResult<double> estimate_e1rm_kg(double weight_kg, std::int32_t reps,
                                    std::optional<double> rir) {
  if (!std::isfinite(weight_kg) || weight_kg < 0.0) {
    return ws::unexpected_error(CoreErrorCode::kInvalidMetricInput,
                                "weight_kg must be finite and >= 0.0", "weight_kg");
  }
  if (reps < kMinE1rmReps || reps > kMaxE1rmReps) {
    return ws::unexpected_error(CoreErrorCode::kInvalidMetricInput, "reps must be within [1, 30]",
                                "reps");
  }
  if (rir.has_value()) {
    if (!std::isfinite(*rir) || *rir < kMinRir || *rir > kMaxRir) {
      return ws::unexpected_error(CoreErrorCode::kInvalidMetricInput,
                                  "rir must be finite and within [0.0, 10.0]", "rir");
    }
  }

  const double rir_adjustment = rir.value_or(0.0);
  if (reps == 1 && rir_adjustment == 0.0) {
    return weight_kg;
  }
  const double effective_reps = static_cast<double>(reps) + rir_adjustment;
  const double estimate = weight_kg * (1.0 + (effective_reps / kEpleyDivisor));
  if (!std::isfinite(estimate)) {
    return ws::unexpected_error(CoreErrorCode::kInvalidMetricInput,
                                "weight_kg is too large for a finite e1RM estimate", "weight_kg");
  }
  return estimate;
}

bool counts_as_working_set(const PerformedSet& set) noexcept {
  return set.set_kind == SetKind::kWorking &&
         std::ranges::any_of(set.clusters, [](const SetClusterEntry& cluster) {
           return cluster.reps_completed > 0;
         });
}

std::optional<double> compute_avg_rep_time_sec(const PerformedSet& set) noexcept {
  if (set.set_kind != SetKind::kWorking) {
    return std::nullopt;
  }
  std::int64_t total_reps = 0;
  for (const auto& cluster : set.clusters) {
    if (cluster.reps_completed > 0) {
      total_reps += static_cast<std::int64_t>(cluster.reps_completed);
    }
  }
  if (total_reps <= 0 || !set.set_duration_sec.has_value() || *set.set_duration_sec <= 0) {
    return std::nullopt;
  }
  return static_cast<double>(*set.set_duration_sec) / static_cast<double>(total_reps);
}

CoreResult<QuantizedLoad> quantize_load_kg(double target_load_kg, double increment_in_unit,
                                           WeightUnit unit) {
  if (!std::isfinite(target_load_kg) || target_load_kg < 0.0) {
    return ws::unexpected_error(CoreErrorCode::kInvalidMetricInput,
                                "target_load_kg must be finite and >= 0.0", "target_load_kg");
  }
  if (!std::isfinite(increment_in_unit) || increment_in_unit <= 0.0) {
    return ws::unexpected_error(CoreErrorCode::kInvalidMetricInput,
                                "increment_in_unit must be finite and > 0.0", "increment_in_unit");
  }
  if (unit != WeightUnit::kKg && unit != WeightUnit::kLb) {
    return ws::unexpected_error(CoreErrorCode::kInvalidMetricInput,
                                "unit must be WeightUnit::kKg or WeightUnit::kLb", "unit");
  }

  const double target_in_unit =
      (unit == WeightUnit::kKg) ? target_load_kg : kg_to_lb(target_load_kg);
  const double quantized_steps = std::max(0.0, std::round(target_in_unit / increment_in_unit));
  const double display_value = quantized_steps * increment_in_unit;
  const double canonical_kg = (unit == WeightUnit::kKg) ? display_value : lb_to_kg(display_value);
  if (!std::isfinite(display_value) || !std::isfinite(canonical_kg)) {
    return ws::unexpected_error(CoreErrorCode::kInvalidMetricInput, "quantized load is not finite",
                                "target_load_kg");
  }

  return QuantizedLoad{
      .canonical_kg = canonical_kg,
      .display_value = display_value,
      .display_unit = unit,
      .increment_value = increment_in_unit,
  };
}

}  // namespace lift_lab::core
