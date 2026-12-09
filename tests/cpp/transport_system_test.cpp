#include "systems/transport/transport_system.hpp"

#include <ws/bus/bus.h>

#include <atomic>
#include <boost/asio/connect.hpp>
#include <boost/asio/io_context.hpp>
#include <boost/asio/ip/tcp.hpp>
#include <boost/beast/core.hpp>
#include <boost/beast/http.hpp>
#include <boost/beast/websocket.hpp>
#include <catch2/catch_test_macros.hpp>
#include <chrono>
#include <condition_variable>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <memory>
#include <mutex>
#include <nlohmann/json.hpp>
#include <string>
#include <vector>

#include "systems/config/config_types.hpp"

namespace {

namespace asio = boost::asio;
namespace beast = boost::beast;
namespace http = beast::http;
namespace websocket = beast::websocket;
using tcp = asio::ip::tcp;

class TempDistDir {
 public:
  TempDistDir() {
    static std::atomic<std::uint64_t> counter{0};
    const auto suffix =
        std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()) + "_" +
        std::to_string(++counter);
    path_ = std::filesystem::temp_directory_path() / ("lift_lab_dist_test_" + suffix);
    std::filesystem::create_directories(path_ / "assets");
  }

  ~TempDistDir() {
    std::error_code ec;
    std::filesystem::remove_all(path_, ec);
  }

  TempDistDir(const TempDistDir&) = delete;
  TempDistDir& operator=(const TempDistDir&) = delete;

  [[nodiscard]] const std::filesystem::path& path() const noexcept { return path_; }

  void write_file(const std::string& rel_path, const std::string& content) const {
    const auto full = path_ / rel_path;
    std::filesystem::create_directories(full.parent_path());
    std::ofstream out(full, std::ios::out | std::ios::binary | std::ios::trunc);
    out << content;
    out.flush();
  }

 private:
  std::filesystem::path path_;
};

[[nodiscard]] http::response<http::string_body> http_request(std::uint16_t port,
                                                             const std::string& target,
                                                             http::verb method = http::verb::get) {
  asio::io_context ioc;
  tcp::resolver resolver(ioc);
  beast::tcp_stream stream(ioc);
  const auto results = resolver.resolve("127.0.0.1", std::to_string(port));
  stream.connect(results);

  http::request<http::string_body> req{method, target, 11};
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

[[nodiscard]] bool verify_health_response(const http::response<http::string_body>& res) {
  if (res.result() != http::status::ok ||
      res[http::field::content_type] != "application/json; charset=utf-8" ||
      res[http::field::cache_control] != "no-store") {
    return false;
  }
  const auto body = nlohmann::json::parse(res.body());
  return body.at("status") == "ok" && body.at("service") == "lift-lab" &&
         body.at("version") == "0.1.0" && body.at("auth_mode") == "local_single_user" &&
         body.at("healthy_systems") == 2 && body.at("degraded_systems") == 0;
}

[[nodiscard]] bool verify_asset_headers(const http::response<http::string_body>& res,
                                        std::string_view expected_mime,
                                        std::string_view expected_cache) {
  return res.result() == http::status::ok && res[http::field::content_type] == expected_mime &&
         res[http::field::cache_control] == expected_cache;
}

[[nodiscard]] std::string run_health_and_config_ui_scenario() {
  const TempDistDir dist;
  dist.write_file("index.html", "<!doctype html><html><body>Lift Lab</body></html>");

  auto bus = std::make_shared<ws::Bus>();
  auto mock_cfg_ep = bus->create_endpoint(ws::EndpointConfig{.name = "mock-config"});
  if (!mock_cfg_ep.has_value()) {
    return "create_endpoint failed";
  }

  const nlohmann::json mock_ui_cfg{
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

  auto req_reg = bus->register_request_handler<lift_lab::config::GetUiRuntimeConfig>(
      *mock_cfg_ep, [mock_ui_cfg](const lift_lab::config::GetUiRuntimeConfig&) {
        return lift_lab::config::UiRuntimeConfigReply{
            .ok = true,
            .json_body = mock_ui_cfg.dump(),
            .version = 1,
        };
      });
  if (!req_reg.has_value() || !(*mock_cfg_ep)->start_worker().has_value()) {
    return "mock config handler registration failed";
  }

  lift_lab::transport::TransportConfig cfg{
      .bind_address = "127.0.0.1",
      .port = 0,
      .static_dist_dir = dist.path().string(),
      .auth_mode = "local_single_user",
  };
  lift_lab::transport::TransportSystem transport(bus, cfg, []() {
    return lift_lab::transport::HealthSummary{.healthy_systems = 2, .degraded_systems = 0};
  });

  if (!transport.start().has_value()) {
    return "transport start failed";
  }
  const std::uint16_t port = transport.bound_port();
  if (port == 0 || transport.health().status != lift_lab::HealthStatus::Healthy) {
    return "transport port or health invalid";
  }
  if (!verify_health_response(http_request(port, "/health"))) {
    return "/health contract mismatch";
  }

  const auto cfg_res = http_request(port, "/config/ui");
  if (!verify_asset_headers(cfg_res, "application/json; charset=utf-8", "no-store") ||
      nlohmann::json::parse(cfg_res.body()) != mock_ui_cfg) {
    return "/config/ui contract mismatch";
  }

  if (!bus->stop_and_drain().has_value() || !transport.stop().has_value() ||
      transport.bound_port() != 0) {
    return "transport teardown failed";
  }
  return "";
}

[[nodiscard]] std::string run_static_assets_scenario() {
  const TempDistDir dist;
  dist.write_file("index.html", "<!doctype html><div id=\"root\">app</div>");
  dist.write_file("sw.js", "self.addEventListener('fetch', () => {});");
  dist.write_file("manifest.webmanifest", R"({"name":"Lift Lab"})");
  dist.write_file("assets/app-abc123.js", "console.log('lift-lab');");
  dist.write_file("assets/style-def456.css", "body { margin: 0; }");

  auto bus = std::make_shared<ws::Bus>();
  lift_lab::transport::TransportSystem transport(bus, lift_lab::transport::TransportConfig{
                                                          .bind_address = "127.0.0.1",
                                                          .port = 0,
                                                          .static_dist_dir = dist.path().string(),
                                                      });
  if (!transport.start().has_value()) {
    return "transport start failed";
  }
  const std::uint16_t port = transport.bound_port();

  const auto js_res = http_request(port, "/assets/app-abc123.js");
  if (!verify_asset_headers(js_res, "text/javascript; charset=utf-8",
                            "public, max-age=31536000, immutable") ||
      js_res.body() != "console.log('lift-lab');") {
    return "hashed JS asset mismatch";
  }
  if (!verify_asset_headers(http_request(port, "/assets/style-def456.css"),
                            "text/css; charset=utf-8", "public, max-age=31536000, immutable")) {
    return "hashed CSS asset mismatch";
  }
  if (!verify_asset_headers(http_request(port, "/sw.js"), "text/javascript; charset=utf-8",
                            "no-cache")) {
    return "/sw.js header mismatch";
  }
  if (!verify_asset_headers(http_request(port, "/manifest.webmanifest"),
                            "application/manifest+json; charset=utf-8", "no-cache")) {
    return "/manifest.webmanifest header mismatch";
  }
  if (!verify_asset_headers(http_request(port, "/index.html"), "text/html; charset=utf-8",
                            "no-cache")) {
    return "/index.html header mismatch";
  }
  if (!transport.stop().has_value()) {
    return "transport stop failed";
  }
  return "";
}

[[nodiscard]] std::string run_spa_and_security_scenario() {
  const TempDistDir dist;
  dist.write_file("index.html", "<!doctype html><div id=\"root\">app</div>");

  auto bus = std::make_shared<ws::Bus>();
  lift_lab::transport::TransportSystem transport(bus, lift_lab::transport::TransportConfig{
                                                          .bind_address = "127.0.0.1",
                                                          .port = 0,
                                                          .static_dist_dir = dist.path().string(),
                                                      });
  if (!transport.start().has_value()) {
    return "transport start failed";
  }
  const std::uint16_t port = transport.bound_port();

  const auto spa_res = http_request(port, "/workout/today?tab=sets");
  if (!verify_asset_headers(spa_res, "text/html; charset=utf-8", "no-cache") ||
      spa_res.body() != "<!doctype html><div id=\"root\">app</div>") {
    return "SPA fallback mismatch";
  }

  const auto api_res = http_request(port, "/api/unknown/route");
  if (api_res.result() != http::status::not_found ||
      api_res[http::field::content_type] != "application/json; charset=utf-8" ||
      nlohmann::json::parse(api_res.body()).at("error").at("code") != "NotFound") {
    return "/api 404 JSON mismatch";
  }

  if (http_request(port, "/assets/does-not-exist.js").result() != http::status::not_found) {
    return "missing asset did not return 404";
  }

  for (const char* traversal : {"/../etc/passwd", "/%2e%2e/secret.txt",
                                "/assets/%2E%2E/%2E%2E/secret.txt", "/assets/%00evil.js"}) {
    const auto res = http_request(port, traversal);
    if (res.result() != http::status::bad_request && res.result() != http::status::forbidden) {
      return std::string("traversal was not rejected: ") + traversal;
    }
  }

  if (!transport.stop().has_value()) {
    return "transport stop failed";
  }
  return "";
}

[[nodiscard]] std::string run_websocket_scenario() {
  auto bus = std::make_shared<ws::Bus>();
  auto observer_ep = bus->create_endpoint(ws::EndpointConfig{.name = "ws-observer"});
  if (!observer_ep.has_value()) {
    return "create_endpoint failed";
  }

  std::mutex ev_mutex;
  std::condition_variable ev_cv;
  std::vector<lift_lab::transport::ClientConnected> connected;
  std::vector<lift_lab::transport::ClientDisconnected> disconnected;

  [[maybe_unused]] auto sub_conn = bus->subscribe<lift_lab::transport::ClientConnected>(
      *observer_ep, [&](const lift_lab::transport::ClientConnected& ev) {
        std::scoped_lock lock(ev_mutex);
        connected.push_back(ev);
        ev_cv.notify_all();
      });
  [[maybe_unused]] auto sub_disc = bus->subscribe<lift_lab::transport::ClientDisconnected>(
      *observer_ep, [&](const lift_lab::transport::ClientDisconnected& ev) {
        std::scoped_lock lock(ev_mutex);
        disconnected.push_back(ev);
        ev_cv.notify_all();
      });
  if (!(*observer_ep)->start_worker().has_value()) {
    return "observer start_worker failed";
  }

  lift_lab::transport::TransportSystem transport(bus, lift_lab::transport::TransportConfig{
                                                          .bind_address = "127.0.0.1",
                                                          .port = 0,
                                                          .auth_mode = "local_single_user",
                                                      });
  if (!transport.start().has_value()) {
    return "transport start failed";
  }
  const std::uint16_t port = transport.bound_port();

  {
    asio::io_context ioc;
    tcp::resolver resolver(ioc);
    websocket::stream<tcp::socket> ws(ioc);
    asio::connect(ws.next_layer(), resolver.resolve("127.0.0.1", std::to_string(port)));
    ws.handshake("127.0.0.1", "/ws");

    std::unique_lock lock(ev_mutex);
    const bool conn_ok = ev_cv.wait_for(lock, std::chrono::seconds(2), [&]() {
      return !connected.empty() && connected.front().user_id == "local_primary";
    });
    lock.unlock();
    if (!conn_ok) {
      return "ClientConnected event missing";
    }

    ws.write(asio::buffer(std::string("ping")));
    beast::flat_buffer buffer;
    ws.read(buffer);
    const std::string pong = beast::buffers_to_string(buffer.data());
    buffer.consume(buffer.size());
    if (pong != "pong") {
      return "expected pong reply";
    }

    [[maybe_unused]] const auto pushed = bus->send_command(lift_lab::transport::PushWsEvent{
        .event_type = "sync.tick",
        .payload_json = R"({"event":"sync.tick"})",
    });
    ws.read(buffer);
    if (beast::buffers_to_string(buffer.data()) != R"({"event":"sync.tick"})") {
      return "PushWsEvent payload mismatch";
    }

    ws.close(websocket::close_code::normal);

    lock.lock();
    const bool disc_ok = ev_cv.wait_for(lock, std::chrono::seconds(2), [&]() {
      return !disconnected.empty() && disconnected.front().user_id == "local_primary";
    });
    lock.unlock();
    if (!disc_ok) {
      return "ClientDisconnected event missing";
    }
  }

  // Keep a second WS client open during shutdown to verify clean forced teardown.
  asio::io_context ioc2;
  tcp::resolver resolver2(ioc2);
  websocket::stream<tcp::socket> ws2(ioc2);
  asio::connect(ws2.next_layer(), resolver2.resolve("127.0.0.1", std::to_string(port)));
  ws2.handshake("127.0.0.1", "/ws");

  const bool stopped_ok = bus->stop_and_drain().has_value() && transport.stop().has_value();

  beast::error_code close_ec;
  [[maybe_unused]] const auto shutdown_ec =
      ws2.next_layer().shutdown(tcp::socket::shutdown_both, close_ec);
  [[maybe_unused]] const auto closed_ec = ws2.next_layer().close(close_ec);
  if (!stopped_ok) {
    return "shutdown with active WS client failed";
  }
  return "";
}

}  // namespace

TEST_CASE("TransportSystem serves /health and /config/ui over ws::Bus on ephemeral port",
          "[transport]") {
  CHECK(run_health_and_config_ui_scenario().empty());
}

TEST_CASE("TransportSystem serves static assets with immutable and no-cache headers",
          "[transport]") {
  CHECK(run_static_assets_scenario().empty());
}

TEST_CASE("TransportSystem handles SPA fallback, /api 404 JSON, and path traversal rejection",
          "[transport]") {
  CHECK(run_spa_and_security_scenario().empty());
}

TEST_CASE("TransportSystem auth middleware seam resolves local_single_user and rejects unknown",
          "[transport]") {
  const auto local_ctx =
      lift_lab::transport::TransportSystem::authenticate_request("local_single_user", std::nullopt);
  CHECK((local_ctx.authenticated && local_ctx.user_id == "local_primary" &&
         local_ctx.auth_mode == "local_single_user"));

  const auto invalid_ctx =
      lift_lab::transport::TransportSystem::authenticate_request("unsupported_mode", std::nullopt);
  CHECK(!invalid_ctx.authenticated);

  auto bus = std::make_shared<ws::Bus>();
  lift_lab::transport::TransportSystem transport(bus, lift_lab::transport::TransportConfig{
                                                          .bind_address = "127.0.0.1",
                                                          .port = 0,
                                                          .auth_mode = "unsupported_mode",
                                                      });
  REQUIRE(transport.start().has_value());
  CHECK(http_request(transport.bound_port(), "/health").result() == http::status::unauthorized);
  REQUIRE(transport.stop().has_value());
}

TEST_CASE("TransportSystem handles WebSocket /ws ping/pong, bus push, and clean shutdown",
          "[transport]") {
  CHECK(run_websocket_scenario().empty());
}
