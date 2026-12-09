#ifndef LIFT_LAB_USER_USER_API_H_
#define LIFT_LAB_USER_USER_API_H_

#include <user/user_types.h>
#include <ws/error/error.h>

#include <cstdint>
#include <memory>
#include <optional>
#include <string>
#include <string_view>

namespace lift_lab {

enum class AppErrorCode : std::uint8_t {
  InvalidState,
  InvalidConfig,
  StartupFailed,
  ShutdownFailed,
  BusError,
  InternalError,
};

using AppError = ws::Error<AppErrorCode>;

template <typename T>
using AppResult = ws::Result<T, AppErrorCode>;

[[nodiscard]] constexpr std::string_view to_string(AppErrorCode code) noexcept {
  switch (code) {
    case AppErrorCode::InvalidState:
      return "InvalidState";
    case AppErrorCode::InvalidConfig:
      return "InvalidConfig";
    case AppErrorCode::StartupFailed:
      return "StartupFailed";
    case AppErrorCode::ShutdownFailed:
      return "ShutdownFailed";
    case AppErrorCode::BusError:
      return "BusError";
    case AppErrorCode::InternalError:
      return "InternalError";
  }
  return "UnknownAppErrorCode";
}

[[nodiscard]] inline std::string format_app_error(const AppError& error) {
  return ws::format_error(error, [](AppErrorCode code) { return to_string(code); });
}

enum class AppLifecycleState : std::uint8_t {
  Stopped,
  Starting,
  Running,
  Stopping,
  Failed,
};

[[nodiscard]] constexpr std::string_view to_string(AppLifecycleState state) noexcept {
  switch (state) {
    case AppLifecycleState::Stopped:
      return "stopped";
    case AppLifecycleState::Starting:
      return "starting";
    case AppLifecycleState::Running:
      return "running";
    case AppLifecycleState::Stopping:
      return "stopping";
    case AppLifecycleState::Failed:
      return "failed";
  }
  return "unknown";
}

struct AppStatus {
  AppLifecycleState state = AppLifecycleState::Stopped;
  std::string bind_address{};
  std::uint16_t bound_port = 0;
  std::string auth_mode{};
  std::uint32_t healthy_systems = 0;
  std::uint32_t degraded_systems = 0;

  [[nodiscard]] bool operator==(const AppStatus&) const = default;
};

struct AppConfig {
  std::string config_path = "config/app.json";
  std::optional<std::string> user_config_path = std::nullopt;
  std::optional<std::string> bind_address_override = std::nullopt;
  std::optional<std::uint16_t> port_override = std::nullopt;
  std::optional<std::string> static_dist_dir_override = std::nullopt;
  std::optional<std::string> ui_config_path_override = std::nullopt;
  std::optional<std::string> data_dir_override = std::nullopt;
  bool apply_env_overrides = true;

  [[nodiscard]] bool operator==(const AppConfig&) const = default;
};

class App {
 public:
  explicit App(AppConfig config = {});
  ~App();

  App(const App&) = delete;
  App& operator=(const App&) = delete;
  App(App&&) = delete;
  App& operator=(App&&) = delete;

  [[nodiscard]] AppResult<void> start();
  [[nodiscard]] AppResult<void> stop();
  [[nodiscard]] AppStatus status() const;
  [[nodiscard]] std::uint16_t bound_port() const noexcept;

 private:
  struct Impl;
  std::unique_ptr<Impl> impl_;
};

}  // namespace lift_lab

#endif  // LIFT_LAB_USER_USER_API_H_
