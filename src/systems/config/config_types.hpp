#ifndef LIFT_LAB_SYSTEMS_CONFIG_CONFIG_TYPES_HPP_
#define LIFT_LAB_SYSTEMS_CONFIG_CONFIG_TYPES_HPP_

#include <cstdint>
#include <optional>
#include <string>

namespace lift_lab::config {

struct ReloadConfig {
  std::optional<std::string> system_config_path = std::nullopt;
  std::optional<std::string> user_config_path = std::nullopt;
  bool reload_ui_config = true;

  [[nodiscard]] bool operator==(const ReloadConfig&) const = default;
};

struct GetUiRuntimeConfig {
  bool check_disk_updates = true;

  [[nodiscard]] bool operator==(const GetUiRuntimeConfig&) const = default;
};

struct UiRuntimeConfigReply {
  bool ok = false;
  std::string json_body{};
  std::string error_code{};
  std::string error_message{};
  std::uint64_t version = 0;

  [[nodiscard]] bool operator==(const UiRuntimeConfigReply&) const = default;
};

struct ConfigLoaded {
  std::string bind_address{};
  std::uint16_t port = 0;
  std::string static_dist_dir{};
  std::string auth_mode{};
  std::uint64_t max_payload_bytes = 0;
  std::string ui_config_path{};

  [[nodiscard]] bool operator==(const ConfigLoaded&) const = default;
};

struct ConfigFieldUpdated {
  std::string key{};
  std::string previous_value_json{};
  std::string new_value_json{};

  [[nodiscard]] bool operator==(const ConfigFieldUpdated&) const = default;
};

struct ConfigRestartRequired {
  std::string key{};
  std::string previous_value_json{};
  std::string new_value_json{};

  [[nodiscard]] bool operator==(const ConfigRestartRequired&) const = default;
};

struct UiConfigUpdated {
  std::string json_body{};
  std::uint64_t version = 0;

  [[nodiscard]] bool operator==(const UiConfigUpdated&) const = default;
};

struct ConfigValidationFailed {
  std::string source{};
  std::string error_code{};
  std::string message{};

  [[nodiscard]] bool operator==(const ConfigValidationFailed&) const = default;
};

}  // namespace lift_lab::config

#endif  // LIFT_LAB_SYSTEMS_CONFIG_CONFIG_TYPES_HPP_
