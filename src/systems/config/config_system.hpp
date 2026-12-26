#ifndef LIFT_LAB_SYSTEMS_CONFIG_CONFIG_SYSTEM_HPP_
#define LIFT_LAB_SYSTEMS_CONFIG_CONFIG_SYSTEM_HPP_

#include <ws/bus/bus.h>
#include <ws/config/config_loader.h>

#include <cstdint>
#include <filesystem>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include "system/isystem.hpp"
#include "systems/config/config_types.hpp"

namespace lift_lab::config {

struct ConfigSystemOptions {
  std::optional<std::filesystem::path> system_config_path =
      std::filesystem::path("config/app.json");
  std::optional<std::filesystem::path> user_config_path = std::nullopt;
  std::optional<std::string> bind_address_override = std::nullopt;
  std::optional<std::uint16_t> port_override = std::nullopt;
  std::optional<std::string> static_dist_dir_override = std::nullopt;
  std::optional<std::string> ui_config_path_override = std::nullopt;
  std::optional<std::vector<std::string>> allowed_hosts_override = std::nullopt;
};

// The parent of the config file's directory when that directory is named
// "config"; otherwise empty, which means the working directory.
[[nodiscard]] std::filesystem::path app_root_for(
    const std::optional<std::filesystem::path>& config_path);

// Relative paths are taken from the app root.
[[nodiscard]] std::filesystem::path resolve_app_path(const std::filesystem::path& app_root,
                                                     const std::filesystem::path& path);

struct AppConfigSnapshot {
  std::string bind_address = "127.0.0.1";
  std::uint16_t port = 20600;
  std::string static_dist_dir = "ui/dist";
  std::string auth_mode = "local_single_user";
  std::uint64_t max_payload_bytes = 1048576;
  std::string ui_config_path = "config/ui.json";
  std::vector<std::string> allowed_hosts{};

  [[nodiscard]] bool operator==(const AppConfigSnapshot&) const = default;
};

class ConfigSystem final : public ISystem {
 public:
  ConfigSystem(std::shared_ptr<ws::Bus> bus, ConfigSystemOptions options = {});
  ~ConfigSystem() override;

  ConfigSystem(const ConfigSystem&) = delete;
  ConfigSystem& operator=(const ConfigSystem&) = delete;
  ConfigSystem(ConfigSystem&&) = delete;
  ConfigSystem& operator=(ConfigSystem&&) = delete;

  [[nodiscard]] std::string_view name() const noexcept override { return "config"; }
  [[nodiscard]] SystemResult<void> start() override;
  [[nodiscard]] SystemResult<void> stop() override;
  [[nodiscard]] Health health() const override;

  [[nodiscard]] AppConfigSnapshot snapshot() const;
  [[nodiscard]] const std::filesystem::path& app_root() const noexcept { return app_root_; }
  [[nodiscard]] std::string ui_config_json() const;
  [[nodiscard]] std::uint64_t ui_config_version() const;

  [[nodiscard]] static ws::ConfigSchema build_app_schema();
  [[nodiscard]] static ws::ConfigResult<void> validate_ui_config(nlohmann::json& doc);

 private:
  [[nodiscard]] SystemResult<ws::Config> load_app_config(
      const std::optional<std::filesystem::path>& system_path,
      const std::optional<std::filesystem::path>& user_path) const;

  [[nodiscard]] SystemResult<std::string> load_and_validate_ui_config(
      const std::filesystem::path& path,
      std::optional<std::filesystem::file_time_type>& out_mtime) const;

  [[nodiscard]] UiRuntimeConfigReply handle_get_ui_runtime_config(
      const GetUiRuntimeConfig& request);
  void reload_app_section(const ReloadConfig& command);
  void reload_ui_section();
  void handle_reload_config(const ReloadConfig& command);

  void publish_validation_failed(std::string source, std::string error_code,
                                 std::string message) const;

  std::shared_ptr<ws::Bus> bus_;
  ConfigSystemOptions options_;
  std::filesystem::path app_root_;
  ws::ConfigSchema schema_;

  std::shared_ptr<ws::Endpoint> endpoint_;
  ws::RegistrationHandle get_ui_reg_;
  ws::RegistrationHandle reload_reg_;

  mutable std::mutex mutex_;
  bool running_ = false;
  Health health_{.status = HealthStatus::Stopped, .detail = "not started"};
  ws::Config loaded_config_;
  AppConfigSnapshot snapshot_{};
  std::filesystem::path active_ui_config_path_{};
  std::string ui_config_json_{};
  std::uint64_t ui_config_version_ = 0;
  std::optional<std::filesystem::file_time_type> last_ui_mtime_ = std::nullopt;
};

}  // namespace lift_lab::config

#endif  // LIFT_LAB_SYSTEMS_CONFIG_CONFIG_SYSTEM_HPP_
