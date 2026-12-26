#include "systems/config/config_system.hpp"

#include <ws/bus/bus.h>

#include <atomic>
#include <catch2/catch_test_macros.hpp>
#include <chrono>
#include <condition_variable>
#include <filesystem>
#include <fstream>
#include <memory>
#include <mutex>
#include <nlohmann/json.hpp>
#include <string>
#include <thread>
#include <vector>

namespace {

class TempDir {
 public:
  TempDir() {
    static std::atomic<std::uint64_t> counter{0};
    const auto suffix =
        std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()) + "_" +
        std::to_string(++counter);
    path_ = std::filesystem::temp_directory_path() / ("lift_lab_cfg_test_" + suffix);
    std::filesystem::create_directories(path_);
  }

  ~TempDir() {
    std::error_code ec;
    std::filesystem::remove_all(path_, ec);
  }

  TempDir(const TempDir&) = delete;
  TempDir& operator=(const TempDir&) = delete;

  [[nodiscard]] const std::filesystem::path& path() const noexcept { return path_; }

  [[nodiscard]] std::filesystem::path write_file(const std::string& name,
                                                 const std::string& contents) const {
    const auto file_path = path_ / name;
    std::ofstream out(file_path, std::ios::out | std::ios::binary | std::ios::trunc);
    out << contents;
    out.flush();
    return file_path;
  }

 private:
  std::filesystem::path path_;
};

[[nodiscard]] nlohmann::json valid_ui_json() {
  return nlohmann::json{
      {"schema_version", 1},
      {"app_name", "Lift Lab"},
      {"default_theme", "dark"},
      {"default_weight_unit", "kg"},
      {"offline_cache_version", "lift-lab-shell-v1"},
      {"api_base_path", "/api"},
      {"ws_path", "/ws"},
      {"history_window_x", 6},
      {"features",
       {
           {"offline_pwa", true},
           {"live_ws_sync", false},
           {"adaptive_micro_policy", false},
       }},
  };
}

[[nodiscard]] nlohmann::json valid_app_json(const std::filesystem::path& ui_path) {
  return nlohmann::json{
      {"bind_address", "127.0.0.1"},  {"port", 20600},
      {"static_dist_dir", "ui/dist"}, {"auth_mode", "local_single_user"},
      {"max_payload_bytes", 1048576}, {"ui_config_path", ui_path.string()},
  };
}

[[nodiscard]] std::string run_three_tier_load_scenario() {
  const TempDir dir;
  const auto ui_path = dir.write_file("ui.json", valid_ui_json().dump(2));
  const auto app_path = dir.write_file("app.json", valid_app_json(ui_path).dump(2));
  const auto user_path =
      dir.write_file("user.json", nlohmann::json{{"max_payload_bytes", 2097152}}.dump(2));

  auto bus = std::make_shared<ws::Bus>();
  auto observer_ep = bus->create_endpoint(ws::EndpointConfig{.name = "observer"});
  if (!observer_ep.has_value()) {
    return "create_endpoint failed";
  }

  std::vector<lift_lab::config::ConfigLoaded> loaded_events;
  auto sub = bus->subscribe<lift_lab::config::ConfigLoaded>(
      *observer_ep, [&](const lift_lab::config::ConfigLoaded& ev) { loaded_events.push_back(ev); });
  if (!sub.has_value()) {
    return "subscribe ConfigLoaded failed";
  }

  lift_lab::config::ConfigSystem config_sys(bus, lift_lab::config::ConfigSystemOptions{
                                                     .system_config_path = app_path,
                                                     .user_config_path = user_path,
                                                 });
  if (!config_sys.start().has_value()) {
    return "ConfigSystem::start failed";
  }
  if (config_sys.health().status != lift_lab::HealthStatus::Healthy) {
    return "ConfigSystem not healthy after start";
  }

  const auto snap = config_sys.snapshot();
  if (snap.bind_address != "127.0.0.1" || snap.port != 20600 ||
      snap.auth_mode != "local_single_user" || snap.max_payload_bytes != 2097152 ||
      snap.ui_config_path != ui_path.string()) {
    return "snapshot mismatch";
  }

  if (!(*observer_ep)->drain().has_value() || loaded_events.size() != 1 ||
      loaded_events.front().max_payload_bytes != 2097152) {
    return "ConfigLoaded event mismatch";
  }
  if (!config_sys.stop().has_value() ||
      config_sys.health().status != lift_lab::HealthStatus::Stopped) {
    return "ConfigSystem::stop failed";
  }
  return "";
}

[[nodiscard]] std::string run_tier3_rejection_scenario() {
  const TempDir dir;
  const auto ui_path = dir.write_file("ui.json", valid_ui_json().dump(2));
  const auto app_path = dir.write_file("app.json", valid_app_json(ui_path).dump(2));
  const auto user_path = dir.write_file("user_bad.json", nlohmann::json{{"port", 9999}}.dump(2));

  auto bus = std::make_shared<ws::Bus>();
  auto observer_ep = bus->create_endpoint(ws::EndpointConfig{.name = "observer"});
  if (!observer_ep.has_value()) {
    return "create_endpoint failed";
  }

  std::vector<lift_lab::config::ConfigValidationFailed> failures;
  auto sub = bus->subscribe<lift_lab::config::ConfigValidationFailed>(
      *observer_ep,
      [&](const lift_lab::config::ConfigValidationFailed& ev) { failures.push_back(ev); });
  if (!sub.has_value()) {
    return "subscribe ConfigValidationFailed failed";
  }

  lift_lab::config::ConfigSystem config_sys(bus, lift_lab::config::ConfigSystemOptions{
                                                     .system_config_path = app_path,
                                                     .user_config_path = user_path,
                                                 });
  auto res = config_sys.start();
  if (res.has_value() || res.error().code != lift_lab::SystemErrorCode::ValidationFailed) {
    return "expected ValidationFailed for Tier-3 port";
  }
  if (!(*observer_ep)->drain().has_value() || failures.size() != 1 ||
      failures.front().error_code != "NotWhitelisted") {
    return "expected NotWhitelisted failure event";
  }
  return "";
}

[[nodiscard]] std::string run_ui_config_watch_scenario() {
  const TempDir dir;
  const auto ui_path = dir.write_file("ui.json", valid_ui_json().dump(2));
  const auto app_path = dir.write_file("app.json", valid_app_json(ui_path).dump(2));

  auto bus = std::make_shared<ws::Bus>();
  auto observer_ep = bus->create_endpoint(ws::EndpointConfig{.name = "observer"});
  if (!observer_ep.has_value()) {
    return "create_endpoint failed";
  }

  std::vector<lift_lab::config::UiConfigUpdated> updates;
  std::vector<lift_lab::config::ConfigValidationFailed> failures;
  [[maybe_unused]] auto sub_update = bus->subscribe<lift_lab::config::UiConfigUpdated>(
      *observer_ep, [&](const lift_lab::config::UiConfigUpdated& ev) { updates.push_back(ev); });
  [[maybe_unused]] auto sub_fail = bus->subscribe<lift_lab::config::ConfigValidationFailed>(
      *observer_ep,
      [&](const lift_lab::config::ConfigValidationFailed& ev) { failures.push_back(ev); });

  lift_lab::config::ConfigSystem config_sys(
      bus, lift_lab::config::ConfigSystemOptions{.system_config_path = app_path});
  if (!config_sys.start().has_value()) {
    return "start failed";
  }

  auto query_ui = [&bus]() {
    return bus->send_request<lift_lab::config::UiRuntimeConfigReply>(
        lift_lab::config::GetUiRuntimeConfig{}, ws::CommandOptions{.source = "test"},
        std::chrono::milliseconds(1000));
  };

  auto reply1 = query_ui();
  if (!reply1.has_value() || !reply1->ok || reply1->version != 1 ||
      nlohmann::json::parse(reply1->json_body).at("default_theme") != "dark") {
    return "initial GetUiRuntimeConfig mismatch";
  }

  auto updated_doc = valid_ui_json();
  updated_doc["default_theme"] = "light";
  [[maybe_unused]] const auto rewritten1 = dir.write_file("ui.json", updated_doc.dump(2));
  const auto prev_mtime = std::filesystem::last_write_time(ui_path);
  std::filesystem::last_write_time(ui_path, prev_mtime + std::chrono::seconds(2));

  auto reply2 = query_ui();
  if (!reply2.has_value() || !reply2->ok || reply2->version != 2 ||
      nlohmann::json::parse(reply2->json_body).at("default_theme") != "light") {
    return "reloaded GetUiRuntimeConfig mismatch";
  }

  auto bad_doc = valid_ui_json();
  bad_doc["bogus"] = 123;
  [[maybe_unused]] const auto rewritten2 = dir.write_file("ui.json", bad_doc.dump(2));
  std::filesystem::last_write_time(ui_path, prev_mtime + std::chrono::seconds(4));

  auto reply3 = query_ui();
  if (!reply3.has_value() || !reply3->ok || reply3->version != 2 ||
      nlohmann::json::parse(reply3->json_body).at("default_theme") != "light") {
    return "last-known-good ui.json not preserved";
  }

  [[maybe_unused]] const auto drained = (*observer_ep)->drain();
  if (updates.size() != 1 || updates.front().version != 2) {
    return "UiConfigUpdated event mismatch";
  }
  if (failures.size() != 1 || failures.front().error_code != "UnknownKey") {
    return "ConfigValidationFailed UnknownKey event mismatch";
  }
  if (!config_sys.stop().has_value()) {
    return "stop failed";
  }
  return "";
}

[[nodiscard]] std::string run_reload_diff_scenario() {
  const TempDir dir;
  const auto ui_path = dir.write_file("ui.json", valid_ui_json().dump(2));
  const auto app_path = dir.write_file("app.json", valid_app_json(ui_path).dump(2));
  const auto user_path =
      dir.write_file("user.json", nlohmann::json{{"max_payload_bytes", 1048576}}.dump(2));

  auto bus = std::make_shared<ws::Bus>();
  auto observer_ep = bus->create_endpoint(ws::EndpointConfig{.name = "observer"});
  if (!observer_ep.has_value()) {
    return "create_endpoint failed";
  }

  std::mutex ev_mutex;
  std::condition_variable ev_cv;
  std::vector<lift_lab::config::ConfigFieldUpdated> hot_events;
  std::vector<lift_lab::config::ConfigRestartRequired> restart_events;

  [[maybe_unused]] auto sub_hot = bus->subscribe<lift_lab::config::ConfigFieldUpdated>(
      *observer_ep, [&](const lift_lab::config::ConfigFieldUpdated& ev) {
        std::scoped_lock lock(ev_mutex);
        hot_events.push_back(ev);
        ev_cv.notify_all();
      });
  [[maybe_unused]] auto sub_restart = bus->subscribe<lift_lab::config::ConfigRestartRequired>(
      *observer_ep, [&](const lift_lab::config::ConfigRestartRequired& ev) {
        std::scoped_lock lock(ev_mutex);
        restart_events.push_back(ev);
        ev_cv.notify_all();
      });
  if (!(*observer_ep)->start_worker().has_value()) {
    return "start_worker failed";
  }

  lift_lab::config::ConfigSystem config_sys(bus, lift_lab::config::ConfigSystemOptions{
                                                     .system_config_path = app_path,
                                                     .user_config_path = user_path,
                                                 });
  if (!config_sys.start().has_value()) {
    return "start failed";
  }

  auto next_app = valid_app_json(ui_path);
  next_app["port"] = 20601;
  [[maybe_unused]] const auto app_out = dir.write_file("app.json", next_app.dump(2));
  [[maybe_unused]] const auto user_out =
      dir.write_file("user.json", nlohmann::json{{"max_payload_bytes", 4194304}}.dump(2));

  if (!bus->send_command(lift_lab::config::ReloadConfig{}).has_value()) {
    return "send_command ReloadConfig failed";
  }

  {
    std::unique_lock lock(ev_mutex);
    const bool received = ev_cv.wait_for(lock, std::chrono::seconds(2), [&]() {
      return !hot_events.empty() && !restart_events.empty();
    });
    if (!received || hot_events.size() != 1 || hot_events.front().key != "max_payload_bytes" ||
        hot_events.front().new_value_json != "4194304") {
      return "hot reload event mismatch";
    }
    if (restart_events.size() != 1 || restart_events.front().key != "port" ||
        restart_events.front().new_value_json != "20601") {
      return "restart_required event mismatch";
    }
  }

  if (config_sys.snapshot().max_payload_bytes != 4194304 || config_sys.snapshot().port != 20600) {
    return "effective snapshot after reload mismatch";
  }
  if (!bus->stop_and_drain().has_value() || !config_sys.stop().has_value()) {
    return "shutdown failed";
  }
  return "";
}

[[nodiscard]] std::vector<std::string> loaded_hosts(lift_lab::config::ConfigSystemOptions options) {
  auto bus = std::make_shared<ws::Bus>();
  lift_lab::config::ConfigSystem config_sys(bus, std::move(options));
  if (!config_sys.start().has_value()) {
    return {"<start failed>"};
  }
  return config_sys.snapshot().allowed_hosts;
}

// Changes the port and reloads twice; returns each restart event reported.
[[nodiscard]] std::vector<lift_lab::config::ConfigRestartRequired> reload_port_change_twice() {
  const TempDir dir;
  const auto ui_path = dir.write_file("ui.json", valid_ui_json().dump(2));
  const auto app_path = dir.write_file("app.json", valid_app_json(ui_path).dump(2));

  auto bus = std::make_shared<ws::Bus>();
  auto observer = bus->create_endpoint(ws::EndpointConfig{.name = "observer"});
  std::vector<lift_lab::config::ConfigRestartRequired> restarts;
  if (!observer.has_value()) {
    return restarts;
  }
  auto sub = bus->subscribe<lift_lab::config::ConfigRestartRequired>(
      *observer,
      [&](const lift_lab::config::ConfigRestartRequired& ev) { restarts.push_back(ev); });
  lift_lab::config::ConfigSystem config_sys(bus, {.system_config_path = app_path});
  if (!sub.has_value() || !config_sys.start().has_value()) {
    return restarts;
  }

  auto next = valid_app_json(ui_path);
  next["port"] = 20601;
  [[maybe_unused]] const auto rewritten = dir.write_file("app.json", next.dump(2));
  for (std::size_t expected = 1; expected <= 2; ++expected) {
    [[maybe_unused]] const auto sent = bus->send_command(lift_lab::config::ReloadConfig{});
    const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(2);
    while (restarts.size() < expected && std::chrono::steady_clock::now() < deadline) {
      [[maybe_unused]] const auto drained = (*observer)->drain();
      std::this_thread::sleep_for(std::chrono::milliseconds(5));
    }
  }
  return restarts;
}

}  // namespace

TEST_CASE(
    "ConfigSystem loads 3-tier app.json with whitelisted user override and emits ConfigLoaded",
    "[config]") {
  CHECK(run_three_tier_load_scenario().empty());
}

TEST_CASE("ConfigSystem rejects Tier-3 non-whitelisted port loudly", "[config]") {
  CHECK(run_tier3_rejection_scenario().empty());
}

TEST_CASE("ConfigSystem rejects out-of-range max_payload_bytes loudly", "[config]") {
  const TempDir dir;
  const auto ui_path = dir.write_file("ui.json", valid_ui_json().dump(2));
  const auto app_path = dir.write_file("app.json", valid_app_json(ui_path).dump(2));
  const auto user_path =
      dir.write_file("user_small.json", nlohmann::json{{"max_payload_bytes", 512}}.dump(2));

  auto bus = std::make_shared<ws::Bus>();
  lift_lab::config::ConfigSystem config_sys(bus, lift_lab::config::ConfigSystemOptions{
                                                     .system_config_path = app_path,
                                                     .user_config_path = user_path,
                                                 });
  auto res = config_sys.start();
  REQUIRE(!res.has_value());
  CHECK(res.error().code == lift_lab::SystemErrorCode::ValidationFailed);
}

TEST_CASE("ConfigSystem strictly validates config/ui.json unknown keys", "[config]") {
  auto valid = valid_ui_json();
  CHECK(lift_lab::config::ConfigSystem::validate_ui_config(valid).has_value());

  auto extra_root = valid_ui_json();
  extra_root["unexpected_key"] = true;
  auto root_res = lift_lab::config::ConfigSystem::validate_ui_config(extra_root);
  CHECK((!root_res.has_value() && root_res.error().code == ws::ConfigErrorCode::UnknownKey));

  auto extra_feat = valid_ui_json();
  extra_feat["features"]["extra_feature"] = true;
  auto feat_res = lift_lab::config::ConfigSystem::validate_ui_config(extra_feat);
  CHECK((!feat_res.has_value() && feat_res.error().code == ws::ConfigErrorCode::UnknownKey));
}

TEST_CASE("ConfigSystem strictly validates config/ui.json enum and range constraints", "[config]") {
  auto bad_version = valid_ui_json();
  bad_version["schema_version"] = 2;
  CHECK(!lift_lab::config::ConfigSystem::validate_ui_config(bad_version).has_value());

  auto bad_theme = valid_ui_json();
  bad_theme["default_theme"] = "solarized";
  CHECK(!lift_lab::config::ConfigSystem::validate_ui_config(bad_theme).has_value());

  auto bad_unit = valid_ui_json();
  bad_unit["default_weight_unit"] = "stone";
  CHECK(!lift_lab::config::ConfigSystem::validate_ui_config(bad_unit).has_value());

  auto bad_window_low = valid_ui_json();
  bad_window_low["history_window_x"] = 0;
  CHECK(!lift_lab::config::ConfigSystem::validate_ui_config(bad_window_low).has_value());

  auto bad_window_high = valid_ui_json();
  bad_window_high["history_window_x"] = 21;
  CHECK(!lift_lab::config::ConfigSystem::validate_ui_config(bad_window_high).has_value());

  auto empty_name = valid_ui_json();
  empty_name["app_name"] = "";
  CHECK(!lift_lab::config::ConfigSystem::validate_ui_config(empty_name).has_value());
}

TEST_CASE("ConfigSystem serves GetUiRuntimeConfig over ws::Bus and detects disk updates",
          "[config]") {
  CHECK(run_ui_config_watch_scenario().empty());
}

TEST_CASE("ConfigSystem ReloadConfig emits hot ConfigFieldUpdated and ConfigRestartRequired events",
          "[config]") {
  CHECK(run_reload_diff_scenario().empty());
}

TEST_CASE("ConfigSystem reads allowed_hosts from the file or the override", "[config][hosts]") {
  const TempDir dir;
  const auto ui_path = dir.write_file("ui.json", valid_ui_json().dump(2));
  auto app_json = valid_app_json(ui_path);
  const auto plain_path = dir.write_file("plain.json", app_json.dump(2));
  app_json["allowed_hosts"] = {"lift-lab.local"};
  const auto listed_path = dir.write_file("listed.json", app_json.dump(2));
  app_json["allowed_hosts"] = {42};
  const auto bad_path = dir.write_file("bad.json", app_json.dump(2));

  CHECK(loaded_hosts({.system_config_path = plain_path}).empty());
  CHECK(loaded_hosts({.system_config_path = listed_path}) ==
        std::vector<std::string>{"lift-lab.local"});
  CHECK(loaded_hosts({.system_config_path = listed_path,
                      .allowed_hosts_override = std::vector<std::string>{"a.lan", "b.lan"}}) ==
        std::vector<std::string>{"a.lan", "b.lan"});
  CHECK(loaded_hosts({.system_config_path = bad_path}) ==
        std::vector<std::string>{"<start failed>"});
}

TEST_CASE("The app root is the parent of a directory named config", "[config][app_root]") {
  using lift_lab::config::app_root_for;
  CHECK(app_root_for("/srv/app/config/app.json") == "/srv/app");
  CHECK(app_root_for("/srv/app/settings/app.json").empty());
  CHECK(app_root_for(std::nullopt).empty());
  CHECK(app_root_for("config/app.json") == std::filesystem::current_path());
}

TEST_CASE("Relative config paths are taken from the app root", "[config][app_root]") {
  using lift_lab::config::resolve_app_path;
  CHECK(resolve_app_path("/srv/app", "ui/dist") == "/srv/app/ui/dist");
  CHECK(resolve_app_path("/srv/app", "/opt/ui") == "/opt/ui");
  CHECK(resolve_app_path({}, "ui/dist") == "ui/dist");

  // ui_config_path does not exist relative to the working directory.
  const TempDir dir;
  const auto ui_path = dir.write_file("settings-ui.json", valid_ui_json().dump(2));
  std::filesystem::create_directories(ui_path.parent_path() / "config");
  const auto app_path =
      dir.write_file("config/app.json", valid_app_json("settings-ui.json").dump(2));
  CHECK(loaded_hosts({.system_config_path = app_path}).empty());
}

TEST_CASE("A pending restart stays reported across later reloads", "[config][reload]") {
  const auto restarts = reload_port_change_twice();
  REQUIRE(restarts.size() == 2);
  CHECK(restarts[1].key == "port");
  CHECK(restarts[1].previous_value_json == "20600");
  CHECK(restarts[1].new_value_json == "20601");
}
