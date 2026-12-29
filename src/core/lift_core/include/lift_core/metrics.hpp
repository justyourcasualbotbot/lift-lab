#ifndef LIFT_CORE_METRICS_HPP_
#define LIFT_CORE_METRICS_HPP_

#include <cstdint>
#include <optional>

#include "lift_core/core_types.hpp"

namespace lift_lab::core {

inline constexpr double kKgPerLb = 0.45359237;
inline constexpr double kEpleyDivisor = 30.0;
inline constexpr std::int32_t kMinE1rmReps = 1;
inline constexpr std::int32_t kMaxE1rmReps = 30;
inline constexpr double kMinRir = 0.0;
inline constexpr double kMaxRir = 10.0;

struct QuantizedLoad {
  double canonical_kg{0.0};
  double display_value{0.0};
  WeightUnit display_unit{WeightUnit::kKg};
  double increment_value{0.0};

  [[nodiscard]] bool operator==(const QuantizedLoad&) const = default;
};

[[nodiscard]] constexpr double kg_to_lb(double kg) noexcept { return kg / kKgPerLb; }

[[nodiscard]] constexpr double lb_to_kg(double lb) noexcept { return lb * kKgPerLb; }

// Pure deterministic Epley e1RM estimator.
// Returns exact weight_kg when reps == 1 and rir is unset or 0.0.
// Supports optional RIR adjustment via effective_reps = reps + rir.
[[nodiscard]] CoreResult<double> estimate_e1rm_kg(double weight_kg, std::int32_t reps,
                                                  std::optional<double> rir = std::nullopt);

// Returns std::nullopt (distinct from 0.0) when untimed or total_working_reps
// <= 0.
[[nodiscard]] constexpr std::optional<double> compute_avg_rep_time_sec(
    std::optional<std::int32_t> set_duration_sec, std::int32_t total_working_reps) noexcept {
  if (!set_duration_sec.has_value() || *set_duration_sec <= 0 || total_working_reps <= 0) {
    return std::nullopt;
  }
  return static_cast<double>(*set_duration_sec) / static_cast<double>(total_working_reps);
}

// A working set with at least one completed rep. A set with 0 reps is a missed
// lift: it is stored, but does not count as training volume.
[[nodiscard]] bool counts_as_working_set(const PerformedSet& set) noexcept;

// Overload operating on a PerformedSet. Warmup sets return std::nullopt.
[[nodiscard]] std::optional<double> compute_avg_rep_time_sec(const PerformedSet& set) noexcept;

// Quantizes target_load_kg to the nearest positive equipment increment in the
// requested unit, returning canonical kg and display value in that unit.
[[nodiscard]] CoreResult<QuantizedLoad> quantize_load_kg(double target_load_kg,
                                                         double increment_in_unit, WeightUnit unit);

}  // namespace lift_lab::core

#endif  // LIFT_CORE_METRICS_HPP_
