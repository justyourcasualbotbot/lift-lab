#include "systems/config/config_system.hpp"

#include <algorithm>
#include <exception>
#include <filesystem>
#include <nlohmann/json.hpp>
#include <optional>
#include <string>
#include <string_view>
#include <system_error>
#include <utility>
#include <vector>

namespace lift_lab::config {

namespace {

constexpr std::int64_t kMinPort = 0;
constexpr std::int64_t kMaxPort = 65535;
constexpr std::int64_t kMinPayloadBytes = 1024;
constexpr std::int64_t kMaxPayloadBytes = 16777216;
constexpr std::int64_t kMinHistoryWindowX = 1;
constexpr std::int64_t kMaxHistoryWindowX = 20;

[[nodiscard]] nlohmann::json build_ui_config_schema() {
  return nlohmann::json{
      {"type", "object"},
      {"additionalProperties", false},
      {"required",
       nlohmann::json::array({"schema_version", "app_name", "default_theme", "default_weight_unit",
                              "offline_cache_version", "api_base_path", "ws_path",
                              "history_window_x", "features"})},
      {"properties",
       {
           {"schema_version", {{"type", "integer"}, {"enum", nlohmann::json::array({1})}}},
           {"app_name", {{"type", "string"}}},
           {"default_theme",
            {{"type", "string"}, {"enum", nlohmann::json::array({"dark", "light", "system"})}}},
           {"default_weight_unit",
            {{"type", "string"}, {"enum", nlohmann::json::array({"kg", "lb"})}}},
           {"offline_cache_version", {{"type", "string"}}},
           {"api_base_path", {{"type", "string"}}},
           {"ws_path", {{"type", "string"}}},
           {"history_window_x", {{"type", "integer"}}},
           {"features",
            {
                {"type", "object"},
                {"additionalProperties", false},
                {"required",
                 nlohmann::json::array({"offline_pwa", "live_ws_sync", "adaptive_micro_policy"})},
                {"properties",
                 {
                     {"offline_pwa", {{"type", "boolean"}}},
                     {"live_ws_sync", {{"type", "boolean"}}},
                     {"adaptive_micro_policy", {{"type", "boolean"}}},
                 }},
            }},
       }},
  };
}

[[nodiscard]] SystemErrorCode map_config_error(ws::ConfigErrorCode code) noexcept {
  switch (code) {
    case ws::ConfigErrorCode::FileNotFound:
    case ws::ConfigErrorCode::IoError:
      return SystemErrorCode::IoError;
    case ws::ConfigErrorCode::ParseError:
    case ws::ConfigErrorCode::InvalidSchema:
    case ws::ConfigErrorCode::UnknownKey:
    case ws::ConfigErrorCode::NotWhitelisted:
    case ws::ConfigErrorCode::TypeMismatch:
    case ws::ConfigErrorCode::ValidationFailed:
    case ws::ConfigErrorCode::MissingRequired:
    case ws::ConfigErrorCode::EnumViolation:
      return SystemErrorCode::ValidationFailed;
  }
  return SystemErrorCode::InvalidConfig;
}

[[nodiscard]] SystemResult<AppConfigSnapshot> extract_snapshot(const ws::Config& cfg) {
  auto bind_address = cfg.get_string("bind_address");
  auto port = cfg.get_int("port");
  auto static_dist_dir = cfg.get_string("static_dist_dir");
  auto auth_mode = cfg.get_string("auth_mode");
  auto max_payload_bytes = cfg.get_int("max_payload_bytes");
  auto ui_config_path = cfg.get_string("ui_config_path");
  auto allowed_hosts = cfg.get_array("allowed_hosts");

  if (!bind_address.has_value() || !port.has_value() || !static_dist_dir.has_value() ||
      !auth_mode.has_value() || !max_payload_bytes.has_value() || !ui_config_path.has_value() ||
      !allowed_hosts.has_value()) {
    return ws::unexpected_error(SystemErrorCode::InvalidConfig,
                                "missing required fields in resolved app config", "config");
  }

  return AppConfigSnapshot{
      .bind_address = std::move(*bind_address),
      .port = static_cast<std::uint16_t>(*port),
      .static_dist_dir = std::move(*static_dist_dir),
      .auth_mode = std::move(*auth_mode),
      .max_payload_bytes = static_cast<std::uint64_t>(*max_payload_bytes),
      .ui_config_path = std::move(*ui_config_path),
      .allowed_hosts = allowed_hosts->get<std::vector<std::string>>(),
  };
}

[[nodiscard]] ws::ConfigResult<void> check_non_empty_string(const nlohmann::json& doc,
                                                            std::string_view key) {
  const auto it = doc.find(std::string(key));
  if (it == doc.end() || !it->is_string() || it->get_ref<const std::string&>().empty()) {
    return ws::unexpected_error(ws::ConfigErrorCode::ValidationFailed,
                                "field '" + std::string(key) + "' must be a non-empty string",
                                std::string(key));
  }
  return {};
}

void apply_system_overrides(const ConfigSystemOptions& options,
                            std::optional<nlohmann::json>& system_json) {
  const bool has_override =
      options.bind_address_override.has_value() || options.port_override.has_value() ||
      options.static_dist_dir_override.has_value() || options.ui_config_path_override.has_value() ||
      options.allowed_hosts_override.has_value();
  if (!has_override) {
    return;
  }
  if (!system_json.has_value()) {
    system_json = nlohmann::json::object();
  }
  if (options.bind_address_override.has_value()) {
    (*system_json)["bind_address"] = *options.bind_address_override;
  }
  if (options.port_override.has_value()) {
    (*system_json)["port"] = static_cast<std::int64_t>(*options.port_override);
  }
  if (options.static_dist_dir_override.has_value()) {
    (*system_json)["static_dist_dir"] = *options.static_dist_dir_override;
  }
  if (options.ui_config_path_override.has_value()) {
    (*system_json)["ui_config_path"] = *options.ui_config_path_override;
  }
  if (options.allowed_hosts_override.has_value()) {
    (*system_json)["allowed_hosts"] = *options.allowed_hosts_override;
  }
}

[[nodiscard]] std::string resolve_error_source(
    const std::optional<std::filesystem::path>& system_path,
    const std::optional<std::filesystem::path>& user_path) {
  if (user_path.has_value()) {
    return user_path->string();
  }
  if (system_path.has_value()) {
    return system_path->string();
  }
  return "config";
}

}  // namespace

std::filesystem::path app_root_for(const std::optional<std::filesystem::path>& config_path) {
  if (!config_path.has_value()) {
    return {};
  }
  std::error_code ec;
  const auto absolute = std::filesystem::absolute(*config_path, ec);
  if (ec) {
    return {};
  }
  const auto directory = absolute.lexically_normal().parent_path();
  return directory.filename() == "config" ? directory.parent_path() : std::filesystem::path{};
}

std::filesystem::path resolve_app_path(const std::filesystem::path& app_root,
                                       const std::filesystem::path& path) {
  if (app_root.empty() || path.empty() || path.is_absolute()) {
    return path;
  }
  return app_root / path;
}

ws::ConfigSchema ConfigSystem::build_app_schema() {
  auto non_empty_string = ws::make_validator(
      [](const nlohmann::json& value) {
        return value.is_string() && !value.get_ref<const std::string&>().empty();
      },
      "must be a non-empty string");

  auto valid_port = ws::make_validator(
      [](const nlohmann::json& value) {
        if (!value.is_number_integer()) {
          return false;
        }
        const auto port = value.get<std::int64_t>();
        return port >= kMinPort && port <= kMaxPort;
      },
      "port must be an integer in [0, 65535]");

  auto valid_auth_mode = ws::make_validator(
      [](const nlohmann::json& value) {
        return value.is_string() && value.get_ref<const std::string&>() == "local_single_user";
      },
      "auth_mode must be 'local_single_user'");

  auto valid_payload_bytes = ws::make_validator(
      [](const nlohmann::json& value) {
        if (!value.is_number_integer()) {
          return false;
        }
        const auto bytes = value.get<std::int64_t>();
        return bytes >= kMinPayloadBytes && bytes <= kMaxPayloadBytes;
      },
      "max_payload_bytes must be an integer in [1024, 16777216]");

  auto valid_host_list = ws::make_validator(
      [](const nlohmann::json& value) {
        return value.is_array() && std::ranges::all_of(value, [](const nlohmann::json& entry) {
                 return entry.is_string();
               });
      },
      "allowed_hosts must be an array of host names");

  return ws::ConfigSchema({
      ws::FieldSpec{
          .key = "bind_address",
          .type = ws::ValueType::String,
          .default_value = "127.0.0.1",
          .user_whitelisted = false,
          .requires_restart = true,
          .validator = non_empty_string,
      },
      ws::FieldSpec{
          .key = "port",
          .type = ws::ValueType::Int,
          .default_value = 20600,
          .user_whitelisted = false,
          .requires_restart = true,
          .validator = valid_port,
      },
      ws::FieldSpec{
          .key = "static_dist_dir",
          .type = ws::ValueType::String,
          .default_value = "ui/dist",
          .user_whitelisted = false,
          .requires_restart = true,
          .validator = non_empty_string,
      },
      ws::FieldSpec{
          .key = "auth_mode",
          .type = ws::ValueType::String,
          .default_value = "local_single_user",
          .user_whitelisted = false,
          .requires_restart = true,
          .validator = valid_auth_mode,
      },
      ws::FieldSpec{
          .key = "max_payload_bytes",
          .type = ws::ValueType::Int,
          .default_value = 1048576,
          .user_whitelisted = true,
          .requires_restart = false,
          .validator = valid_payload_bytes,
      },
      ws::FieldSpec{
          .key = "ui_config_path",
          .type = ws::ValueType::String,
          .default_value = "config/ui.json",
          .user_whitelisted = false,
          .requires_restart = true,
          .validator = non_empty_string,
      },
      ws::FieldSpec{
          .key = "allowed_hosts",
          .type = ws::ValueType::Array,
          .default_value = nlohmann::json::array(),
          .user_whitelisted = false,
          .requires_restart = true,
          .validator = valid_host_list,
      },
  });
}

ws::ConfigResult<void> ConfigSystem::validate_ui_config(nlohmann::json& doc) {
  const nlohmann::json schema = build_ui_config_schema();
  auto schema_res = ws::validate_json_schema(doc, schema);
  if (!schema_res.has_value()) {
    return schema_res;
  }

  for (const std::string_view key :
       {"app_name", "offline_cache_version", "api_base_path", "ws_path"}) {
    auto non_empty_res = check_non_empty_string(doc, key);
    if (!non_empty_res.has_value()) {
      return non_empty_res;
    }
  }

  const auto history_window_x = doc.at("history_window_x").get<std::int64_t>();
  if (history_window_x < kMinHistoryWindowX || history_window_x > kMaxHistoryWindowX) {
    return ws::unexpected_error(ws::ConfigErrorCode::ValidationFailed,
                                "history_window_x must be an integer in [1, 20]",
                                "history_window_x");
  }

  return {};
}

ConfigSystem::ConfigSystem(std::shared_ptr<ws::Bus> bus, ConfigSystemOptions options)
    : bus_(std::move(bus)),
      options_(std::move(options)),
      app_root_(app_root_for(options_.system_config_path)),
      schema_(build_app_schema()) {}

ConfigSystem::~ConfigSystem() { [[maybe_unused]] const auto stopped = stop(); }

SystemResult<ws::Config> ConfigSystem::load_app_config(
    const std::optional<std::filesystem::path>& system_path,
    const std::optional<std::filesystem::path>& user_path) const {
  try {
    std::optional<nlohmann::json> system_json = std::nullopt;
    if (system_path.has_value()) {
      auto loaded_sys = ws::load_json(*system_path);
      if (!loaded_sys.has_value()) {
        publish_validation_failed(system_path->string(),
                                  std::string(ws::to_string(loaded_sys.error().code)),
                                  ws::format_config_error(loaded_sys.error()));
        return ws::unexpected_error(map_config_error(loaded_sys.error().code),
                                    ws::format_config_error(loaded_sys.error()), "config");
      }
      if (!loaded_sys->is_object()) {
        publish_validation_failed(system_path->string(), "TypeMismatch",
                                  "system config root must be a JSON object");
        return ws::unexpected_error(SystemErrorCode::ValidationFailed,
                                    "system config root must be a JSON object", "config");
      }
      system_json = std::move(*loaded_sys);
    }

    apply_system_overrides(options_, system_json);

    std::optional<nlohmann::json> user_json = std::nullopt;
    if (user_path.has_value()) {
      auto loaded_user = ws::load_json(*user_path);
      if (!loaded_user.has_value()) {
        publish_validation_failed(user_path->string(),
                                  std::string(ws::to_string(loaded_user.error().code)),
                                  ws::format_config_error(loaded_user.error()));
        return ws::unexpected_error(map_config_error(loaded_user.error().code),
                                    ws::format_config_error(loaded_user.error()), "config");
      }
      user_json = std::move(*loaded_user);
    }

    auto merged = ws::load_from_json(schema_, system_json, user_json);
    if (!merged.has_value()) {
      publish_validation_failed(resolve_error_source(system_path, user_path),
                                std::string(ws::to_string(merged.error().code)),
                                ws::format_config_error(merged.error()));
      return ws::unexpected_error(map_config_error(merged.error().code),
                                  ws::format_config_error(merged.error()), "config");
    }

    return std::move(*merged);
  } catch (const std::exception& ex) {
    publish_validation_failed("config", "InternalError", ex.what());
    return ws::unexpected_error(SystemErrorCode::InternalError, ex.what(), "config");
  }
}

SystemResult<std::string> ConfigSystem::load_and_validate_ui_config(
    const std::filesystem::path& path,
    std::optional<std::filesystem::file_time_type>& out_mtime) const {
  try {
    auto loaded = ws::load_json(path);
    if (!loaded.has_value()) {
      publish_validation_failed(path.string(), std::string(ws::to_string(loaded.error().code)),
                                ws::format_config_error(loaded.error()));
      return ws::unexpected_error(map_config_error(loaded.error().code),
                                  ws::format_config_error(loaded.error()), "config");
    }

    auto validated = validate_ui_config(*loaded);
    if (!validated.has_value()) {
      publish_validation_failed(path.string(), std::string(ws::to_string(validated.error().code)),
                                ws::format_config_error(validated.error()));
      return ws::unexpected_error(map_config_error(validated.error().code),
                                  ws::format_config_error(validated.error()), "config");
    }

    std::error_code ec;
    const auto mtime = std::filesystem::last_write_time(path, ec);
    if (!ec) {
      out_mtime = mtime;
    } else {
      out_mtime = std::nullopt;
    }

    return loaded->dump();
  } catch (const std::exception& ex) {
    publish_validation_failed(path.string(), "InternalError", ex.what());
    return ws::unexpected_error(SystemErrorCode::InternalError, ex.what(), "config");
  }
}

SystemResult<void> ConfigSystem::start() {
  if (bus_ == nullptr) {
    return ws::unexpected_error(SystemErrorCode::InvalidConfig, "bus must not be null", "config");
  }

  {
    std::scoped_lock lock(mutex_);
    if (running_) {
      return ws::unexpected_error(SystemErrorCode::InvalidState, "config system already running",
                                  "config");
    }
    health_ = Health{.status = HealthStatus::Starting, .detail = "loading configuration"};
  }

  auto app_cfg_res = load_app_config(options_.system_config_path, options_.user_config_path);
  if (!app_cfg_res.has_value()) {
    std::scoped_lock lock(mutex_);
    health_ = Health{.status = HealthStatus::Failed, .detail = "app config load failed"};
    return ws::unexpected_error(std::move(app_cfg_res.error()));
  }

  auto snapshot_res = extract_snapshot(*app_cfg_res);
  if (!snapshot_res.has_value()) {
    std::scoped_lock lock(mutex_);
    health_ = Health{.status = HealthStatus::Failed, .detail = "app config extraction failed"};
    return ws::unexpected_error(std::move(snapshot_res.error()));
  }

  std::optional<std::filesystem::file_time_type> ui_mtime = std::nullopt;
  const std::filesystem::path ui_path = resolve_app_path(app_root_, snapshot_res->ui_config_path);
  auto ui_json_res = load_and_validate_ui_config(ui_path, ui_mtime);
  if (!ui_json_res.has_value()) {
    std::scoped_lock lock(mutex_);
    health_ = Health{.status = HealthStatus::Failed, .detail = "ui config validation failed"};
    return ws::unexpected_error(std::move(ui_json_res.error()));
  }

  auto endpoint_res =
      bus_->create_endpoint(ws::EndpointConfig{.name = "config", .queue_capacity = 64});
  if (!endpoint_res.has_value()) {
    std::scoped_lock lock(mutex_);
    health_ = Health{.status = HealthStatus::Failed, .detail = "failed to create bus endpoint"};
    return ws::unexpected_error(SystemErrorCode::BusError,
                                ws::format_bus_error(endpoint_res.error()), "config");
  }
  endpoint_ = std::move(*endpoint_res);

  auto get_ui_reg_res = bus_->register_request_handler<GetUiRuntimeConfig>(
      endpoint_,
      [this](const GetUiRuntimeConfig& req) { return handle_get_ui_runtime_config(req); });
  if (!get_ui_reg_res.has_value()) {
    [[maybe_unused]] const auto drained = endpoint_->stop_and_drain();
    endpoint_.reset();
    std::scoped_lock lock(mutex_);
    health_ = Health{.status = HealthStatus::Failed,
                     .detail = "failed to register GetUiRuntimeConfig handler"};
    return ws::unexpected_error(SystemErrorCode::BusError,
                                ws::format_bus_error(get_ui_reg_res.error()), "config");
  }
  get_ui_reg_ = std::move(*get_ui_reg_res);

  auto reload_reg_res = bus_->register_command_handler<ReloadConfig>(
      endpoint_, [this](const ReloadConfig& cmd) { handle_reload_config(cmd); });
  if (!reload_reg_res.has_value()) {
    get_ui_reg_.unsubscribe();
    [[maybe_unused]] const auto drained = endpoint_->stop_and_drain();
    endpoint_.reset();
    std::scoped_lock lock(mutex_);
    health_ =
        Health{.status = HealthStatus::Failed, .detail = "failed to register ReloadConfig handler"};
    return ws::unexpected_error(SystemErrorCode::BusError,
                                ws::format_bus_error(reload_reg_res.error()), "config");
  }
  reload_reg_ = std::move(*reload_reg_res);

  {
    std::scoped_lock lock(mutex_);
    loaded_config_ = std::move(*app_cfg_res);
    snapshot_ = std::move(*snapshot_res);
    active_ui_config_path_ = ui_path;
    ui_config_json_ = std::move(*ui_json_res);
    ui_config_version_ = 1;
    last_ui_mtime_ = ui_mtime;
    running_ = true;
    health_ = Health{.status = HealthStatus::Healthy, .detail = "loaded"};
  }

  auto worker_res = endpoint_->start_worker();
  if (!worker_res.has_value()) {
    reload_reg_.unsubscribe();
    get_ui_reg_.unsubscribe();
    [[maybe_unused]] const auto drained = endpoint_->stop_and_drain();
    endpoint_.reset();
    std::scoped_lock lock(mutex_);
    running_ = false;
    health_ = Health{.status = HealthStatus::Failed, .detail = "failed to start bus worker"};
    return ws::unexpected_error(SystemErrorCode::BusError, ws::format_bus_error(worker_res.error()),
                                "config");
  }

  const AppConfigSnapshot loaded_snap = snapshot();
  [[maybe_unused]] const auto published = bus_->publish(
      ConfigLoaded{
          .bind_address = loaded_snap.bind_address,
          .port = loaded_snap.port,
          .static_dist_dir = loaded_snap.static_dist_dir,
          .auth_mode = loaded_snap.auth_mode,
          .max_payload_bytes = loaded_snap.max_payload_bytes,
          .ui_config_path = loaded_snap.ui_config_path,
      },
      ws::MessageContext{.source = "config"});

  return {};
}

SystemResult<void> ConfigSystem::stop() {
  bool was_running = false;
  {
    std::scoped_lock lock(mutex_);
    was_running = running_;
    running_ = false;
  }

  reload_reg_.unsubscribe();
  get_ui_reg_.unsubscribe();

  if (endpoint_ != nullptr) {
    if (!endpoint_->stopped()) {
      [[maybe_unused]] const auto drained = endpoint_->stop_and_drain();
    }
    endpoint_.reset();
  }

  if (was_running) {
    std::scoped_lock lock(mutex_);
    health_ = Health{.status = HealthStatus::Stopped, .detail = "stopped"};
  }
  return {};
}

Health ConfigSystem::health() const {
  std::scoped_lock lock(mutex_);
  return health_;
}

AppConfigSnapshot ConfigSystem::snapshot() const {
  std::scoped_lock lock(mutex_);
  return snapshot_;
}

std::string ConfigSystem::ui_config_json() const {
  std::scoped_lock lock(mutex_);
  return ui_config_json_;
}

std::uint64_t ConfigSystem::ui_config_version() const {
  std::scoped_lock lock(mutex_);
  return ui_config_version_;
}

UiRuntimeConfigReply ConfigSystem::handle_get_ui_runtime_config(const GetUiRuntimeConfig& request) {
  std::filesystem::path ui_path;
  std::optional<std::filesystem::file_time_type> known_mtime;
  std::string current_json;
  std::uint64_t current_version = 0;

  {
    std::scoped_lock lock(mutex_);
    ui_path = active_ui_config_path_;
    known_mtime = last_ui_mtime_;
    current_json = ui_config_json_;
    current_version = ui_config_version_;
  }

  if (request.check_disk_updates && !ui_path.empty()) {
    std::error_code ec;
    const auto disk_mtime = std::filesystem::last_write_time(ui_path, ec);
    if (!ec && (!known_mtime.has_value() || disk_mtime != *known_mtime)) {
      std::optional<std::filesystem::file_time_type> new_mtime = std::nullopt;
      auto reloaded = load_and_validate_ui_config(ui_path, new_mtime);
      if (reloaded.has_value()) {
        bool changed = false;
        std::uint64_t new_version = current_version;
        {
          std::scoped_lock lock(mutex_);
          last_ui_mtime_ = new_mtime;
          if (*reloaded != ui_config_json_) {
            ui_config_json_ = *reloaded;
            ++ui_config_version_;
            new_version = ui_config_version_;
            changed = true;
          }
          current_json = ui_config_json_;
          current_version = ui_config_version_;
        }
        if (changed && bus_ != nullptr && !bus_->is_stopped()) {
          [[maybe_unused]] const auto published =
              bus_->publish(UiConfigUpdated{.json_body = current_json, .version = new_version},
                            ws::MessageContext{.source = "config"});
        }
      } else {
        std::scoped_lock lock(mutex_);
        last_ui_mtime_ = disk_mtime;
      }
    }
  }

  return UiRuntimeConfigReply{
      .ok = !current_json.empty(),
      .json_body = std::move(current_json),
      .error_code = {},
      .error_message = {},
      .version = current_version,
  };
}

void ConfigSystem::reload_app_section(const ReloadConfig& command) {
  const std::optional<std::filesystem::path> sys_path =
      command.system_config_path.has_value()
          ? std::optional<std::filesystem::path>(*command.system_config_path)
          : options_.system_config_path;
  const std::optional<std::filesystem::path> user_path =
      command.user_config_path.has_value()
          ? std::optional<std::filesystem::path>(*command.user_config_path)
          : options_.user_config_path;

  auto next_cfg_res = load_app_config(sys_path, user_path);
  if (!next_cfg_res.has_value()) {
    return;
  }

  ws::Config previous_cfg;
  {
    std::scoped_lock lock(mutex_);
    previous_cfg = loaded_config_;
  }

  auto diff_res = ws::diff_configs(previous_cfg, *next_cfg_res, schema_);
  if (!diff_res.has_value()) {
    return;
  }

  std::vector<ConfigFieldUpdated> hot_events;
  std::vector<ConfigRestartRequired> restart_events;
  {
    std::scoped_lock lock(mutex_);
    ws::Config::ValueMap values = next_cfg_res->values();
    ws::Config::TierMap tiers = next_cfg_res->tiers();
    for (const auto& change : diff_res->restart_required) {
      values.insert_or_assign(change.key, previous_cfg.values().at(change.key));
      tiers.insert_or_assign(change.key, previous_cfg.tiers().at(change.key));
    }
    loaded_config_ = ws::Config(std::move(values), std::move(tiers));
    for (const auto& change : diff_res->hot_updates) {
      if (change.key == "max_payload_bytes" && change.new_value.is_number_integer()) {
        snapshot_.max_payload_bytes =
            static_cast<std::uint64_t>(change.new_value.get<std::int64_t>());
      }
      hot_events.push_back(ConfigFieldUpdated{
          .key = change.key,
          .previous_value_json = change.previous_value.dump(),
          .new_value_json = change.new_value.dump(),
      });
    }
    for (const auto& change : diff_res->restart_required) {
      restart_events.push_back(ConfigRestartRequired{
          .key = change.key,
          .previous_value_json = change.previous_value.dump(),
          .new_value_json = change.new_value.dump(),
      });
    }
  }

  if (bus_ == nullptr || bus_->is_stopped()) {
    return;
  }
  for (auto& event : hot_events) {
    [[maybe_unused]] const auto pub_hot =
        bus_->publish(std::move(event), ws::MessageContext{.source = "config"});
  }
  for (auto& event : restart_events) {
    [[maybe_unused]] const auto pub_restart =
        bus_->publish(std::move(event), ws::MessageContext{.source = "config"});
  }
}

void ConfigSystem::reload_ui_section() {
  std::filesystem::path ui_path;
  {
    std::scoped_lock lock(mutex_);
    ui_path = active_ui_config_path_;
  }
  if (ui_path.empty()) {
    return;
  }

  std::optional<std::filesystem::file_time_type> new_mtime = std::nullopt;
  auto ui_res = load_and_validate_ui_config(ui_path, new_mtime);
  if (!ui_res.has_value()) {
    return;
  }

  bool changed = false;
  std::uint64_t new_version = 0;
  {
    std::scoped_lock lock(mutex_);
    last_ui_mtime_ = new_mtime;
    if (*ui_res != ui_config_json_) {
      ui_config_json_ = *ui_res;
      ++ui_config_version_;
      new_version = ui_config_version_;
      changed = true;
    }
  }
  if (changed && bus_ != nullptr && !bus_->is_stopped()) {
    [[maybe_unused]] const auto pub_ui =
        bus_->publish(UiConfigUpdated{.json_body = *ui_res, .version = new_version},
                      ws::MessageContext{.source = "config"});
  }
}

void ConfigSystem::handle_reload_config(const ReloadConfig& command) {
  reload_app_section(command);
  if (command.reload_ui_config) {
    reload_ui_section();
  }
}

void ConfigSystem::publish_validation_failed(std::string source, std::string error_code,
                                             std::string message) const {
  if (bus_ != nullptr && !bus_->is_stopped()) {
    [[maybe_unused]] const auto published = bus_->publish(
        ConfigValidationFailed{
            .source = std::move(source),
            .error_code = std::move(error_code),
            .message = std::move(message),
        },
        ws::MessageContext{.source = "config"});
  }
}

}  // namespace lift_lab::config
