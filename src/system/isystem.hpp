#ifndef LIFT_LAB_SYSTEM_ISYSTEM_HPP_
#define LIFT_LAB_SYSTEM_ISYSTEM_HPP_

#include <ws/error/error.h>

#include <cstdint>
#include <string>
#include <string_view>

namespace lift_lab {

enum class SystemErrorCode : std::uint8_t {
  InvalidState,
  InvalidConfig,
  StartupFailed,
  ShutdownFailed,
  BusError,
  IoError,
  ValidationFailed,
  InternalError,
};

using SystemError = ws::Error<SystemErrorCode>;

template <typename T>
using SystemResult = ws::Result<T, SystemErrorCode>;

[[nodiscard]] constexpr std::string_view to_string(SystemErrorCode code) noexcept {
  switch (code) {
    case SystemErrorCode::InvalidState:
      return "InvalidState";
    case SystemErrorCode::InvalidConfig:
      return "InvalidConfig";
    case SystemErrorCode::StartupFailed:
      return "StartupFailed";
    case SystemErrorCode::ShutdownFailed:
      return "ShutdownFailed";
    case SystemErrorCode::BusError:
      return "BusError";
    case SystemErrorCode::IoError:
      return "IoError";
    case SystemErrorCode::ValidationFailed:
      return "ValidationFailed";
    case SystemErrorCode::InternalError:
      return "InternalError";
  }
  return "UnknownSystemErrorCode";
}

[[nodiscard]] inline std::string format_system_error(const SystemError& error) {
  return ws::format_error(error, [](SystemErrorCode code) { return to_string(code); });
}

enum class HealthStatus : std::uint8_t {
  Stopped,
  Starting,
  Healthy,
  Degraded,
  Failed,
};

[[nodiscard]] constexpr std::string_view to_string(HealthStatus status) noexcept {
  switch (status) {
    case HealthStatus::Stopped:
      return "stopped";
    case HealthStatus::Starting:
      return "starting";
    case HealthStatus::Healthy:
      return "healthy";
    case HealthStatus::Degraded:
      return "degraded";
    case HealthStatus::Failed:
      return "failed";
  }
  return "unknown";
}

struct Health {
  HealthStatus status = HealthStatus::Stopped;
  std::string detail{};

  [[nodiscard]] bool operator==(const Health&) const = default;
};

class ISystem {
 public:
  ISystem() = default;
  virtual ~ISystem() = default;

  ISystem(const ISystem&) = delete;
  ISystem& operator=(const ISystem&) = delete;
  ISystem(ISystem&&) = delete;
  ISystem& operator=(ISystem&&) = delete;

  [[nodiscard]] virtual std::string_view name() const noexcept = 0;
  [[nodiscard]] virtual SystemResult<void> start() = 0;
  [[nodiscard]] virtual SystemResult<void> stop() = 0;
  [[nodiscard]] virtual Health health() const = 0;
};

}  // namespace lift_lab

#endif  // LIFT_LAB_SYSTEM_ISYSTEM_HPP_
