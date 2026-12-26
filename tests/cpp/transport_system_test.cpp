#include "systems/transport/transport_system.hpp"

#include <ws/bus/bus.h>

#include <atomic>
#include <boost/asio/buffer.hpp>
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
#include <functional>
#include <memory>
#include <mutex>
#include <nlohmann/json.hpp>
#include <stdexcept>
#include <string>
#include <string_view>
#include <thread>
#include <utility>
#include <vector>

#include "systems/catalog_program/catalog_program_types.hpp"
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

namespace cat = lift_lab::catalog_program;
using lift_lab::transport::TransportConfig;
using lift_lab::transport::TransportSystem;
using namespace std::chrono_literals;

struct RequestSpec {
  http::verb method = http::verb::get;
  std::string target = "/";
  // An empty host sends no Host header.
  std::string host = "127.0.0.1";
  // GCC wants these defaults for designated initializers; clang-tidy calls them
  // redundant.
  // NOLINTNEXTLINE(readability-redundant-member-init)
  std::vector<std::pair<std::string, std::string>> headers{};
  // NOLINTNEXTLINE(readability-redundant-member-init)
  std::string body{};
};

// One client connection, so that a test can send now and read later.
class Client {
 public:
  explicit Client(std::uint16_t port) : stream_(ioc_) {
    stream_.socket().connect({asio::ip::make_address("127.0.0.1"), port});
  }

  void send(const RequestSpec& spec) {
    http::request<http::string_body> req{spec.method, spec.target, 11};
    if (!spec.host.empty()) {
      req.set(http::field::host, spec.host);
    }
    for (const auto& [name, value] : spec.headers) {
      req.set(name, value);
    }
    if (!spec.body.empty()) {
      req.body() = spec.body;
      req.prepare_payload();
    }
    http::write(stream_, req);
  }

  // Status 0 (unknown) with the error text as body when no response arrives.
  [[nodiscard]] http::response<http::string_body> receive() {
    http::response<http::string_body> res;
    beast::error_code ec;
    http::read(stream_, buffer_, res, ec);
    if (!ec) {
      return res;
    }
    http::response<http::string_body> failed;
    failed.result(http::status::unknown);
    failed.body() = ec.message();
    return failed;
  }

  void close() {
    beast::error_code ec;
    [[maybe_unused]] const auto shutdown_ec =
        stream_.socket().shutdown(tcp::socket::shutdown_both, ec);
    [[maybe_unused]] const auto close_ec = stream_.socket().close(ec);
  }

 private:
  asio::io_context ioc_;
  beast::tcp_stream stream_;
  beast::flat_buffer buffer_;
};

[[nodiscard]] http::response<http::string_body> fetch(std::uint16_t port, const RequestSpec& spec) {
  Client client(port);
  client.send(spec);
  return client.receive();
}

[[nodiscard]] unsigned status_of(std::uint16_t port, const RequestSpec& spec) {
  return fetch(port, spec).result_int();
}

// Holds a bus handler until the test lets it go.
class Gate {
 public:
  void block() {
    std::unique_lock lock(mutex_);
    ++entered_;
    cv_.notify_all();
    cv_.wait_for(lock, 8s, [this]() { return open_; });
  }
  [[nodiscard]] bool wait_entered() {
    std::unique_lock lock(mutex_);
    return cv_.wait_for(lock, 3s, [this]() { return entered_ > 0; });
  }
  void release() {
    std::scoped_lock lock(mutex_);
    open_ = true;
    cv_.notify_all();
  }

 private:
  std::mutex mutex_;
  std::condition_variable cv_;
  int entered_ = 0;
  bool open_ = false;
};

// A bus with a GetProgramRequest handler standing in for the catalog system.
struct FakeCatalog {
  using Handler = std::function<cat::GetProgramReply(const cat::GetProgramRequest&)>;

  explicit FakeCatalog(Handler handler) {
    auto created = bus->create_endpoint(ws::EndpointConfig{.name = "fake-catalog-endpoint"});
    REQUIRE(created.has_value());
    endpoint = std::move(*created);
    auto registration =
        bus->register_request_handler<cat::GetProgramRequest>(endpoint, std::move(handler));
    REQUIRE(registration.has_value());
    reg = std::move(*registration);
    REQUIRE(endpoint->start_worker().has_value());
  }
  ~FakeCatalog() { [[maybe_unused]] const auto drained = bus->stop_and_drain(); }

  std::shared_ptr<ws::Bus> bus = std::make_shared<ws::Bus>();
  std::shared_ptr<ws::Endpoint> endpoint;
  ws::RegistrationHandle reg;
};

[[nodiscard]] cat::GetProgramReply missing_program() {
  return cat::GetProgramReply{.ok = false,
                              .error_code = cat::CatalogErrorCode::kNotFound,
                              .error_message = "program not found"};
}

[[nodiscard]] TransportConfig loopback_config(const TempDistDir& dist) {
  return TransportConfig{.bind_address = "127.0.0.1",
                         .port = 0,
                         .static_dist_dir = dist.path().string(),
                         .bus_request_timeout_ms = 8000};
}

[[nodiscard]] std::uint16_t started_port(TransportSystem& transport) {
  REQUIRE(transport.start().has_value());
  return transport.bound_port();
}

[[nodiscard]] unsigned websocket_status(
    std::uint16_t port, const std::string& host,
    const std::vector<std::pair<std::string, std::string>>& headers) {
  asio::io_context ioc;
  websocket::stream<tcp::socket> ws(ioc);
  ws.next_layer().connect({asio::ip::make_address("127.0.0.1"), port});
  ws.set_option(websocket::stream_base::decorator([&](websocket::request_type& req) {
    for (const auto& [name, value] : headers) {
      req.set(name, value);
    }
  }));
  websocket::response_type response;
  beast::error_code ec;
  ws.handshake(response, host, "/ws", ec);
  return response.result_int();
}

using Headers = std::vector<std::pair<std::string, std::string>>;
using Expectations = std::vector<std::pair<RequestSpec, unsigned>>;

// One line per request whose status differs from the expected one.
[[nodiscard]] std::string mismatches(std::uint16_t port, const Expectations& cases) {
  std::string out;
  for (std::size_t i = 0; i < cases.size(); ++i) {
    const auto& [spec, expected] = cases[i];
    const unsigned actual = status_of(port, spec);
    if (actual != expected) {
      out += "#" + std::to_string(i) + " " + spec.host + " " + spec.target + ": " +
             std::to_string(actual) + " instead of " + std::to_string(expected) + "\n";
    }
  }
  return out;
}

// A POST whose empty JSON object passes the guard and fails in the route with 400.
[[nodiscard]] RequestSpec preview_post(Headers headers, const std::string& host = "127.0.0.1") {
  headers.emplace_back("Accept", "application/json");
  return {.method = http::verb::post,
          .target = "/api/v1/programs/preview-balance",
          .host = host,
          .headers = std::move(headers),
          .body = "{}"};
}

// A started server that needs no bus handlers.
struct PlainServer {
  explicit PlainServer(std::vector<std::string> allowed_hosts) {
    dist.write_file("index.html", "app");
    TransportConfig cfg = loopback_config(dist);
    cfg.allowed_hosts = std::move(allowed_hosts);
    transport = std::make_unique<TransportSystem>(std::make_shared<ws::Bus>(), cfg);
    port = started_port(*transport);
  }

  TempDistDir dist;
  std::unique_ptr<TransportSystem> transport;
  std::uint16_t port = 0;
};

// What is wrong with a host that should be served, or refused; empty when nothing.
[[nodiscard]] std::string check_served_hosts(std::uint16_t port,
                                             const std::vector<std::string>& hosts) {
  Expectations cases;
  for (const auto& host : hosts) {
    cases.push_back({{.host = host}, 200});
    cases.push_back({{.target = "/health", .host = host}, 200});
  }
  return mismatches(port, cases);
}

[[nodiscard]] std::string check_refused_host(std::uint16_t port, const std::string& host) {
  std::string out;
  for (const char* target : {"/", "/health", "/assets/x.js", "/api/v1/programs"}) {
    const auto res =
        fetch(port, {.target = target, .host = host, .headers = {{"Accept", "application/json"}}});
    if (res.result_int() != 421 || res.body().find("LIFT_LAB_ALLOWED_HOSTS") == std::string::npos) {
      out += host + " " + target + ": " + std::to_string(res.result_int()) + "\n";
    }
  }
  return out;
}

// A server fault must name the request and nothing internal; empty when it does.
[[nodiscard]] std::string check_generic_fault(std::uint16_t port, const std::string& target,
                                              unsigned status) {
  const auto res =
      fetch(port, {.target = target,
                   .headers = {{"Accept", "application/json"}, {"X-Correlation-Id", "req-42"}}});
  const std::string& body = res.body();
  bool ok = res.result_int() == status && body.find("req-42") != std::string::npos;
  for (const char* leak : {"sqlite", "/var", "endpoint", "handler", "boom"}) {
    ok = ok && body.find(leak) == std::string::npos;
  }
  return ok ? std::string{} : target + ": " + std::to_string(res.result_int()) + " " + body + "\n";
}

[[nodiscard]] std::vector<std::unique_ptr<Client>> send_each(std::uint16_t port, int count,
                                                             const std::string& target) {
  std::vector<std::unique_ptr<Client>> clients;
  for (int i = 0; i < count; ++i) {
    clients.push_back(std::make_unique<Client>(port));
    clients.back()->send({.target = target});
    std::this_thread::sleep_for(50ms);
  }
  return clients;
}

[[nodiscard]] std::vector<unsigned> statuses_of(std::vector<std::unique_ptr<Client>>& clients) {
  std::vector<unsigned> statuses;
  statuses.reserve(clients.size());
  for (auto& client : clients) {
    statuses.push_back(client->receive().result_int());
  }
  return statuses;
}

// Counts the WebSocket connect and disconnect events on a bus.
class WsObserver {
 public:
  explicit WsObserver(const std::shared_ptr<ws::Bus>& bus) {
    auto created = bus->create_endpoint(ws::EndpointConfig{.name = "ws-observer"});
    REQUIRE(created.has_value());
    endpoint_ = std::move(*created);
    auto connected = bus->subscribe<lift_lab::transport::ClientConnected>(
        endpoint_, [this](const lift_lab::transport::ClientConnected&) { note(connected_); });
    auto gone = bus->subscribe<lift_lab::transport::ClientDisconnected>(
        endpoint_, [this](const lift_lab::transport::ClientDisconnected&) { note(gone_); });
    REQUIRE(connected.has_value());
    REQUIRE(gone.has_value());
    connected_sub_ = std::move(*connected);
    gone_sub_ = std::move(*gone);
    REQUIRE(endpoint_->start_worker().has_value());
  }

  [[nodiscard]] bool wait_connected() { return wait(connected_); }
  [[nodiscard]] bool wait_disconnected() { return wait(gone_); }

 private:
  void note(bool& flag) {
    std::scoped_lock lock(mutex_);
    flag = true;
    cv_.notify_all();
  }
  [[nodiscard]] bool wait(const bool& flag) {
    std::unique_lock lock(mutex_);
    return cv_.wait_for(lock, 3s, [&flag]() { return flag; });
  }

  std::mutex mutex_;
  std::condition_variable cv_;
  bool connected_ = false;
  bool gone_ = false;
  std::shared_ptr<ws::Endpoint> endpoint_;
  ws::SubscriptionHandle connected_sub_;
  ws::SubscriptionHandle gone_sub_;
};

[[nodiscard]] bool push_messages(ws::Bus& bus, int count, std::size_t size) {
  const std::string payload(size, 'x');
  bool sent = true;
  for (int i = 0; i < count; ++i) {
    sent = bus.send_command(
                  lift_lab::transport::PushWsEvent{.event_type = "flood", .payload_json = payload})
               .has_value() &&
           sent;
  }
  return sent;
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

TEST_CASE("Mutating requests need an explicit API Content-Type", "[transport][security]") {
  const PlainServer server({});
  const Expectations cases{
      {preview_post({}), 415},
      {preview_post({{"Content-Type", "text/plain"}}), 415},
      {preview_post({{"Content-Type", "application/x-www-form-urlencoded"}}), 415},
      // Also without a body.
      {{.method = http::verb::post, .target = "/api/v1/notes/pinned/n1/dismiss"}, 415},
      {preview_post({{"Content-Type", "application/json"}}), 400},
  };
  CHECK(mismatches(server.port, cases).empty());
}

TEST_CASE("Mutating requests need a matching Origin and a same-site fetch",
          "[transport][security]") {
  const PlainServer server({"lift-lab.local"});
  const std::pair<std::string, std::string> json{"Content-Type", "application/json"};
  const Expectations cases{
      {preview_post({json, {"Origin", "https://evil.example"}}), 403},
      {preview_post({json, {"Origin", "null"}}), 403},
      {preview_post({json, {"Origin", "http://127.0.0.1:81"}}), 403},
      {preview_post({json, {"Sec-Fetch-Site", "cross-site"}}), 403},
      // Default ports, the Vite proxy, and TLS ending at Caddy.
      {preview_post({json, {"Origin", "http://127.0.0.1:80"}}), 400},
      {preview_post({json, {"Origin", "https://127.0.0.1"}}), 400},
      {preview_post({json, {"Origin", "http://127.0.0.1:20610"}, {"Sec-Fetch-Site", "same-origin"}},
                    "127.0.0.1:20610"),
       400},
      {preview_post({json, {"Origin", "https://Lift-Lab.local:20643"}}, "lift-lab.local:20643"),
       400},
      // Following a link from another site is a safe request and stays possible.
      {{.headers = {{"Sec-Fetch-Site", "cross-site"}}}, 200},
  };
  CHECK(mismatches(server.port, cases).empty());
  const auto denied = fetch(server.port, preview_post({json, {"Origin", "https://evil.example"}}));
  CHECK(nlohmann::json::parse(denied.body()).at("error").at("code") ==
        "ERROR_CODE_PERMISSION_DENIED");
}

TEST_CASE("WebSocket upgrades from another origin or an unknown host are refused",
          "[transport][security]") {
  const PlainServer server({});
  CHECK(websocket_status(server.port, "127.0.0.1", {{"Origin", "https://evil.example"}}) == 403);
  CHECK(websocket_status(server.port, "127.0.0.1", {{"Sec-Fetch-Site", "cross-site"}}) == 403);
  CHECK(websocket_status(server.port, "evil.example", {}) == 421);
  CHECK(websocket_status(server.port, "127.0.0.1", {{"Origin", "http://127.0.0.1"}}) == 101);
}

TEST_CASE("Host must be an IP literal, localhost or an allowed name", "[transport][security]") {
  const PlainServer server({"Lift-Lab.local:443", "https://box.lan", "not a host"});
  CHECK(check_served_hosts(server.port, {"127.0.0.1", "192.168.1.5:20643", "[::1]:20600",
                                         "[fd00::2]", "localhost:20600", "app.localhost",
                                         "lift-lab.local", "LIFT-LAB.LOCAL:20643", "box.lan"})
            .empty());
  CHECK(check_refused_host(server.port, "evil.example").empty());
  CHECK(check_refused_host(server.port, "lift-lab.local.evil.example").empty());
  CHECK(check_refused_host(server.port, "127.0.0.1.nip.io").empty());
  CHECK(check_refused_host(server.port, "localhost.evil.example:20600").empty());
  CHECK(mismatches(server.port, {{{.host = ""}, 400}, {{.host = "a@b"}, 400}}).empty());
}

TEST_CASE("IDs containing '/' are routed by raw segments and source maps are not served",
          "[transport][routing]") {
  const TempDistDir dist;
  dist.write_file("index.html", "app");
  dist.write_file("assets/app.js.map", "{}");
  dist.write_file("assets/APP.MAP", "{}");
  std::mutex ids_mutex;
  std::vector<std::string> ids;
  FakeCatalog catalog([&](const cat::GetProgramRequest& req) {
    std::scoped_lock lock(ids_mutex);
    ids.push_back(req.program_id);
    return missing_program();
  });
  TransportSystem transport(catalog.bus, loopback_config(dist));
  const std::uint16_t port = started_port(transport);

  const Expectations cases{
      {{.target = "/api/v1/programs/push%2Fpull%20a"}, 404},
      {{.target = "/api/v1/programs/%2E%2E"}, 400},
      {{.target = "/api/v1/programs/a%00b"}, 400},
      {{.target = "/api%2Fv1%2Fprograms%2Fx"}, 404},
      {{.target = "/assets/app.js.map"}, 404},
      {{.target = "/assets/app.js%2Emap"}, 404},
      {{.target = "/assets/APP.MAP"}, 404},
  };
  CHECK(mismatches(port, cases).empty());
  std::scoped_lock lock(ids_mutex);
  CHECK(ids == std::vector<std::string>{"push/pull a"});
}

TEST_CASE("5xx responses carry a generic message and the request ID", "[transport][errors]") {
  const TempDistDir dist;
  FakeCatalog catalog([](const cat::GetProgramRequest&) {
    return cat::GetProgramReply{
        .ok = false,
        .error_code = cat::CatalogErrorCode::kPersistenceError,
        .error_message = "sqlite: disk I/O error at /var/lib/lift-lab/lift_lab.db",
        .field_errors = {{.field_path = "/var/x", .code = "io", .message = "/var/x"}}};
  });
  TransportSystem transport(catalog.bus, loopback_config(dist),
                            []() -> lift_lab::transport::HealthSummary {
                              throw std::runtime_error("boom at /var/lib/secret");
                            });
  const std::uint16_t port = started_port(transport);

  // A store error, a missing bus handler on each envelope, and a handler that throws.
  CHECK(check_generic_fault(port, "/api/v1/programs/p1", 500).empty());
  CHECK(check_generic_fault(port, "/api/v1/programs", 503).empty());
  CHECK(check_generic_fault(port, "/config/ui", 503).empty());
  CHECK(check_generic_fault(port, "/health", 500).empty());
  CHECK(check_generic_fault(port, "/api/v1/programs/p1", 500).empty());
}

TEST_CASE("/health answers while slow requests outnumber the I/O threads", "[transport][workers]") {
  const TempDistDir dist;
  Gate gate;
  FakeCatalog catalog([&](const cat::GetProgramRequest&) {
    gate.block();
    return missing_program();
  });
  TransportConfig cfg = loopback_config(dist);
  cfg.io_threads = 2;
  cfg.worker_threads = 3;
  cfg.max_queued_requests = 1;
  TransportSystem transport(catalog.bus, cfg);
  const std::uint16_t port = started_port(transport);

  auto slow = send_each(port, 4, "/api/v1/programs/slow");
  REQUIRE(gate.wait_entered());

  // Three are being handled, one is queued: the next one is refused at once.
  CHECK(
      mismatches(port, {{{.target = "/api/v1/programs/extra"}, 503}, {{.target = "/health"}, 200}})
          .empty());

  gate.release();
  CHECK(statuses_of(slow) == std::vector<unsigned>{404, 404, 404, 404});
}

TEST_CASE("Pipelined requests on one connection are answered in order", "[transport][workers]") {
  const TempDistDir dist;
  dist.write_file("index.html", "app");
  FakeCatalog catalog([](const cat::GetProgramRequest&) {
    std::this_thread::sleep_for(200ms);
    return missing_program();
  });
  TransportSystem transport(catalog.bus, loopback_config(dist));
  const std::uint16_t port = started_port(transport);

  Client client(port);
  client.send({.target = "/api/v1/programs/p1"});
  client.send({.target = "/"});
  CHECK(client.receive().result_int() == 404);
  CHECK(client.receive().body() == "app");
}

TEST_CASE("stop() lets requests in flight finish, even after their client left",
          "[transport][workers][shutdown]") {
  const TempDistDir dist;
  dist.write_file("index.html", "app");
  Gate gate;
  FakeCatalog catalog([&](const cat::GetProgramRequest&) {
    gate.block();
    return missing_program();
  });
  TransportSystem transport(catalog.bus, loopback_config(dist));
  const std::uint16_t port = started_port(transport);

  Client idle(port);
  idle.send({});
  CHECK(idle.receive().result_int() == 200);
  Client leaving(port);
  leaving.send({.target = "/api/v1/programs/a"});
  REQUIRE(gate.wait_entered());
  leaving.close();
  auto waiting = send_each(port, 1, "/api/v1/programs/b");

  bool stopped = false;
  std::thread stopper([&]() { stopped = transport.stop().has_value(); });
  std::this_thread::sleep_for(200ms);
  gate.release();

  const auto res = waiting.front()->receive();
  stopper.join();
  CHECK((res.result_int() == 404 && !res.keep_alive()));
  CHECK(stopped);
  CHECK(idle.receive().result() == http::status::unknown);
}

TEST_CASE("stop() does not wait for a stuck request beyond its bounds",
          "[transport][workers][shutdown]") {
  const TempDistDir dist;
  Gate gate;
  FakeCatalog catalog([&](const cat::GetProgramRequest&) {
    gate.block();
    return missing_program();
  });
  TransportConfig cfg = loopback_config(dist);
  cfg.bus_request_timeout_ms = 700;
  cfg.shutdown_drain_timeout_ms = 100;
  TransportSystem transport(catalog.bus, cfg);
  const std::uint16_t port = started_port(transport);

  auto stuck = send_each(port, 1, "/api/v1/programs/a");
  REQUIRE(gate.wait_entered());

  const auto began = std::chrono::steady_clock::now();
  REQUIRE(transport.stop().has_value());
  CHECK(std::chrono::steady_clock::now() - began < 3s);
  CHECK(stuck.front()->receive().result() == http::status::unknown);
  gate.release();
}

TEST_CASE("A request that arrives just before the read deadline keeps its response",
          "[transport][deadline]") {
  const TempDistDir dist;
  FakeCatalog catalog([](const cat::GetProgramRequest&) {
    std::this_thread::sleep_for(600ms);
    return missing_program();
  });
  TransportConfig cfg = loopback_config(dist);
  cfg.read_timeout_ms = 900;
  TransportSystem transport(catalog.bus, cfg);
  const std::uint16_t port = started_port(transport);

  Client client(port);
  std::this_thread::sleep_for(500ms);
  client.send({.target = "/api/v1/programs/a"});
  CHECK(client.receive().result_int() == 404);
}

TEST_CASE("A WebSocket client that does not read is disconnected", "[transport][websocket]") {
  const TempDistDir dist;
  auto bus = std::make_shared<ws::Bus>();
  WsObserver observer(bus);
  TransportConfig cfg = loopback_config(dist);
  cfg.max_ws_queued_messages = 4;
  TransportSystem transport(bus, cfg);
  const std::uint16_t port = started_port(transport);

  asio::io_context ioc;
  websocket::stream<tcp::socket> ws(ioc);
  ws.next_layer().connect({asio::ip::make_address("127.0.0.1"), port});
  ws.handshake("127.0.0.1", "/ws");
  REQUIRE(observer.wait_connected());

  REQUIRE(push_messages(*bus, 32, 1U << 20U));
  CHECK(observer.wait_disconnected());
  [[maybe_unused]] const auto drained = bus->stop_and_drain();
}
