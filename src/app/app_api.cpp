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
#include <vector>

#include "system/isystem.hpp"
#include "systems/catalog_program/catalog_program_system.hpp"
#include "systems/config/config_system.hpp"
#include "systems/persistence/persistence_system.hpp"
#include "systems/session_sync/session_sync_system.hpp"
#include "systems/transport/transport_system.hpp"
#include "user/user_api.h"

namespace lift_lab {

namespace {

constexpr std::uint32_t kDefaultBusRequestTimeoutMs = 2000;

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

// Entries of LIFT_LAB_ALLOWED_HOSTS are separated by commas and/or whitespace.
[[nodiscard]] std::vector<std::string> split_host_list(std::string_view raw) {
  constexpr std::string_view kSeparators = ", \t\r\n";
  std::vector<std::string> hosts;
  for (std::size_t begin = raw.find_first_not_of(kSeparators); begin != std::string_view::npos;) {
    const std::size_t end = raw.find_first_of(kSeparators, begin);
    hosts.emplace_back(raw.substr(begin, end - begin));
    begin = raw.find_first_not_of(kSeparators, end);
  }
  return hosts;
}

[[nodiscard]] AppResult<std::filesystem::path> resolve_data_dir(const AppConfig& config) {
  if (config.data_dir_override.has_value()) {
    if (config.data_dir_override->empty()) {
      return ws::unexpected_error(AppErrorCode::InvalidConfig,
                                  "data_dir_override must not be empty when set", "app");
    }
    return std::filesystem::path(*config.data_dir_override);
  }
  if (config.apply_env_overrides) {
    if (auto env_data_dir = read_env_var("LIFT_LAB_DATA_DIR"); env_data_dir.has_value()) {
      if (env_data_dir->empty()) {
        return ws::unexpected_error(AppErrorCode::InvalidConfig,
                                    "LIFT_LAB_DATA_DIR must not be empty when set", "app");
      }
      return std::filesystem::path(*env_data_dir);
    }
  }
  return std::filesystem::path("data");
}

[[nodiscard]] AppResult<void> apply_env_overrides(config::ConfigSystemOptions& options) {
  apply_string_env_override(options.bind_address_override, "LIFT_LAB_HOST");
  apply_string_env_override(options.static_dist_dir_override, "LIFT_LAB_UI_DIST");

  // An empty list leaves the config file's allowed_hosts in place.
  if (auto env_hosts = read_env_var("LIFT_LAB_ALLOWED_HOSTS"); env_hosts.has_value()) {
    if (auto hosts = split_host_list(*env_hosts); !hosts.empty()) {
      options.allowed_hosts_override = std::move(hosts);
    }
  }

  if (!options.port_override.has_value()) {
    if (auto env_port = read_env_var("LIFT_LAB_PORT"); env_port.has_value()) {
      auto parsed = parse_port_string(*env_port, "LIFT_LAB_PORT");
      if (!parsed.has_value()) {
        return ws::unexpected_error(std::move(parsed.error()));
      }
      options.port_override = *parsed;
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
    auto env_res = apply_env_overrides(options);
    if (!env_res.has_value()) {
      return ws::unexpected_error(std::move(env_res.error()));
    }
  }

  return options;
}

[[nodiscard]] transport::HealthSummary summarize_health(
    const std::shared_ptr<config::ConfigSystem>& config_sys,
    const std::shared_ptr<persistence::PersistenceSystem>& persistence_sys,
    const std::shared_ptr<catalog_program::CatalogProgramSystem>& catalog_sys,
    const std::shared_ptr<session_sync::SessionSyncSystem>& sync_sys,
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
  count_system(persistence_sys.get());
  count_system(catalog_sys.get());
  count_system(sync_sys.get());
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
  std::shared_ptr<persistence::PersistenceSystem> persistence_system;
  std::shared_ptr<catalog_program::CatalogProgramSystem> catalog_program_system;
  std::shared_ptr<session_sync::SessionSyncSystem> session_sync_system;
  std::shared_ptr<transport::TransportSystem> transport_system;

  explicit Impl(AppConfig cfg) : config(std::move(cfg)) {}

  static void teardown_locked_components(
      std::shared_ptr<ws::Bus>& active_bus,
      std::shared_ptr<transport::TransportSystem>& active_transport,
      std::shared_ptr<session_sync::SessionSyncSystem>& active_sync,
      std::shared_ptr<catalog_program::CatalogProgramSystem>& active_catalog,
      std::shared_ptr<persistence::PersistenceSystem>& active_persistence,
      std::shared_ptr<config::ConfigSystem>& active_config) {
    // Transport first, so that requests in flight can still be answered.
    if (active_transport != nullptr) {
      [[maybe_unused]] const auto transport_stopped = active_transport->stop();
    }
    if (active_bus != nullptr && !active_bus->is_stopped()) {
      [[maybe_unused]] const auto drained = active_bus->stop_and_drain();
    }
    if (active_sync != nullptr) {
      [[maybe_unused]] const auto sync_stopped = active_sync->stop();
    }
    if (active_catalog != nullptr) {
      [[maybe_unused]] const auto catalog_stopped = active_catalog->stop();
    }
    if (active_persistence != nullptr) {
      [[maybe_unused]] const auto persistence_stopped = active_persistence->stop();
    }
    if (active_config != nullptr) {
      [[maybe_unused]] const auto config_stopped = active_config->stop();
    }
    active_transport.reset();
    active_sync.reset();
    active_catalog.reset();
    active_persistence.reset();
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

    auto data_dir_res = resolve_data_dir(impl_->config);
    if (!data_dir_res.has_value()) {
      std::scoped_lock lock(impl_->mutex);
      impl_->state = AppLifecycleState::Failed;
      return ws::unexpected_error(std::move(data_dir_res.error()));
    }

    auto cfg_options_res = build_config_options(impl_->config);
    if (!cfg_options_res.has_value()) {
      std::scoped_lock lock(impl_->mutex);
      impl_->state = AppLifecycleState::Failed;
      return ws::unexpected_error(std::move(cfg_options_res.error()));
    }

    auto bus = std::make_shared<ws::Bus>();
    auto config_sys = std::make_shared<config::ConfigSystem>(bus, std::move(*cfg_options_res));
    std::shared_ptr<persistence::PersistenceSystem> persistence_sys;
    std::shared_ptr<catalog_program::CatalogProgramSystem> catalog_sys;
    std::shared_ptr<session_sync::SessionSyncSystem> sync_sys;
    std::shared_ptr<transport::TransportSystem> transport_sys;

    auto fail_startup = [&](const SystemError& err) -> AppResult<void> {
      Impl::teardown_locked_components(bus, transport_sys, sync_sys, catalog_sys, persistence_sys,
                                       config_sys);
      std::scoped_lock lock(impl_->mutex);
      impl_->state = AppLifecycleState::Failed;
      return ws::unexpected_error(map_system_error(err.code), format_system_error(err), "app");
    };

    // Startup order: config -> persistence -> catalog_program -> session_sync -> transport.
    if (auto cfg_start = config_sys->start(); !cfg_start.has_value()) {
      return fail_startup(cfg_start.error());
    }

    persistence_sys = std::make_shared<persistence::PersistenceSystem>(
        bus, persistence::PersistenceOptions{
                 .db_path = *data_dir_res / "lift_lab.db",
                 .migrations_dir = config::resolve_app_path(config_sys->app_root(), "migrations"),
                 .create_parent_dirs = true,
             });
    if (auto persistence_start = persistence_sys->start(); !persistence_start.has_value()) {
      return fail_startup(persistence_start.error());
    }

    catalog_sys = std::make_shared<catalog_program::CatalogProgramSystem>(
        bus, catalog_program::CatalogProgramOptions{
                 .seed_file_path = config::resolve_app_path(config_sys->app_root(),
                                                            "config/master_exercises_seed.json"),
                 .seed_on_start = true,
                 .bus_request_timeout_ms = kDefaultBusRequestTimeoutMs,
             });
    if (auto catalog_start = catalog_sys->start(); !catalog_start.has_value()) {
      return fail_startup(catalog_start.error());
    }

    sync_sys = std::make_shared<session_sync::SessionSyncSystem>(
        bus,
        session_sync::SessionSyncOptions{.bus_request_timeout_ms = kDefaultBusRequestTimeoutMs});
    if (auto sync_start = sync_sys->start(); !sync_start.has_value()) {
      return fail_startup(sync_start.error());
    }

    const config::AppConfigSnapshot snap = config_sys->snapshot();
    transport::TransportConfig transport_cfg{
        .bind_address = snap.bind_address,
        .port = snap.port,
        .static_dist_dir =
            config::resolve_app_path(config_sys->app_root(), snap.static_dist_dir).string(),
        .auth_mode = snap.auth_mode,
        .max_payload_bytes = snap.max_payload_bytes,
        .service_name = "lift-lab",
        .service_version = "0.1.0",
        .bus_request_timeout_ms = kDefaultBusRequestTimeoutMs,
        .io_threads = 2,
        .allowed_hosts = snap.allowed_hosts,
    };

    std::weak_ptr<config::ConfigSystem> weak_config = config_sys;
    std::weak_ptr<persistence::PersistenceSystem> weak_persistence = persistence_sys;
    std::weak_ptr<catalog_program::CatalogProgramSystem> weak_catalog = catalog_sys;
    std::weak_ptr<session_sync::SessionSyncSystem> weak_sync = sync_sys;
    auto weak_transport_holder = std::make_shared<std::weak_ptr<transport::TransportSystem>>();

    auto health_provider = [weak_config, weak_persistence, weak_catalog, weak_sync,
                            weak_transport_holder]() -> transport::HealthSummary {
      return summarize_health(weak_config.lock(), weak_persistence.lock(), weak_catalog.lock(),
                              weak_sync.lock(), weak_transport_holder->lock());
    };

    transport_sys = std::make_shared<transport::TransportSystem>(bus, std::move(transport_cfg),
                                                                 std::move(health_provider));
    *weak_transport_holder = transport_sys;

    if (auto transport_start = transport_sys->start(); !transport_start.has_value()) {
      return fail_startup(transport_start.error());
    }

    const std::uint16_t actual_port = transport_sys->bound_port();
    {
      std::scoped_lock lock(impl_->mutex);
      impl_->bus = std::move(bus);
      impl_->config_system = std::move(config_sys);
      impl_->persistence_system = std::move(persistence_sys);
      impl_->catalog_program_system = std::move(catalog_sys);
      impl_->session_sync_system = std::move(sync_sys);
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
    std::shared_ptr<catalog_program::CatalogProgramSystem> active_catalog;
    std::shared_ptr<session_sync::SessionSyncSystem> active_sync;
    std::shared_ptr<persistence::PersistenceSystem> active_persistence;
    std::shared_ptr<config::ConfigSystem> active_config;

    {
      std::scoped_lock lock(impl_->mutex);
      if (impl_->state == AppLifecycleState::Stopped && impl_->bus == nullptr &&
          impl_->transport_system == nullptr && impl_->catalog_program_system == nullptr &&
          impl_->session_sync_system == nullptr && impl_->persistence_system == nullptr &&
          impl_->config_system == nullptr) {
        return {};
      }
      impl_->state = AppLifecycleState::Stopping;
      active_bus = std::move(impl_->bus);
      active_transport = std::move(impl_->transport_system);
      active_catalog = std::move(impl_->catalog_program_system);
      active_sync = std::move(impl_->session_sync_system);
      active_persistence = std::move(impl_->persistence_system);
      active_config = std::move(impl_->config_system);
      impl_->bound_port.store(0, std::memory_order_release);
    }

    Impl::teardown_locked_components(active_bus, active_transport, active_sync, active_catalog,
                                     active_persistence, active_config);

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
  std::shared_ptr<persistence::PersistenceSystem> persistence_sys;
  std::shared_ptr<catalog_program::CatalogProgramSystem> catalog_sys;
  std::shared_ptr<session_sync::SessionSyncSystem> sync_sys;
  std::shared_ptr<transport::TransportSystem> transport_sys;
  AppStatus out;
  {
    std::scoped_lock lock(impl_->mutex);
    out.state = impl_->state;
    out.bind_address = impl_->bind_address;
    out.bound_port = impl_->bound_port.load(std::memory_order_acquire);
    out.auth_mode = impl_->auth_mode;
    config_sys = impl_->config_system;
    persistence_sys = impl_->persistence_system;
    catalog_sys = impl_->catalog_program_system;
    sync_sys = impl_->session_sync_system;
    transport_sys = impl_->transport_system;
  }

  const transport::HealthSummary summary =
      summarize_health(config_sys, persistence_sys, catalog_sys, sync_sys, transport_sys);
  out.healthy_systems = summary.healthy_systems;
  out.degraded_systems = summary.degraded_systems;
  return out;
}

std::uint16_t App::bound_port() const noexcept {
  return impl_->bound_port.load(std::memory_order_acquire);
}

}  // namespace lift_lab
