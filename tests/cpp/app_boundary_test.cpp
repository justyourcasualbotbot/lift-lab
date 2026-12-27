#include <user/user_api.h>

#include <atomic>
#include <boost/asio/io_context.hpp>
#include <boost/asio/ip/tcp.hpp>
#include <boost/beast/core.hpp>
#include <boost/beast/http.hpp>
#include <catch2/catch_test_macros.hpp>
#include <chrono>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <nlohmann/json.hpp>
#include <string>

#ifdef __has_include
#if __has_include("system/isystem.hpp")
#error "user code must not be able to include src/system/isystem.hpp"
#endif
#if __has_include("systems/config/config_system.hpp")
#error "user code must not be able to include src/systems/config/config_system.hpp"
#endif
#if __has_include("systems/transport/transport_system.hpp")
#error "user code must not be able to include src/systems/transport/transport_system.hpp"
#endif
#if __has_include("systems/persistence/persistence_system.hpp")
#error "user code must not be able to include src/systems/persistence/persistence_system.hpp"
#endif
#if __has_include("systems/catalog_program/catalog_program_system.hpp")
#error \
    "user code must not be able to include src/systems/catalog_program/catalog_program_system.hpp"
#endif
#endif

namespace {

namespace asio = boost::asio;
namespace beast = boost::beast;
namespace http = beast::http;
using tcp = asio::ip::tcp;

class TempWorkspace {
 public:
  TempWorkspace() {
    static std::atomic<std::uint64_t> counter{0};
    const auto suffix =
        std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()) + "_" +
        std::to_string(++counter);
    path_ = std::filesystem::temp_directory_path() / ("lift_lab_app_test_" + suffix);
    std::filesystem::create_directories(path_ / "dist");
  }

  ~TempWorkspace() {
    std::error_code ec;
    std::filesystem::remove_all(path_, ec);
  }

  TempWorkspace(const TempWorkspace&) = delete;
  TempWorkspace& operator=(const TempWorkspace&) = delete;

  [[nodiscard]] const std::filesystem::path& path() const noexcept { return path_; }

  [[nodiscard]] std::filesystem::path write_file(const std::string& rel_path,
                                                 const std::string& content) const {
    const auto full = path_ / rel_path;
    std::filesystem::create_directories(full.parent_path());
    std::ofstream out(full, std::ios::out | std::ios::binary | std::ios::trunc);
    out << content;
    out.flush();
    return full;
  }

 private:
  std::filesystem::path path_;
};

[[nodiscard]] http::response<http::string_body> http_get(std::uint16_t port,
                                                         const std::string& target) {
  asio::io_context ioc;
  tcp::resolver resolver(ioc);
  beast::tcp_stream stream(ioc);
  stream.connect(resolver.resolve("127.0.0.1", std::to_string(port)));

  http::request<http::string_body> req{http::verb::get, target, 11};
  req.set(http::field::host, "127.0.0.1");
  req.set(http::field::connection, "close");
  http::write(stream, req);

  beast::flat_buffer buffer;
  http::response<http::string_body> res;
  http::read(stream, buffer, res);

  beast::error_code ec;
  [[maybe_unused]] const auto shutdown_ec =
      stream.socket().shutdown(tcp::socket::shutdown_both, ec);
  return res;
}

[[nodiscard]] bool verify_app_health(const http::response<http::string_body>& res) {
  if (res.result() != http::status::ok || res[http::field::cache_control] != "no-store") {
    return false;
  }
  const auto body = nlohmann::json::parse(res.body());
  return body.at("status") == "ok" && body.at("service") == "lift-lab" &&
         body.at("version") == "0.1.0" && body.at("auth_mode") == "local_single_user" &&
         body.at("healthy_systems") == 5 && body.at("degraded_systems") == 0;
}

[[nodiscard]] std::string run_app_end_to_end_scenario() {
  const lift_lab::transport::AuthContext auth_probe{
      .user_id = "local_primary",
      .auth_mode = "local_single_user",
      .authenticated = true,
  };
  const lift_lab::catalog_program::ListMuscleGroupsRequest catalog_probe{};
  const lift_lab::persistence::ListMuscleGroupsRequest persistence_probe{};
  (void)catalog_probe;
  (void)persistence_probe;
  if (!auth_probe.authenticated) {
    return "generated user_types.h AuthContext probe failed";
  }

  const TempWorkspace ws;
  const nlohmann::json ui_json{
      {"schema_version", 1},
      {"app_name", "Lift Lab"},
      {"default_theme", "dark"},
      {"default_weight_unit", "kg"},
      {"offline_cache_version", "lift-lab-shell-v1"},
      {"api_base_path", "/api"},
      {"ws_path", "/ws"},
      {"history_window_x", 6},
      {"features",
       {{"offline_pwa", true}, {"live_ws_sync", false}, {"adaptive_micro_policy", false}}},
  };
  const auto ui_path = ws.write_file("ui.json", ui_json.dump(2));
  const auto dist_dir = ws.path() / "dist";
  [[maybe_unused]] const auto index_path =
      ws.write_file("dist/index.html", "<!doctype html><title>Lift Lab</title>");

  const nlohmann::json app_json{
      {"bind_address", "127.0.0.1"},          {"port", 20600},
      {"static_dist_dir", dist_dir.string()}, {"auth_mode", "local_single_user"},
      {"max_payload_bytes", 1048576},         {"ui_config_path", ui_path.string()},
  };
  const auto app_path = ws.write_file("app.json", app_json.dump(2));

  lift_lab::App app(lift_lab::AppConfig{
      .config_path = app_path.string(),
      .port_override = static_cast<std::uint16_t>(0),
      .data_dir_override = (ws.path() / "data").string(),
      .apply_env_overrides = false,
  });

  if (!app.start().has_value()) {
    return "App::start failed";
  }
  const std::uint16_t port = app.bound_port();
  const lift_lab::AppStatus st = app.status();
  if (port == 0 || st.state != lift_lab::AppLifecycleState::Running ||
      st.bind_address != "127.0.0.1" || st.bound_port != port ||
      st.auth_mode != "local_single_user" || st.healthy_systems != 5 || st.degraded_systems != 0) {
    return "App::status mismatch";
  }
  if (!verify_app_health(http_get(port, "/health"))) {
    return "App /health mismatch";
  }

  const auto cfg_res = http_get(port, "/config/ui");
  if (cfg_res.result() != http::status::ok || cfg_res[http::field::cache_control] != "no-store" ||
      nlohmann::json::parse(cfg_res.body()) != ui_json) {
    return "App /config/ui mismatch";
  }

  if (!app.stop().has_value() || app.bound_port() != 0 ||
      app.status().state != lift_lab::AppLifecycleState::Stopped || !app.stop().has_value()) {
    return "App::stop failed";
  }
  return "";
}

}  // namespace

TEST_CASE("App public API re-exports generated user_types.h and runs end-to-end on port 0",
          "[app]") {
  CHECK(run_app_end_to_end_scenario().empty());
}

TEST_CASE("App fails loud when ui.json violates strict schema", "[app]") {
  const TempWorkspace ws;
  const nlohmann::json bad_ui{
      {"schema_version", 1},
      {"app_name", "Lift Lab"},
      {"default_theme", "dark"},
      {"default_weight_unit", "kg"},
      {"offline_cache_version", "lift-lab-shell-v1"},
      {"api_base_path", "/api"},
      {"ws_path", "/ws"},
      {"history_window_x", 6},
      {"unexpected", true},
      {"features",
       {{"offline_pwa", true}, {"live_ws_sync", false}, {"adaptive_micro_policy", false}}},
  };
  const auto ui_path = ws.write_file("ui.json", bad_ui.dump(2));
  const nlohmann::json app_json{
      {"bind_address", "127.0.0.1"},
      {"port", 0},
      {"static_dist_dir", (ws.path() / "dist").string()},
      {"auth_mode", "local_single_user"},
      {"max_payload_bytes", 1048576},
      {"ui_config_path", ui_path.string()},
  };
  const auto app_path = ws.write_file("app.json", app_json.dump(2));

  lift_lab::App app(lift_lab::AppConfig{
      .config_path = app_path.string(),
      .data_dir_override = (ws.path() / "data").string(),
      .apply_env_overrides = false,
  });

  auto res = app.start();
  CHECK((!res.has_value() && res.error().code == lift_lab::AppErrorCode::InvalidConfig &&
         app.bound_port() == 0));
}
