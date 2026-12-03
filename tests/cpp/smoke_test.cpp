#include <ws/error/error.h>

#include <array>
#include <cstdint>
#include <limits>
#include <span>

namespace lift_lab::smoke {

enum class SmokeErrorCode : std::uint8_t {
  Overflow,
};

[[nodiscard]] constexpr ws::Result<int32_t, SmokeErrorCode> checked_sum(
    std::span<const int32_t> values) noexcept {
  int64_t total = 0;
  for (const int32_t value : values) {
    total += value;
  }
  if (total < std::numeric_limits<int32_t>::min() || total > std::numeric_limits<int32_t>::max()) {
    return ws::unexpected_error(SmokeErrorCode::Overflow);
  }
  return static_cast<int32_t>(total);
}

[[nodiscard]] int32_t toolchain_smoke_sum() noexcept;

#ifdef LIFT_LAB_SMOKE_LIB_ONLY
[[nodiscard]] int32_t toolchain_smoke_sum() noexcept {
  constexpr std::array<int32_t, 3> kSample{10, 20, 12};
  const auto result = checked_sum(kSample);
  return result.value_or(-1);
}
#endif

}  // namespace lift_lab::smoke

#ifndef LIFT_LAB_SMOKE_LIB_ONLY

#include <catch2/catch_test_macros.hpp>

TEST_CASE("C++23 toolchain smoke check", "[smoke]") {
  constexpr std::array<int32_t, 3> kSample{10, 20, 12};
  const auto sum = lift_lab::smoke::checked_sum(kSample);
  REQUIRE(sum.has_value());
  CHECK(*sum == 42);
  CHECK(lift_lab::smoke::toolchain_smoke_sum() == 42);

  constexpr std::array<int32_t, 2> kOverflow{std::numeric_limits<int32_t>::max(), 1};
  const auto overflow = lift_lab::smoke::checked_sum(kOverflow);
  REQUIRE(!overflow.has_value());
  CHECK(overflow.error().code == lift_lab::smoke::SmokeErrorCode::Overflow);
}

#endif  // !LIFT_LAB_SMOKE_LIB_ONLY
