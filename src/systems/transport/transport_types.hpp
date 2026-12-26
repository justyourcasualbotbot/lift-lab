#ifndef LIFT_LAB_SYSTEMS_TRANSPORT_TRANSPORT_TYPES_HPP_
#define LIFT_LAB_SYSTEMS_TRANSPORT_TRANSPORT_TYPES_HPP_

#include <cstdint>
#include <optional>
#include <string>
#include <vector>

namespace lift_lab::transport {

struct TransportConfig {
  std::string bind_address = "127.0.0.1";
  std::uint16_t port = 20600;
  std::string static_dist_dir = "ui/dist";
  std::string auth_mode = "local_single_user";
  std::uint64_t max_payload_bytes = 1048576;
  std::string service_name = "lift-lab";
  std::string service_version = "0.1.0";
  std::uint32_t bus_request_timeout_ms = 2000;
  std::uint32_t io_threads = 2;
  // Host names accepted besides IP literals, localhost and *.localhost.
  std::vector<std::string> allowed_hosts{};
  // Request handling (bus calls, file reads) runs on these, not on the I/O threads.
  std::uint32_t worker_threads = 8;
  std::uint32_t max_queued_requests = 64;
  std::uint32_t read_timeout_ms = 30000;
  std::uint32_t write_timeout_ms = 30000;
  // How long stop() lets requests in flight finish.
  std::uint32_t shutdown_drain_timeout_ms = 5000;
  // A WebSocket client that falls further behind than this is disconnected.
  std::uint32_t max_ws_queued_messages = 256;
  std::uint64_t max_ws_queued_bytes = 8388608;

  [[nodiscard]] bool operator==(const TransportConfig&) const = default;
};

struct AuthContext {
  std::string user_id{};
  std::string auth_mode{};
  bool authenticated = false;

  [[nodiscard]] bool operator==(const AuthContext&) const = default;
};

struct StartServer {
  TransportConfig config{};

  [[nodiscard]] bool operator==(const StartServer&) const = default;
};

struct StopServer {
  std::string reason = "requested";

  [[nodiscard]] bool operator==(const StopServer&) const = default;
};

struct PushWsEvent {
  std::string event_type{};
  std::string payload_json{};
  std::optional<std::string> target_client_id = std::nullopt;

  [[nodiscard]] bool operator==(const PushWsEvent&) const = default;
};

struct TransportStarted {
  std::string bind_address{};
  std::uint16_t bound_port = 0;

  [[nodiscard]] bool operator==(const TransportStarted&) const = default;
};

struct TransportStopped {
  std::string reason{};

  [[nodiscard]] bool operator==(const TransportStopped&) const = default;
};

struct ClientConnected {
  std::string client_id{};
  std::string user_id{};

  [[nodiscard]] bool operator==(const ClientConnected&) const = default;
};

struct ClientDisconnected {
  std::string client_id{};
  std::string user_id{};

  [[nodiscard]] bool operator==(const ClientDisconnected&) const = default;
};

struct TransportErrorOccurred {
  std::string code{};
  std::string message{};

  [[nodiscard]] bool operator==(const TransportErrorOccurred&) const = default;
};

}  // namespace lift_lab::transport

#endif  // LIFT_LAB_SYSTEMS_TRANSPORT_TRANSPORT_TYPES_HPP_
