#include "systems/transport/transport_system.hpp"

#include <algorithm>
#include <atomic>
#include <boost/asio/dispatch.hpp>
#include <boost/asio/executor_work_guard.hpp>
#include <boost/asio/io_context.hpp>
#include <boost/asio/ip/address.hpp>
#include <boost/asio/ip/tcp.hpp>
#include <boost/asio/post.hpp>
#include <boost/asio/strand.hpp>
#include <boost/beast/core.hpp>
#include <boost/beast/http.hpp>
#include <boost/beast/websocket.hpp>
#include <cctype>
#include <charconv>
#include <chrono>
#include <condition_variable>
#include <cstddef>
#include <cstdint>
#include <deque>
#include <exception>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <memory>
#include <mutex>
#include <nlohmann/json.hpp>
#include <optional>
#include <sstream>
#include <string>
#include <string_view>
#include <system_error>
#include <thread>
#include <unordered_map>
#include <utility>
#include <vector>

#include "systems/config/config_types.hpp"
#include "systems/transport/request_guard.hpp"
#include "systems/transport/routes_catalog.hpp"
#include "systems/transport/routes_sync.hpp"
#include "systems/transport/worker_pool.hpp"

namespace lift_lab::transport {

namespace {

namespace asio = boost::asio;
namespace beast = boost::beast;
namespace http = beast::http;
namespace websocket = beast::websocket;
using tcp = asio::ip::tcp;

constexpr std::string_view kJsonContentType = "application/json; charset=utf-8";
constexpr std::string_view kHtmlContentType = "text/html; charset=utf-8";
constexpr std::string_view kCacheNoStore = "no-store";
constexpr std::string_view kCacheNoCache = "no-cache";
constexpr std::string_view kCacheImmutable = "public, max-age=31536000, immutable";
constexpr std::string_view kCorrelationHeader = "X-Correlation-Id";

struct ResolvedCorrelation {
  std::string header_value;
  ws::CorrelationId bus_id = ws::kNoCorrelationId;
};

[[nodiscard]] ResolvedCorrelation resolve_correlation(const http::request<http::string_body>& req) {
  if (const auto it = req.find(kCorrelationHeader); it != req.end()) {
    const std::string_view raw(it->value().data(), it->value().size());
    // The value is echoed into headers, bodies and logs.
    const bool printable = raw.size() <= 128 &&
                           std::ranges::all_of(raw, [](char ch) { return ch >= ' ' && ch <= '~'; });
    if (!raw.empty() && printable) {
      std::uint64_t parsed = 0;
      const auto [ptr, ec] = std::from_chars(raw.data(), raw.data() + raw.size(), parsed);
      if (ec == std::errc{} && ptr == raw.data() + raw.size() && parsed != ws::kNoCorrelationId) {
        return ResolvedCorrelation{.header_value = std::string(raw), .bus_id = parsed};
      }
      // Deterministic non-zero FNV-1a 64-bit hash for arbitrary string correlation IDs.
      std::uint64_t hash = 14695981039346656037ULL;
      for (const char ch : raw) {
        hash ^= static_cast<std::uint8_t>(ch);
        hash *= 1099511628211ULL;
      }
      if (hash == ws::kNoCorrelationId) {
        hash = 1;
      }
      return ResolvedCorrelation{.header_value = std::string(raw), .bus_id = hash};
    }
  }
  const ws::CorrelationId generated = ws::next_correlation_id();
  return ResolvedCorrelation{.header_value = std::to_string(generated), .bus_id = generated};
}

[[nodiscard]] std::string_view extract_query_string(std::string_view target) noexcept {
  const std::size_t q_pos = target.find('?');
  if (q_pos == std::string_view::npos) {
    return {};
  }
  const std::string_view after_q = target.substr(q_pos + 1);
  const std::size_t hash_pos = after_q.find('#');
  if (hash_pos == std::string_view::npos) {
    return after_q;
  }
  return after_q.substr(0, hash_pos);
}

void ensure_correlation_header(http::response<http::string_body>& res,
                               std::string_view correlation_id) {
  if (!correlation_id.empty() && !res.contains(kCorrelationHeader)) {
    res.set(kCorrelationHeader, correlation_id);
  }
}

[[nodiscard]] int hex_digit_value(char ch) noexcept {
  if (ch >= '0' && ch <= '9') {
    return ch - '0';
  }
  if (ch >= 'a' && ch <= 'f') {
    return 10 + (ch - 'a');
  }
  if (ch >= 'A' && ch <= 'F') {
    return 10 + (ch - 'A');
  }
  return -1;
}

[[nodiscard]] std::string_view strip_query_and_fragment(std::string_view target) noexcept {
  const std::size_t q_pos = target.find_first_of("?#");
  if (q_pos == std::string_view::npos) {
    return target;
  }
  return target.substr(0, q_pos);
}

[[nodiscard]] std::optional<std::string> percent_decode_path(std::string_view raw_path) {
  std::string decoded;
  decoded.reserve(raw_path.size());

  for (std::size_t i = 0; i < raw_path.size(); ++i) {
    const char ch = raw_path[i];
    if (ch == '\0' || ch == '\\') {
      return std::nullopt;
    }
    if (ch != '%') {
      decoded.push_back(ch);
      continue;
    }
    if (i + 2 >= raw_path.size()) {
      return std::nullopt;
    }
    const int hi = hex_digit_value(raw_path[i + 1]);
    const int lo = hex_digit_value(raw_path[i + 2]);
    if (hi < 0 || lo < 0) {
      return std::nullopt;
    }
    const auto byte_val = static_cast<char>((hi << 4) | lo);
    if (byte_val == '\0' || byte_val == '\\') {
      return std::nullopt;
    }
    decoded.push_back(byte_val);
    i += 2;
  }

  return decoded;
}

[[nodiscard]] bool contains_parent_segment(std::string_view path) noexcept {
  std::size_t pos = 0;
  while (pos < path.size()) {
    const std::size_t next = path.find('/', pos);
    const std::string_view segment =
        (next == std::string_view::npos) ? path.substr(pos) : path.substr(pos, next - pos);
    if (segment == "..") {
      return true;
    }
    if (next == std::string_view::npos) {
      break;
    }
    pos = next + 1;
  }
  return false;
}

[[nodiscard]] std::optional<std::string> decode_and_sanitize_path(std::string_view raw_path) {
  if (raw_path.empty() || raw_path.front() != '/') {
    return std::nullopt;
  }
  auto decoded = percent_decode_path(raw_path);
  if (!decoded.has_value() || contains_parent_segment(*decoded)) {
    return std::nullopt;
  }
  return decoded;
}

// Splits the raw path first and decodes each segment afterwards, so that an
// encoded '/' stays inside the ID it belongs to.
[[nodiscard]] std::optional<std::vector<std::string>> decode_path_segments(
    std::string_view raw_path) {
  if (raw_path.empty() || raw_path.front() != '/') {
    return std::nullopt;
  }
  raw_path.remove_prefix(1);
  std::vector<std::string> segments;
  while (!raw_path.empty()) {
    const std::size_t slash = raw_path.find('/');
    auto decoded = percent_decode_path(raw_path.substr(0, slash));
    if (!decoded.has_value() || *decoded == "..") {
      return std::nullopt;
    }
    segments.push_back(std::move(*decoded));
    if (slash == std::string_view::npos) {
      break;
    }
    raw_path.remove_prefix(slash + 1);
  }
  return segments;
}

[[nodiscard]] bool is_api_v1(const std::vector<std::string>& segments) noexcept {
  return segments.size() >= 2 && segments[0] == "api" && segments[1] == "v1";
}

[[nodiscard]] bool is_sync_v1(const std::vector<std::string>& segments) noexcept {
  return segments.size() >= 3 && segments[2] == "sync";
}

[[nodiscard]] std::string_view header_value(const http::request<http::string_body>& req,
                                            std::string_view name) noexcept {
  if (const auto it = req.find(name); it != req.end()) {
    return {it->value().data(), it->value().size()};
  }
  return {};
}

// Anything that can change state, or that a page can send without a preflight.
[[nodiscard]] bool is_mutating(http::verb method) noexcept {
  return method != http::verb::get && method != http::verb::head && method != http::verb::options;
}

[[nodiscard]] bool has_file_extension(std::string_view path) noexcept {
  const std::size_t last_slash = path.rfind('/');
  const std::string_view tail =
      (last_slash == std::string_view::npos) ? path : path.substr(last_slash + 1);
  if (tail.empty()) {
    return false;
  }
  const std::size_t dot = tail.rfind('.');
  return dot != std::string_view::npos && dot > 0 && dot + 1 < tail.size();
}

[[nodiscard]] std::string to_lower_ascii(std::string_view input) {
  std::string out(input);
  std::ranges::transform(out, out.begin(),
                         [](unsigned char ch) { return static_cast<char>(std::tolower(ch)); });
  return out;
}

[[nodiscard]] std::string_view mime_type_for_path(const std::filesystem::path& file_path) {
  const std::string ext = to_lower_ascii(file_path.extension().string());
  if (ext == ".html") {
    return kHtmlContentType;
  }
  if (ext == ".js" || ext == ".mjs") {
    return "text/javascript; charset=utf-8";
  }
  if (ext == ".css") {
    return "text/css; charset=utf-8";
  }
  if (ext == ".json") {
    return kJsonContentType;
  }
  if (ext == ".webmanifest") {
    return "application/manifest+json; charset=utf-8";
  }
  if (ext == ".svg") {
    return "image/svg+xml";
  }
  if (ext == ".png") {
    return "image/png";
  }
  if (ext == ".ico") {
    return "image/x-icon";
  }
  if (ext == ".wasm") {
    return "application/wasm";
  }
  if (ext == ".txt") {
    return "text/plain; charset=utf-8";
  }
  return "application/octet-stream";
}

[[nodiscard]] std::string_view cache_control_for_static_path(std::string_view path) noexcept {
  if (path.starts_with("/assets/")) {
    return kCacheImmutable;
  }
  if (path == "/sw.js" || path == "/manifest.webmanifest" || path == "/index.html" || path == "/") {
    return kCacheNoCache;
  }
  return kCacheNoCache;
}

[[nodiscard]] bool is_path_within_root(const std::filesystem::path& candidate,
                                       const std::filesystem::path& root) {
  std::error_code ec;
  const auto canonical_root = std::filesystem::weakly_canonical(root, ec);
  if (ec) {
    return false;
  }
  const auto canonical_candidate = std::filesystem::weakly_canonical(candidate, ec);
  if (ec) {
    return false;
  }

  auto root_it = canonical_root.begin();
  auto cand_it = canonical_candidate.begin();
  for (; root_it != canonical_root.end(); ++root_it, ++cand_it) {
    if (cand_it == canonical_candidate.end() || *root_it != *cand_it) {
      return false;
    }
  }
  return true;
}

[[nodiscard]] std::optional<std::string> read_regular_file(const std::filesystem::path& file_path) {
  std::error_code ec;
  if (!std::filesystem::is_regular_file(file_path, ec) || ec) {
    return std::nullopt;
  }
  std::ifstream input(file_path, std::ios::in | std::ios::binary);
  if (!input.is_open()) {
    return std::nullopt;
  }
  std::ostringstream buffer;
  buffer << input.rdbuf();
  if (input.bad()) {
    return std::nullopt;
  }
  return buffer.str();
}

[[nodiscard]] http::response<http::string_body> make_text_response(
    http::status status, unsigned version, bool keep_alive, std::string_view content_type,
    std::string_view cache_control, std::string body, bool head_only) {
  http::response<http::string_body> res{status, version};
  res.set(http::field::content_type, content_type);
  res.set(http::field::cache_control, cache_control);
  res.keep_alive(keep_alive);
  if (head_only) {
    res.content_length(body.size());
  } else {
    res.body() = std::move(body);
    res.prepare_payload();
  }
  return res;
}

// For a server fault the code and message go to stderr only: they may carry
// SQLite text, paths or bus endpoint names.
[[nodiscard]] http::response<http::string_body> make_error_response(
    http::status status, unsigned version, bool keep_alive, std::string_view code,
    std::string_view message, bool head_only, std::string_view request_id = {}) {
  if (http::to_status_class(status) == http::status_class::server_error) {
    std::cerr << "transport: request " + std::string(request_id) + " failed with " +
                     std::to_string(static_cast<unsigned>(status)) + ": " + std::string(code) +
                     ": " + std::string(message) + '\n';
    switch (status) {
      case http::status::service_unavailable:
        code = "ServiceUnavailable";
        message = "service temporarily unavailable";
        break;
      case http::status::gateway_timeout:
        code = "GatewayTimeout";
        message = "request timed out";
        break;
      default:
        code = "InternalError";
        message = "internal server error";
        break;
    }
  }
  nlohmann::json body{
      {"error",
       {
           {"code", code},
           {"message", message},
       }},
  };
  if (!request_id.empty()) {
    body["error"]["request_id"] = request_id;
  }
  return make_text_response(status, version, keep_alive, kJsonContentType, kCacheNoStore,
                            body.dump(-1, ' ', false, nlohmann::json::error_handler_t::replace),
                            head_only);
}

class SessionControl {
 public:
  virtual ~SessionControl() = default;
  virtual void force_close() = 0;
  // Closes unless a request is being handled or answered.
  virtual void close_if_idle() = 0;
};

class WsSender {
 public:
  virtual ~WsSender() = default;
  virtual void send_text(std::string payload) = 0;
};

struct ServerRuntime {
  std::shared_ptr<ws::Bus> bus;
  TransportConfig config;
  HealthProvider health_provider;
  std::atomic<std::uint64_t> max_payload_bytes{1048576};
  std::atomic<bool> stopping{false};
  std::atomic<std::uint64_t> next_session_id{0};
  std::atomic<std::uint64_t> next_ws_client_id{0};

  // Owned by TransportSystem, which destroys it after the I/O threads are joined.
  WorkerPool* workers = nullptr;
  std::vector<std::string> allowed_hosts;

  std::mutex in_flight_mutex;
  std::condition_variable in_flight_cv;
  std::size_t in_flight = 0;

  void begin_request() {
    std::scoped_lock lock(in_flight_mutex);
    ++in_flight;
  }

  void end_request() {
    std::scoped_lock lock(in_flight_mutex);
    if (--in_flight == 0) {
      in_flight_cv.notify_all();
    }
  }

  void wait_for_requests(std::chrono::milliseconds timeout) {
    std::unique_lock lock(in_flight_mutex);
    (void)in_flight_cv.wait_for(lock, timeout, [this]() { return in_flight == 0; });
  }

  std::mutex sessions_mutex;
  std::unordered_map<std::uint64_t, std::weak_ptr<SessionControl>> sessions;
  std::unordered_map<std::string, std::weak_ptr<WsSender>> ws_clients;

  std::uint64_t register_session(const std::shared_ptr<SessionControl>& session) {
    const std::uint64_t id = ++next_session_id;
    std::scoped_lock lock(sessions_mutex);
    sessions.emplace(id, session);
    return id;
  }

  void unregister_session(std::uint64_t id) {
    std::scoped_lock lock(sessions_mutex);
    sessions.erase(id);
  }

  void register_ws_client(const std::string& client_id, const std::shared_ptr<WsSender>& sender) {
    std::scoped_lock lock(sessions_mutex);
    ws_clients.emplace(client_id, sender);
  }

  void unregister_ws_client(const std::string& client_id) {
    std::scoped_lock lock(sessions_mutex);
    ws_clients.erase(client_id);
  }

  void push_ws_event(const PushWsEvent& event) {
    std::vector<std::shared_ptr<WsSender>> targets;
    {
      std::scoped_lock lock(sessions_mutex);
      if (event.target_client_id.has_value()) {
        if (const auto it = ws_clients.find(*event.target_client_id); it != ws_clients.end()) {
          if (auto sender = it->second.lock()) {
            targets.push_back(std::move(sender));
          }
        }
      } else {
        targets.reserve(ws_clients.size());
        for (const auto& [id, weak_sender] : ws_clients) {
          (void)id;
          if (auto sender = weak_sender.lock()) {
            targets.push_back(std::move(sender));
          }
        }
      }
    }
    for (const auto& target : targets) {
      target->send_text(event.payload_json);
    }
  }

  [[nodiscard]] std::vector<std::shared_ptr<SessionControl>> active_sessions() {
    std::vector<std::shared_ptr<SessionControl>> active;
    {
      std::scoped_lock lock(sessions_mutex);
      active.reserve(sessions.size());
      for (const auto& [id, weak_session] : sessions) {
        (void)id;
        if (auto session = weak_session.lock()) {
          active.push_back(std::move(session));
        }
      }
    }
    return active;
  }

  void close_all_sessions() {
    for (const auto& session : active_sessions()) {
      session->force_close();
    }
  }

  void close_idle_sessions() {
    for (const auto& session : active_sessions()) {
      session->close_if_idle();
    }
  }

  [[nodiscard]] http::response<http::string_body> handle_health(unsigned version, bool keep_alive,
                                                                bool head_only) const {
    HealthSummary summary{.healthy_systems = 1, .degraded_systems = 0};
    if (health_provider) {
      summary = health_provider();
    }
    const nlohmann::json body{
        {"status", summary.degraded_systems == 0 ? "ok" : "degraded"},
        {"service", config.service_name},
        {"version", config.service_version},
        {"auth_mode", config.auth_mode},
        {"healthy_systems", summary.healthy_systems},
        {"degraded_systems", summary.degraded_systems},
    };
    return make_text_response(http::status::ok, version, keep_alive, kJsonContentType,
                              kCacheNoStore, body.dump(), head_only);
  }

  [[nodiscard]] http::response<http::string_body> handle_config_ui(
      unsigned version, bool keep_alive, bool head_only, const ResolvedCorrelation& corr) const {
    if (bus == nullptr) {
      return make_error_response(http::status::service_unavailable, version, keep_alive,
                                 "ServiceUnavailable", "config bus unavailable", head_only,
                                 corr.header_value);
    }
    auto reply = bus->send_request<config::UiRuntimeConfigReply>(
        config::GetUiRuntimeConfig{.check_disk_updates = true},
        ws::CommandOptions{.correlation_id = corr.bus_id, .source = "transport"},
        std::chrono::milliseconds(config.bus_request_timeout_ms));
    if (!reply.has_value()) {
      const http::status st = (reply.error().code == ws::BusErrorCode::Timeout)
                                  ? http::status::gateway_timeout
                                  : http::status::service_unavailable;
      const std::string_view code = (reply.error().code == ws::BusErrorCode::Timeout)
                                        ? "GatewayTimeout"
                                        : "ServiceUnavailable";
      return make_error_response(st, version, keep_alive, code, ws::format_bus_error(reply.error()),
                                 head_only, corr.header_value);
    }
    if (!reply->ok) {
      return make_error_response(
          http::status::internal_server_error, version, keep_alive,
          reply->error_code.empty() ? "ConfigError" : reply->error_code,
          reply->error_message.empty() ? "UI runtime config unavailable" : reply->error_message,
          head_only, corr.header_value);
    }
    return make_text_response(http::status::ok, version, keep_alive, kJsonContentType,
                              kCacheNoStore, reply->json_body, head_only);
  }

  [[nodiscard]] http::response<http::string_body> handle_static_or_spa(std::string_view path,
                                                                       unsigned version,
                                                                       bool keep_alive,
                                                                       bool head_only) const {
    const std::filesystem::path dist_root(config.static_dist_dir);
    const std::string_view effective_path = (path == "/") ? "/index.html" : path;
    const std::string rel = std::string(effective_path.substr(1));
    const std::filesystem::path target_file = dist_root / rel;

    // Source maps are build output for developers, not for the network.
    if (to_lower_ascii(path).ends_with(".map")) {
      return make_error_response(http::status::not_found, version, keep_alive, "NotFound",
                                 "resource not found", head_only);
    }

    if (!is_path_within_root(target_file, dist_root)) {
      return make_error_response(http::status::forbidden, version, keep_alive, "Forbidden",
                                 "access denied", head_only);
    }

    if (auto bytes = read_regular_file(target_file); bytes.has_value()) {
      return make_text_response(
          http::status::ok, version, keep_alive, mime_type_for_path(target_file),
          cache_control_for_static_path(effective_path), std::move(*bytes), head_only);
    }

    if (!has_file_extension(path)) {
      const std::filesystem::path index_file = dist_root / "index.html";
      if (is_path_within_root(index_file, dist_root)) {
        if (auto index_bytes = read_regular_file(index_file); index_bytes.has_value()) {
          return make_text_response(http::status::ok, version, keep_alive, kHtmlContentType,
                                    kCacheNoCache, std::move(*index_bytes), head_only);
        }
      }
    }

    return make_error_response(http::status::not_found, version, keep_alive, "NotFound",
                               "resource not found", head_only);
  }

  [[nodiscard]] AuthContext authenticate(const http::request<http::string_body>& req) const {
    std::optional<std::string_view> auth_header = std::nullopt;
    if (const auto it = req.find(http::field::authorization); it != req.end()) {
      auth_header = std::string_view(it->value().data(), it->value().size());
    }
    return TransportSystem::authenticate_request(config.auth_mode, auth_header);
  }

  // A rejection in the format of the route the request was aimed at.
  [[nodiscard]] static http::response<http::string_body> reject(
      const http::request<http::string_body>& req, const ResolvedCorrelation& corr,
      http::status status, std::string_view code, std::string_view message) {
    const std::string_view raw_target(req.target().data(), req.target().size());
    const auto segments = decode_path_segments(strip_query_and_fragment(raw_target));
    if (segments.has_value() && is_api_v1(*segments)) {
      return make_catalog_rejection(req, corr.header_value, status, message);
    }
    auto res = make_error_response(status, req.version(), req.keep_alive(), code, message,
                                   req.method() == http::verb::head, corr.header_value);
    ensure_correlation_header(res, corr.header_value);
    return res;
  }

  // Host, Origin and Content-Type rules. Returns the rejection, if any. No I/O, so
  // it runs on the I/O thread and a rejected request never takes a worker.
  [[nodiscard]] std::optional<http::response<http::string_body>> check_request_origin(
      const http::request<http::string_body>& req, const ResolvedCorrelation& corr,
      bool websocket_upgrade) const {
    const auto host = req.count(http::field::host) == 1 ? parse_authority(header_value(req, "Host"))
                                                        : std::nullopt;
    if (!host.has_value()) {
      return reject(req, corr, http::status::bad_request, "BadRequest",
                    "a single valid Host header is required");
    }
    if (!is_host_allowed(*host, allowed_hosts)) {
      return reject(req, corr, http::status::misdirected_request, "MisdirectedRequest",
                    "host '" + host->host +
                        "' is not allowed; add it to the LIFT_LAB_ALLOWED_HOSTS environment "
                        "variable (or allowed_hosts in app.json) and restart the server");
    }

    if (!websocket_upgrade && !is_mutating(req.method())) {
      return std::nullopt;
    }
    if (ascii_lower(header_value(req, "Sec-Fetch-Site")) == "cross-site") {
      return reject(req, corr, http::status::forbidden, "Forbidden",
                    "cross-site requests are not allowed");
    }
    if (req.count(http::field::origin) > 1 ||
        (req.count(http::field::origin) == 1 &&
         !origin_matches_host(header_value(req, "Origin"), *host))) {
      return reject(req, corr, http::status::forbidden, "Forbidden", "Origin does not match Host");
    }
    if (websocket_upgrade) {
      return std::nullopt;
    }

    // A page on another site can send text/plain, form data or no type at all
    // without a preflight, so an explicit API type is required even without a body.
    const std::string_view raw_target(req.target().data(), req.target().size());
    const auto segments = decode_path_segments(strip_query_and_fragment(raw_target));
    const std::string_view content_type = header_value(req, "Content-Type");
    if (segments.has_value() && is_api_v1(*segments) &&
        !is_supported_request_content_type(content_type)) {
      return reject(req, corr, http::status::unsupported_media_type, "UnsupportedMediaType",
                    "unsupported Content-Type '" + ascii_lower(content_type) +
                        "'; expected application/x-protobuf or application/json");
    }
    return std::nullopt;
  }

  [[nodiscard]] http::response<http::string_body> route_http_request(
      const http::request<http::string_body>& req, const ResolvedCorrelation& corr) const {
    const unsigned version = req.version();
    const bool keep_alive = req.keep_alive();
    const bool head_only = (req.method() == http::verb::head);

    const AuthContext auth = authenticate(req);
    if (!auth.authenticated) {
      return make_error_response(http::status::unauthorized, version, keep_alive, "Unauthorized",
                                 "authentication failed", head_only);
    }

    const std::string_view raw_target(req.target().data(), req.target().size());
    const std::string_view raw_path = strip_query_and_fragment(raw_target);
    const std::string_view raw_query = extract_query_string(raw_target);
    const auto bad_path = [&]() {
      return make_error_response(http::status::bad_request, version, keep_alive, "BadRequest",
                                 "invalid request path", head_only);
    };

    const auto segments = decode_path_segments(raw_path);
    if (!segments.has_value()) {
      return bad_path();
    }
    if (is_api_v1(*segments)) {
      const CatalogRouteContext ctx{
          .bus = bus,
          .auth = auth,
          .bus_request_timeout_ms = config.bus_request_timeout_ms,
          .correlation_id_header = corr.header_value,
          .bus_correlation_id = corr.bus_id,
      };
      if (is_sync_v1(*segments)) {
        return handle_sync_v1_request(req, *segments, ctx);
      }
      return handle_catalog_v1_request(req, *segments, raw_query, ctx);
    }

    // Everything else may name a file, so the whole decoded path is checked.
    const auto sanitized = decode_and_sanitize_path(raw_path);
    if (!sanitized.has_value()) {
      return bad_path();
    }

    if (req.method() != http::verb::get && req.method() != http::verb::head) {
      return make_error_response(http::status::method_not_allowed, version, keep_alive,
                                 "MethodNotAllowed", "only GET and HEAD are supported", head_only);
    }

    if (*sanitized == "/health") {
      return handle_health(version, keep_alive, head_only);
    }
    if (*sanitized == "/config/ui") {
      return handle_config_ui(version, keep_alive, head_only, corr);
    }
    if (*sanitized == "/api" || sanitized->starts_with("/api/")) {
      return make_error_response(http::status::not_found, version, keep_alive, "NotFound",
                                 "API route not found", head_only);
    }

    return handle_static_or_spa(*sanitized, version, keep_alive, head_only);
  }

  // route_http_request with every handler exception turned into a 500.
  [[nodiscard]] http::response<http::string_body> handle_request(
      const http::request<http::string_body>& req, const ResolvedCorrelation& corr) const {
    std::string failure;
    try {
      auto res = route_http_request(req, corr);
      ensure_correlation_header(res, corr.header_value);
      return res;
    } catch (const std::exception& ex) {
      failure = ex.what();
    } catch (...) {
      failure = "unknown exception";
    }
    return reject(req, corr, http::status::internal_server_error, "InternalError", failure);
  }
};

class WsSession final : public SessionControl,
                        public WsSender,
                        public std::enable_shared_from_this<WsSession> {
 public:
  WsSession(tcp::socket socket, std::shared_ptr<ServerRuntime> runtime, AuthContext auth)
      : ws_(std::move(socket)), runtime_(std::move(runtime)), auth_(std::move(auth)) {}

  ~WsSession() override {
    if (session_id_ != 0) {
      runtime_->unregister_session(session_id_);
    }
    if (!client_id_.empty()) {
      runtime_->unregister_ws_client(client_id_);
      if (connected_published_ && runtime_->bus != nullptr && !runtime_->bus->is_stopped()) {
        [[maybe_unused]] const auto published = runtime_->bus->publish(
            ClientDisconnected{.client_id = client_id_, .user_id = auth_.user_id},
            ws::MessageContext{.source = "transport"});
      }
    }
  }

  void run(const http::request<http::string_body>& upgrade_req) {
    session_id_ = runtime_->register_session(shared_from_this());
    // A stop that already collected the sessions must not be left waiting on us.
    if (runtime_->stopping.load(std::memory_order_acquire)) {
      return;
    }
    client_id_ = "ws-" + std::to_string(++runtime_->next_ws_client_id);
    ws_.set_option(websocket::stream_base::timeout::suggested(beast::role_type::server));
    ws_.read_message_max(runtime_->max_payload_bytes.load(std::memory_order_acquire));
    ws_.async_accept(upgrade_req,
                     beast::bind_front_handler(&WsSession::on_accept, shared_from_this()));
  }

  void send_text(std::string payload) override {
    asio::post(ws_.get_executor(),
               [self = shared_from_this(), text = std::move(payload)]() mutable {
                 self->enqueue(std::move(text));
               });
  }

  void force_close() override {
    asio::post(ws_.get_executor(), [self = shared_from_this()]() { self->close_now(); });
  }

  void close_if_idle() override { force_close(); }

 private:
  void close_now() {
    if (closed_) {
      return;
    }
    closed_ = true;
    beast::error_code ec;
    auto& tcp_layer = beast::get_lowest_layer(ws_);
    tcp_layer.cancel();
    [[maybe_unused]] const auto shutdown_ec =
        tcp_layer.socket().shutdown(tcp::socket::shutdown_both, ec);
    tcp_layer.close();
  }

  // The queue is bounded; a client that does not keep up is disconnected. The
  // socket is closed without a close frame, as a write may still be pending.
  void enqueue(std::string text) {
    if (closed_) {
      return;
    }
    if (!write_queue_.empty() &&
        (write_queue_.size() >= runtime_->config.max_ws_queued_messages ||
         queued_bytes_ + text.size() > runtime_->config.max_ws_queued_bytes)) {
      close_now();
      return;
    }
    queued_bytes_ += text.size();
    write_queue_.push_back(std::move(text));
    if (!writing_) {
      do_write();
    }
  }

  void on_accept(beast::error_code ec) {
    if (ec || runtime_->stopping.load(std::memory_order_acquire)) {
      closed_ = true;
      return;
    }

    runtime_->register_ws_client(client_id_, shared_from_this());
    connected_published_ = true;
    if (runtime_->bus != nullptr && !runtime_->bus->is_stopped()) {
      [[maybe_unused]] const auto published =
          runtime_->bus->publish(ClientConnected{.client_id = client_id_, .user_id = auth_.user_id},
                                 ws::MessageContext{.source = "transport"});
    }
    do_read();
  }

  void do_read() {
    if (closed_) {
      return;
    }
    ws_.read_message_max(runtime_->max_payload_bytes.load(std::memory_order_acquire));
    ws_.async_read(buffer_, beast::bind_front_handler(&WsSession::on_read, shared_from_this()));
  }

  void on_read(beast::error_code ec, std::size_t bytes_transferred) {
    (void)bytes_transferred;
    if (ec) {
      closed_ = true;
      return;
    }

    const std::string message = beast::buffers_to_string(buffer_.data());
    buffer_.consume(buffer_.size());

    if (message == "ping") {
      enqueue("pong");
    }

    do_read();
  }

  void do_write() {
    if (closed_ || write_queue_.empty()) {
      writing_ = false;
      return;
    }
    writing_ = true;
    ws_.text(true);
    ws_.async_write(asio::buffer(write_queue_.front()),
                    beast::bind_front_handler(&WsSession::on_write, shared_from_this()));
  }

  void on_write(beast::error_code ec, std::size_t bytes_transferred) {
    (void)bytes_transferred;
    if (ec) {
      closed_ = true;
      writing_ = false;
      write_queue_.clear();
      queued_bytes_ = 0;
      return;
    }
    if (!write_queue_.empty()) {
      queued_bytes_ -= write_queue_.front().size();
      write_queue_.pop_front();
    }
    do_write();
  }

  websocket::stream<beast::tcp_stream> ws_;
  beast::flat_buffer buffer_;
  std::shared_ptr<ServerRuntime> runtime_;
  AuthContext auth_;
  std::uint64_t session_id_ = 0;
  std::string client_id_;
  bool connected_published_ = false;
  bool closed_ = false;
  bool writing_ = false;
  std::deque<std::string> write_queue_;
  std::size_t queued_bytes_ = 0;
};

class HttpSession final : public SessionControl, public std::enable_shared_from_this<HttpSession> {
 public:
  HttpSession(tcp::socket socket, std::shared_ptr<ServerRuntime> runtime)
      : stream_(std::move(socket)), runtime_(std::move(runtime)) {}

  ~HttpSession() override {
    finish_request();
    if (session_id_ != 0) {
      runtime_->unregister_session(session_id_);
    }
  }

  void run() {
    session_id_ = runtime_->register_session(shared_from_this());
    asio::dispatch(stream_.get_executor(),
                   beast::bind_front_handler(&HttpSession::do_read, shared_from_this()));
  }

  void force_close() override {
    asio::post(stream_.get_executor(), [self = shared_from_this()]() { self->close_now(); });
  }

  void close_if_idle() override {
    // Counted as in flight so that stop() also waits for this check to run.
    runtime_->begin_request();
    asio::post(stream_.get_executor(), [self = shared_from_this()]() {
      if (!self->busy_) {
        self->close_now();
      }
      self->runtime_->end_request();
    });
  }

 private:
  void close_now() {
    if (closed_) {
      return;
    }
    closed_ = true;
    beast::error_code ec;
    stream_.cancel();
    [[maybe_unused]] const auto shutdown_ec =
        stream_.socket().shutdown(tcp::socket::shutdown_both, ec);
    stream_.close();
  }

  void finish_request() {
    if (busy_) {
      busy_ = false;
      runtime_->end_request();
    }
  }

  void do_read() {
    if (closed_ || runtime_->stopping.load(std::memory_order_acquire)) {
      return;
    }
    parser_.emplace();
    parser_->body_limit(runtime_->max_payload_bytes.load(std::memory_order_acquire));
    stream_.expires_after(std::chrono::milliseconds(runtime_->config.read_timeout_ms));
    http::async_read(stream_, buffer_, *parser_,
                     beast::bind_front_handler(&HttpSession::on_read, shared_from_this()));
  }

  void on_read(beast::error_code ec, std::size_t bytes_transferred) {
    (void)bytes_transferred;
    if (closed_) {
      return;
    }
    if (ec == http::error::end_of_stream) {
      do_close();
      return;
    }
    if (ec == http::error::body_limit) {
      auto res = make_error_response(http::status::payload_too_large, 11, false, "PayloadTooLarge",
                                     "request payload exceeds limit", false);
      if (parser_.has_value() && parser_->is_header_done()) {
        const auto corr = resolve_correlation(parser_->get());
        ensure_correlation_header(res, corr.header_value);
      } else {
        ensure_correlation_header(res, std::to_string(ws::next_correlation_id()));
      }
      send_response(std::move(res));
      return;
    }
    if (ec || !parser_.has_value()) {
      closed_ = true;
      return;
    }

    auto req = std::make_shared<const http::request<http::string_body>>(parser_->release());
    const std::string_view raw_target(req->target().data(), req->target().size());
    const std::string_view raw_path = strip_query_and_fragment(raw_target);
    const ResolvedCorrelation corr = resolve_correlation(*req);
    const bool upgrade = websocket::is_upgrade(*req) && raw_path == "/ws";

    busy_ = true;
    runtime_->begin_request();

    if (auto rejected = runtime_->check_request_origin(*req, corr, upgrade); rejected.has_value()) {
      send_response(std::move(*rejected));
      return;
    }
    if (upgrade) {
      upgrade_to_websocket(*req, corr);
      return;
    }
    // Answered here so that it stays reachable while every worker is busy.
    if (raw_path == "/health") {
      send_response(runtime_->handle_request(*req, corr));
      return;
    }

    // The job owns the session and posts the response back to its strand, so a
    // client that leaves meanwhile cannot invalidate anything.
    const bool queued = runtime_->workers->submit(
        [self = shared_from_this(), req, corr, executor = stream_.get_executor()]() {
          auto res = std::make_shared<http::response<http::string_body>>(
              self->runtime_->handle_request(*req, corr));
          asio::post(executor, [self, res]() { self->send_response(std::move(*res)); });
        });
    if (!queued) {
      send_response(ServerRuntime::reject(*req, corr, http::status::service_unavailable,
                                          "ServiceUnavailable", "request queue is full"));
    }
  }

  void upgrade_to_websocket(const http::request<http::string_body>& req,
                            const ResolvedCorrelation& corr) {
    const AuthContext auth = runtime_->authenticate(req);
    if (!auth.authenticated) {
      auto res = make_error_response(http::status::unauthorized, req.version(), false,
                                     "Unauthorized", "websocket authentication failed", false);
      ensure_correlation_header(res, corr.header_value);
      send_response(std::move(res));
      return;
    }

    finish_request();
    runtime_->unregister_session(session_id_);
    session_id_ = 0;
    closed_ = true;
    stream_.expires_never();
    auto ws_session = std::make_shared<WsSession>(stream_.release_socket(), runtime_, auth);
    ws_session->run(req);
  }

  void send_response(http::response<http::string_body> response) {
    if (closed_) {
      finish_request();
      return;
    }
    if (runtime_->stopping.load(std::memory_order_acquire)) {
      response.keep_alive(false);
    }
    response_ = std::make_shared<http::response<http::string_body>>(std::move(response));
    // The read deadline may be all but used up, and the request may already have
    // changed data: the response gets its own.
    stream_.expires_after(std::chrono::milliseconds(runtime_->config.write_timeout_ms));
    http::async_write(stream_, *response_,
                      beast::bind_front_handler(&HttpSession::on_write, shared_from_this(),
                                                response_->need_eof()));
  }

  void on_write(bool close_connection, beast::error_code ec, std::size_t bytes_transferred) {
    (void)bytes_transferred;
    response_.reset();
    finish_request();
    if (ec) {
      closed_ = true;
      return;
    }
    if (close_connection || runtime_->stopping.load(std::memory_order_acquire)) {
      do_close();
      return;
    }
    do_read();
  }

  void do_close() {
    if (closed_) {
      return;
    }
    closed_ = true;
    beast::error_code ec;
    [[maybe_unused]] const auto shutdown_ec =
        stream_.socket().shutdown(tcp::socket::shutdown_send, ec);
  }

  beast::tcp_stream stream_;
  beast::flat_buffer buffer_;
  std::optional<http::request_parser<http::string_body>> parser_;
  std::shared_ptr<http::response<http::string_body>> response_;
  std::shared_ptr<ServerRuntime> runtime_;
  std::uint64_t session_id_ = 0;
  bool closed_ = false;
  bool busy_ = false;
};

class Listener final : public std::enable_shared_from_this<Listener> {
 public:
  Listener(asio::io_context& ioc, std::shared_ptr<ServerRuntime> runtime)
      : ioc_(ioc), acceptor_(asio::make_strand(ioc)), runtime_(std::move(runtime)) {}

  [[nodiscard]] SystemResult<std::uint16_t> open_and_bind(const std::string& bind_address,
                                                          std::uint16_t port) {
    beast::error_code ec;
    const auto address = asio::ip::make_address(bind_address, ec);
    if (ec) {
      return ws::unexpected_error(SystemErrorCode::InvalidConfig,
                                  "invalid bind address '" + bind_address + "': " + ec.message(),
                                  "transport");
    }

    const tcp::endpoint endpoint(address, port);
    ec = acceptor_.open(endpoint.protocol(), ec);
    if (ec) {
      return ws::unexpected_error(SystemErrorCode::StartupFailed,
                                  "acceptor open failed: " + ec.message(), "transport");
    }

    ec = acceptor_.set_option(asio::socket_base::reuse_address(true), ec);
    if (ec) {
      return ws::unexpected_error(SystemErrorCode::StartupFailed,
                                  "acceptor reuse_address failed: " + ec.message(), "transport");
    }

    ec = acceptor_.bind(endpoint, ec);
    if (ec) {
      return ws::unexpected_error(SystemErrorCode::StartupFailed,
                                  "acceptor bind failed: " + ec.message(), "transport");
    }

    ec = acceptor_.listen(asio::socket_base::max_listen_connections, ec);
    if (ec) {
      return ws::unexpected_error(SystemErrorCode::StartupFailed,
                                  "acceptor listen failed: " + ec.message(), "transport");
    }

    const tcp::endpoint local_ep = acceptor_.local_endpoint(ec);
    if (ec) {
      return ws::unexpected_error(SystemErrorCode::StartupFailed,
                                  "acceptor local_endpoint failed: " + ec.message(), "transport");
    }
    return local_ep.port();
  }

  void run() { do_accept(); }

  void close() {
    asio::post(acceptor_.get_executor(), [self = shared_from_this()]() {
      beast::error_code ec;
      [[maybe_unused]] const auto cancel_ec = self->acceptor_.cancel(ec);
      [[maybe_unused]] const auto close_ec = self->acceptor_.close(ec);
    });
  }

 private:
  void do_accept() {
    if (runtime_->stopping.load(std::memory_order_acquire)) {
      return;
    }
    acceptor_.async_accept(asio::make_strand(ioc_),
                           beast::bind_front_handler(&Listener::on_accept, shared_from_this()));
  }

  void on_accept(beast::error_code ec, tcp::socket socket) {
    if (runtime_->stopping.load(std::memory_order_acquire)) {
      return;
    }
    if (!ec) {
      std::make_shared<HttpSession>(std::move(socket), runtime_)->run();
    } else if (ec == asio::error::operation_aborted) {
      return;
    }
    do_accept();
  }

  asio::io_context& ioc_;
  tcp::acceptor acceptor_;
  std::shared_ptr<ServerRuntime> runtime_;
};

}  // namespace

struct TransportSystem::Impl {
  std::shared_ptr<ws::Bus> bus;
  TransportConfig config;
  HealthProvider health_provider;

  std::shared_ptr<ws::Endpoint> endpoint;
  ws::RegistrationHandle start_reg;
  ws::RegistrationHandle stop_reg;
  ws::RegistrationHandle push_ws_reg;
  ws::SubscriptionHandle config_update_sub;

  std::unique_ptr<asio::io_context> ioc;
  // Keeps run() alive while a worker still has a response to post back.
  std::optional<asio::executor_work_guard<asio::io_context::executor_type>> work_guard;
  std::unique_ptr<WorkerPool> workers;
  std::shared_ptr<ServerRuntime> runtime;
  std::shared_ptr<Listener> listener;
  std::vector<std::thread> io_threads;

  mutable std::mutex mutex;
  bool running = false;
  Health health{.status = HealthStatus::Stopped, .detail = "not started"};
  std::atomic<std::uint16_t> bound_port{0};
  std::atomic<std::uint64_t> max_payload_bytes{1048576};

  Impl(std::shared_ptr<ws::Bus> bus_in, TransportConfig config_in, HealthProvider provider_in)
      : bus(std::move(bus_in)),
        config(std::move(config_in)),
        health_provider(std::move(provider_in)),
        max_payload_bytes(config.max_payload_bytes) {}

  void handle_config_field_updated(const config::ConfigFieldUpdated& event) {
    if (event.key != "max_payload_bytes") {
      return;
    }
    const auto parsed = nlohmann::json::parse(event.new_value_json, nullptr, false);
    if (parsed.is_discarded() || !parsed.is_number_integer()) {
      return;
    }
    const auto value = parsed.get<std::int64_t>();
    if (value <= 0) {
      return;
    }
    const auto updated = static_cast<std::uint64_t>(value);
    max_payload_bytes.store(updated, std::memory_order_release);
    std::scoped_lock lock(mutex);
    if (runtime != nullptr) {
      runtime->max_payload_bytes.store(updated, std::memory_order_release);
    }
  }

  [[nodiscard]] SystemResult<void> start_server_impl(const TransportConfig& active_config) {
    const std::uint32_t thread_count = std::max<std::uint32_t>(1, active_config.io_threads);
    auto next_ioc = std::make_unique<asio::io_context>(static_cast<int>(thread_count));

    auto next_runtime = std::make_shared<ServerRuntime>();
    next_runtime->bus = bus;
    next_runtime->config = active_config;
    next_runtime->health_provider = health_provider;
    next_runtime->max_payload_bytes.store(max_payload_bytes.load(std::memory_order_acquire),
                                          std::memory_order_release);
    for (const auto& entry : active_config.allowed_hosts) {
      if (std::string host = normalize_allowed_host(entry); !host.empty()) {
        next_runtime->allowed_hosts.push_back(std::move(host));
      }
    }

    auto next_listener = std::make_shared<Listener>(*next_ioc, next_runtime);
    auto bind_res = next_listener->open_and_bind(active_config.bind_address, active_config.port);
    if (!bind_res.has_value()) {
      return ws::unexpected_error(std::move(bind_res.error()));
    }

    const std::uint16_t actual_port = *bind_res;
    auto next_workers =
        std::make_unique<WorkerPool>(std::max<std::uint32_t>(1, active_config.worker_threads),
                                     active_config.max_queued_requests);
    next_runtime->workers = next_workers.get();
    auto next_guard = asio::make_work_guard(*next_ioc);
    next_listener->run();

    std::vector<std::thread> threads;
    threads.reserve(thread_count);
    for (std::uint32_t idx = 0; idx < thread_count; ++idx) {
      threads.emplace_back([ioc_ptr = next_ioc.get(), bus_ref = bus]() {
        while (true) {
          try {
            ioc_ptr->run();
            return;
          } catch (const std::exception& ex) {
            if (bus_ref != nullptr && !bus_ref->is_stopped()) {
              [[maybe_unused]] const auto published = bus_ref->publish(
                  TransportErrorOccurred{.code = "IoThreadException", .message = ex.what()},
                  ws::MessageContext{.source = "transport"});
            }
          }
        }
      });
    }

    {
      std::scoped_lock lock(mutex);
      ioc = std::move(next_ioc);
      runtime = std::move(next_runtime);
      listener = std::move(next_listener);
      io_threads = std::move(threads);
      work_guard.emplace(std::move(next_guard));
      workers = std::move(next_workers);
      bound_port.store(actual_port, std::memory_order_release);
      running = true;
      health = Health{.status = HealthStatus::Healthy, .detail = "listening"};
    }

    if (bus != nullptr && !bus->is_stopped()) {
      [[maybe_unused]] const auto published = bus->publish(
          TransportStarted{.bind_address = active_config.bind_address, .bound_port = actual_port},
          ws::MessageContext{.source = "transport"});
    }
    return {};
  }

  void stop_server_impl(const std::string& reason) {
    std::shared_ptr<ServerRuntime> active_runtime;
    std::shared_ptr<Listener> active_listener;
    std::vector<std::thread> threads_to_join;
    std::unique_ptr<asio::io_context> ioc_to_destroy;
    std::optional<asio::executor_work_guard<asio::io_context::executor_type>> guard_to_release;
    std::unique_ptr<WorkerPool> workers_to_stop;
    bool was_running = false;

    {
      std::scoped_lock lock(mutex);
      was_running = running;
      running = false;
      active_runtime = runtime;
      active_listener = listener;
      threads_to_join = std::move(io_threads);
      ioc_to_destroy = std::move(ioc);
      if (work_guard.has_value()) {
        guard_to_release.emplace(std::move(*work_guard));
        work_guard.reset();
      }
      workers_to_stop = std::move(workers);
      runtime.reset();
      listener.reset();
      bound_port.store(0, std::memory_order_release);
    }

    if (active_runtime != nullptr) {
      active_runtime->stopping.store(true, std::memory_order_release);
    }
    if (active_listener != nullptr) {
      active_listener->close();
    }
    if (active_runtime != nullptr) {
      // Requests in flight get a bounded time to finish; idle connections and
      // WebSockets are closed at once.
      active_runtime->close_idle_sessions();
      active_runtime->wait_for_requests(
          std::chrono::milliseconds(active_runtime->config.shutdown_drain_timeout_ms));
      active_runtime->close_all_sessions();
    }
    // Queued requests are dropped; running ones end with their bus timeouts.
    if (workers_to_stop != nullptr) {
      workers_to_stop->shutdown();
    }
    guard_to_release.reset();

    for (auto& worker : threads_to_join) {
      if (worker.joinable()) {
        worker.join();
      }
    }

    active_listener.reset();
    active_runtime.reset();
    ioc_to_destroy.reset();
    workers_to_stop.reset();

    if (was_running) {
      {
        std::scoped_lock lock(mutex);
        health = Health{.status = HealthStatus::Stopped, .detail = "stopped"};
      }
      if (bus != nullptr && !bus->is_stopped()) {
        [[maybe_unused]] const auto published = bus->publish(
            TransportStopped{.reason = reason}, ws::MessageContext{.source = "transport"});
      }
    }
  }
};

AuthContext TransportSystem::authenticate_request(
    std::string_view auth_mode, std::optional<std::string_view> authorization_header) {
  (void)authorization_header;
  if (auth_mode == "local_single_user") {
    return AuthContext{
        .user_id = "local_primary",
        .auth_mode = "local_single_user",
        .authenticated = true,
    };
  }
  return AuthContext{
      .user_id = {},
      .auth_mode = std::string(auth_mode),
      .authenticated = false,
  };
}

TransportSystem::TransportSystem(std::shared_ptr<ws::Bus> bus, TransportConfig config,
                                 HealthProvider health_provider)
    : impl_(std::make_unique<Impl>(std::move(bus), std::move(config), std::move(health_provider))) {
}

TransportSystem::~TransportSystem() { [[maybe_unused]] const auto stopped = stop(); }

SystemResult<void> TransportSystem::start() {
  if (impl_->bus == nullptr) {
    return ws::unexpected_error(SystemErrorCode::InvalidConfig, "bus must not be null",
                                "transport");
  }

  {
    std::scoped_lock lock(impl_->mutex);
    if (impl_->running) {
      return ws::unexpected_error(SystemErrorCode::InvalidState, "transport system already running",
                                  "transport");
    }
    impl_->health = Health{.status = HealthStatus::Starting, .detail = "starting"};
  }

  auto endpoint_res =
      impl_->bus->create_endpoint(ws::EndpointConfig{.name = "transport", .queue_capacity = 64});
  if (!endpoint_res.has_value()) {
    std::scoped_lock lock(impl_->mutex);
    impl_->health = Health{.status = HealthStatus::Failed, .detail = "endpoint creation failed"};
    return ws::unexpected_error(SystemErrorCode::BusError,
                                ws::format_bus_error(endpoint_res.error()), "transport");
  }
  impl_->endpoint = std::move(*endpoint_res);

  auto push_reg = impl_->bus->register_command_handler<PushWsEvent>(
      impl_->endpoint, [this](const PushWsEvent& event) {
        std::shared_ptr<ServerRuntime> active_runtime;
        {
          std::scoped_lock lock(impl_->mutex);
          active_runtime = impl_->runtime;
        }
        if (active_runtime != nullptr) {
          active_runtime->push_ws_event(event);
        }
      });
  if (!push_reg.has_value()) {
    [[maybe_unused]] const auto drained = impl_->endpoint->stop_and_drain();
    impl_->endpoint.reset();
    return ws::unexpected_error(SystemErrorCode::BusError, ws::format_bus_error(push_reg.error()),
                                "transport");
  }
  impl_->push_ws_reg = std::move(*push_reg);

  auto stop_reg = impl_->bus->register_command_handler<StopServer>(
      impl_->endpoint, [this](const StopServer& cmd) { impl_->stop_server_impl(cmd.reason); });
  if (!stop_reg.has_value()) {
    impl_->push_ws_reg.unsubscribe();
    [[maybe_unused]] const auto drained = impl_->endpoint->stop_and_drain();
    impl_->endpoint.reset();
    return ws::unexpected_error(SystemErrorCode::BusError, ws::format_bus_error(stop_reg.error()),
                                "transport");
  }
  impl_->stop_reg = std::move(*stop_reg);

  auto start_reg = impl_->bus->register_command_handler<StartServer>(
      impl_->endpoint, [this](const StartServer& cmd) {
        bool already_running = false;
        {
          std::scoped_lock lock(impl_->mutex);
          already_running = impl_->running;
        }
        if (!already_running) {
          auto res = impl_->start_server_impl(cmd.config);
          if (!res.has_value() && impl_->bus != nullptr && !impl_->bus->is_stopped()) {
            [[maybe_unused]] const auto published = impl_->bus->publish(
                TransportErrorOccurred{
                    .code = std::string(to_string(res.error().code)),
                    .message = format_system_error(res.error()),
                },
                ws::MessageContext{.source = "transport"});
          }
        }
      });
  if (!start_reg.has_value()) {
    impl_->stop_reg.unsubscribe();
    impl_->push_ws_reg.unsubscribe();
    [[maybe_unused]] const auto drained = impl_->endpoint->stop_and_drain();
    impl_->endpoint.reset();
    return ws::unexpected_error(SystemErrorCode::BusError, ws::format_bus_error(start_reg.error()),
                                "transport");
  }
  impl_->start_reg = std::move(*start_reg);

  auto cfg_sub = impl_->bus->subscribe<config::ConfigFieldUpdated>(
      impl_->endpoint, [this](const config::ConfigFieldUpdated& event) {
        impl_->handle_config_field_updated(event);
      });
  if (!cfg_sub.has_value()) {
    impl_->start_reg.unsubscribe();
    impl_->stop_reg.unsubscribe();
    impl_->push_ws_reg.unsubscribe();
    [[maybe_unused]] const auto drained = impl_->endpoint->stop_and_drain();
    impl_->endpoint.reset();
    return ws::unexpected_error(SystemErrorCode::BusError, ws::format_bus_error(cfg_sub.error()),
                                "transport");
  }
  impl_->config_update_sub = std::move(*cfg_sub);

  auto worker_res = impl_->endpoint->start_worker();
  if (!worker_res.has_value()) {
    impl_->config_update_sub.unsubscribe();
    impl_->start_reg.unsubscribe();
    impl_->stop_reg.unsubscribe();
    impl_->push_ws_reg.unsubscribe();
    [[maybe_unused]] const auto drained = impl_->endpoint->stop_and_drain();
    impl_->endpoint.reset();
    return ws::unexpected_error(SystemErrorCode::BusError, ws::format_bus_error(worker_res.error()),
                                "transport");
  }

  auto server_res = impl_->start_server_impl(impl_->config);
  if (!server_res.has_value()) {
    impl_->config_update_sub.unsubscribe();
    impl_->start_reg.unsubscribe();
    impl_->stop_reg.unsubscribe();
    impl_->push_ws_reg.unsubscribe();
    [[maybe_unused]] const auto drained = impl_->endpoint->stop_and_drain();
    impl_->endpoint.reset();
    std::scoped_lock lock(impl_->mutex);
    impl_->health = Health{.status = HealthStatus::Failed, .detail = "server startup failed"};
    return ws::unexpected_error(std::move(server_res.error()));
  }

  return {};
}

SystemResult<void> TransportSystem::stop() {
  try {
    impl_->config_update_sub.unsubscribe();
    impl_->start_reg.unsubscribe();
    impl_->stop_reg.unsubscribe();
    impl_->push_ws_reg.unsubscribe();

    if (impl_->endpoint != nullptr) {
      if (!impl_->endpoint->stopped()) {
        [[maybe_unused]] const auto drained = impl_->endpoint->stop_and_drain();
      }
      impl_->endpoint.reset();
    }

    impl_->stop_server_impl("shutdown");
    return {};
  } catch (const std::exception& ex) {
    return ws::unexpected_error(SystemErrorCode::ShutdownFailed, ex.what(), "transport");
  }
}

Health TransportSystem::health() const {
  std::scoped_lock lock(impl_->mutex);
  return impl_->health;
}

std::uint16_t TransportSystem::bound_port() const noexcept {
  return impl_->bound_port.load(std::memory_order_acquire);
}

std::uint64_t TransportSystem::max_payload_bytes() const noexcept {
  return impl_->max_payload_bytes.load(std::memory_order_acquire);
}

}  // namespace lift_lab::transport
