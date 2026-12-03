#include <ws/bus/bus.h>

#include <atomic>
#include <charconv>
#include <cstdint>
#include <cstdlib>
#include <exception>
#include <filesystem>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <string_view>
#include <system_error>
#include <utility>

#include "system/isystem.hpp"
#include "systems/config/config_system.hpp"
#include "systems/transport/transport_system.hpp"
#include "user/user_api.h"

namespace lift_lab {

namespace {

[[nodiscard]] AppErrorCode map_system_error(SystemErrorCode code) noexcept {
  switch (code) {
    case SystemErrorCode::InvalidState:
      return AppErrorCode::InvalidState;
    case SystemErrorCode::InvalidConfig:
    case SystemErrorCode::ValidationFailed:
      return AppErrorCode::InvalidConfig;
    case SystemErrorCode::StartupFailed:
    case SystemErrorCode::IoError:
      return AppErrorCode::StartupFailed;
    case SystemErrorCode::ShutdownFailed:
      return AppErrorCode::ShutdownFailed;
    case SystemErrorCode::BusError:
      return AppErrorCode::BusError;
    case SystemErrorCode::InternalError:
      return AppErrorCode::InternalError;
  }
  return AppErrorCode::InternalError;
}

[[nodiscard]] std::optional<std::string> read_env_var(const char* name) {
  const char* value = std::getenv(name);
  if (value == nullptr) {
    return std::nullopt;
  }
  return std::string(value);
}

[[nodiscard]] AppResult<std::uint16_t> parse_port_string(std::string_view raw,
                                                         std::string_view source) {
  if (raw.empty()) {
    return ws::unexpected_error(AppErrorCode::InvalidConfig,
                                std::string(source) + " must not be empty", "app");
  }
  std::uint32_t parsed = 0;
  const char* begin = raw.data();
  const char* end = raw.data() + raw.size();
  const auto [ptr, ec] = std::from_chars(begin, end, parsed);
  if (ec != std::errc{} || ptr != end || parsed > 65535U) {
    return ws::unexpected_error(
        AppErrorCode::InvalidConfig,
        std::string(source) + " must be an integer in [0, 65535], got '" + std::string(raw) + "'",
        "app");
  }
  return static_cast<std::uint16_t>(parsed);
}

void apply_string_env_override(std::optional<std::string>& target, const char* env_name) {
  if (target.has_value()) {
    return;
  }
  if (auto env_val = read_env_var(env_name); env_val.has_value()) {
    target = std::move(*env_val);
  }
}

[[nodiscard]] AppResult<void> apply_env_overrides(const AppConfig& config,
                                                  config::ConfigSystemOptions& options) {
  apply_string_env_override(options.bind_address_override, "LIFT_LAB_HOST");
  apply_string_env_override(options.static_dist_dir_override, "LIFT_LAB_UI_DIST");

  if (!options.port_override.has_value()) {
    if (auto env_port = read_env_var("LIFT_LAB_PORT"); env_port.has_value()) {
      auto parsed = parse_port_string(*env_port, "LIFT_LAB_PORT");
      if (!parsed.has_value()) {
        return ws::unexpected_error(std::move(parsed.error()));
      }
      options.port_override = *parsed;
    }
  }

  if (!config.data_dir_override.has_value()) {
    if (auto env_data_dir = read_env_var("LIFT_LAB_DATA_DIR");
        env_data_dir.has_value() && env_data_dir->empty()) {
      return ws::unexpected_error(AppErrorCode::InvalidConfig,
                                  "LIFT_LAB_DATA_DIR must not be empty when set", "app");
    }
  }

  return {};
}

[[nodiscard]] AppResult<config::ConfigSystemOptions> build_config_options(const AppConfig& config) {
  config::ConfigSystemOptions options;
  if (!config.config_path.empty()) {
    options.system_config_path = std::filesystem::path(config.config_path);
  } else {
    options.system_config_path = std::nullopt;
  }
  if (config.user_config_path.has_value() && !config.user_config_path->empty()) {
    options.user_config_path = std::filesystem::path(*config.user_config_path);
  }

  options.bind_address_override = config.bind_address_override;
  options.port_override = config.port_override;
  options.static_dist_dir_override = config.static_dist_dir_override;
  options.ui_config_path_override = config.ui_config_path_override;

  if (config.apply_env_overrides) {
    auto env_res = apply_env_overrides(config, options);
    if (!env_res.has_value()) {
      return ws::unexpected_error(std::move(env_res.error()));
    }
  }

  return options;
}

[[nodiscard]] transport::HealthSummary summarize_health(
    const std::shared_ptr<config::ConfigSystem>& config_sys,
    const std::shared_ptr<transport::TransportSystem>& transport_sys) {
  transport::HealthSummary summary{.healthy_systems = 0, .degraded_systems = 0};
  auto count_system = [&summary](const ISystem* sys) {
    if (sys == nullptr) {
      return;
    }
    const Health health_val = sys->health();
    if (health_val.status == HealthStatus::Healthy) {
      ++summary.healthy_systems;
    } else if (health_val.status == HealthStatus::Degraded ||
               health_val.status == HealthStatus::Failed) {
      ++summary.degraded_systems;
    }
  };
  count_system(config_sys.get());
  count_system(transport_sys.get());
  return summary;
}

}  // namespace

struct App::Impl {
  AppConfig config;

  mutable std::mutex mutex;
  AppLifecycleState state = AppLifecycleState::Stopped;
  std::string bind_address;
  std::string auth_mode;
  std::atomic<std::uint16_t> bound_port{0};

  std::shared_ptr<ws::Bus> bus;
  std::shared_ptr<config::ConfigSystem> config_system;
  std::shared_ptr<transport::TransportSystem> transport_system;

  explicit Impl(AppConfig cfg) : config(std::move(cfg)) {}

  static void teardown_locked_components(
      std::shared_ptr<ws::Bus>& active_bus,
      std::shared_ptr<transport::TransportSystem>& active_transport,
      std::shared_ptr<config::ConfigSystem>& active_config) {
    if (active_bus != nullptr && !active_bus->is_stopped()) {
      [[maybe_unused]] const auto drained = active_bus->stop_and_drain();
    }
    if (active_transport != nullptr) {
      [[maybe_unused]] const auto transport_stopped = active_transport->stop();
    }
    if (active_config != nullptr) {
      [[maybe_unused]] const auto config_stopped = active_config->stop();
    }
    active_transport.reset();
    active_config.reset();
    active_bus.reset();
  }
};

App::App(AppConfig config) : impl_(std::make_unique<Impl>(std::move(config))) {}

App::~App() { [[maybe_unused]] const auto stopped = stop(); }

AppResult<void> App::start() {
  try {
    {
      std::scoped_lock lock(impl_->mutex);
      if (impl_->state != AppLifecycleState::Stopped && impl_->state != AppLifecycleState::Failed) {
        return ws::unexpected_error(AppErrorCode::InvalidState,
                                    "App is already running or transitioning", "app");
      }
      impl_->state = AppLifecycleState::Starting;
    }

    auto cfg_options_res = build_config_options(impl_->config);
    if (!cfg_options_res.has_value()) {
      std::scoped_lock lock(impl_->mutex);
      impl_->state = AppLifecycleState::Failed;
      return ws::unexpected_error(std::move(cfg_options_res.error()));
    }

    auto bus = std::make_shared<ws::Bus>();
    auto config_sys = std::make_shared<config::ConfigSystem>(bus, std::move(*cfg_options_res));

    auto cfg_start = config_sys->start();
    if (!cfg_start.has_value()) {
      std::shared_ptr<transport::TransportSystem> no_transport;
      Impl::teardown_locked_components(bus, no_transport, config_sys);
      std::scoped_lock lock(impl_->mutex);
      impl_->state = AppLifecycleState::Failed;
      return ws::unexpected_error(map_system_error(cfg_start.error().code),
                                  format_system_error(cfg_start.error()), "app");
    }

    const config::AppConfigSnapshot snap = config_sys->snapshot();
    transport::TransportConfig transport_cfg{
        .bind_address = snap.bind_address,
        .port = snap.port,
        .static_dist_dir = snap.static_dist_dir,
        .auth_mode = snap.auth_mode,
        .max_payload_bytes = snap.max_payload_bytes,
        .service_name = "lift-lab",
        .service_version = "0.1.0",
        .bus_request_timeout_ms = 2000,
        .io_threads = 2,
    };

    std::weak_ptr<config::ConfigSystem> weak_config = config_sys;
    auto weak_transport_holder = std::make_shared<std::weak_ptr<transport::TransportSystem>>();

    auto health_provider = [weak_config, weak_transport_holder]() -> transport::HealthSummary {
      return summarize_health(weak_config.lock(), weak_transport_holder->lock());
    };

    auto transport_sys = std::make_shared<transport::TransportSystem>(bus, std::move(transport_cfg),
                                                                      std::move(health_provider));
    *weak_transport_holder = transport_sys;

    auto transport_start = transport_sys->start();
    if (!transport_start.has_value()) {
      Impl::teardown_locked_components(bus, transport_sys, config_sys);
      std::scoped_lock lock(impl_->mutex);
      impl_->state = AppLifecycleState::Failed;
      return ws::unexpected_error(map_system_error(transport_start.error().code),
                                  format_system_error(transport_start.error()), "app");
    }

    const std::uint16_t actual_port = transport_sys->bound_port();
    {
      std::scoped_lock lock(impl_->mutex);
      impl_->bus = std::move(bus);
      impl_->config_system = std::move(config_sys);
      impl_->transport_system = std::move(transport_sys);
      impl_->bind_address = snap.bind_address;
      impl_->auth_mode = snap.auth_mode;
      impl_->bound_port.store(actual_port, std::memory_order_release);
      impl_->state = AppLifecycleState::Running;
    }

    return {};
  } catch (const std::exception& ex) {
    std::scoped_lock lock(impl_->mutex);
    impl_->state = AppLifecycleState::Failed;
    return ws::unexpected_error(AppErrorCode::InternalError, ex.what(), "app");
  }
}

AppResult<void> App::stop() {
  try {
    std::shared_ptr<ws::Bus> active_bus;
    std::shared_ptr<transport::TransportSystem> active_transport;
    std::shared_ptr<config::ConfigSystem> active_config;

    {
      std::scoped_lock lock(impl_->mutex);
      if (impl_->state == AppLifecycleState::Stopped && impl_->bus == nullptr &&
          impl_->transport_system == nullptr && impl_->config_system == nullptr) {
        return {};
      }
      impl_->state = AppLifecycleState::Stopping;
      active_bus = std::move(impl_->bus);
      active_transport = std::move(impl_->transport_system);
      active_config = std::move(impl_->config_system);
      impl_->bound_port.store(0, std::memory_order_release);
    }

    Impl::teardown_locked_components(active_bus, active_transport, active_config);

    {
      std::scoped_lock lock(impl_->mutex);
      impl_->state = AppLifecycleState::Stopped;
    }
    return {};
  } catch (const std::exception& ex) {
    std::scoped_lock lock(impl_->mutex);
    impl_->state = AppLifecycleState::Failed;
    return ws::unexpected_error(AppErrorCode::ShutdownFailed, ex.what(), "app");
  }
}

AppStatus App::status() const {
  std::shared_ptr<config::ConfigSystem> config_sys;
  std::shared_ptr<transport::TransportSystem> transport_sys;
  AppStatus out;
  {
    std::scoped_lock lock(impl_->mutex);
    out.state = impl_->state;
    out.bind_address = impl_->bind_address;
    out.bound_port = impl_->bound_port.load(std::memory_order_acquire);
    out.auth_mode = impl_->auth_mode;
    config_sys = impl_->config_system;
    transport_sys = impl_->transport_system;
  }

  const transport::HealthSummary summary = summarize_health(config_sys, transport_sys);
  out.healthy_systems = summary.healthy_systems;
  out.degraded_systems = summary.degraded_systems;
  return out;
}

std::uint16_t App::bound_port() const noexcept {
  return impl_->bound_port.load(std::memory_order_acquire);
}

}  // namespace lift_lab
