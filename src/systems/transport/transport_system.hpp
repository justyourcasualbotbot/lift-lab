#ifndef LIFT_LAB_SYSTEMS_TRANSPORT_TRANSPORT_SYSTEM_HPP_
#define LIFT_LAB_SYSTEMS_TRANSPORT_TRANSPORT_SYSTEM_HPP_

#include <ws/bus/bus.h>

#include <cstdint>
#include <functional>
#include <memory>
#include <optional>
#include <string>
#include <string_view>

#include "system/isystem.hpp"
#include "systems/transport/transport_types.hpp"

namespace lift_lab::transport {

struct HealthSummary {
  std::uint32_t healthy_systems = 1;
  std::uint32_t degraded_systems = 0;

  [[nodiscard]] bool operator==(const HealthSummary&) const = default;
};

using HealthProvider = std::function<HealthSummary()>;

class TransportSystem final : public ISystem {
 public:
  TransportSystem(std::shared_ptr<ws::Bus> bus, TransportConfig config = {},
                  HealthProvider health_provider = {});
  ~TransportSystem() override;

  TransportSystem(const TransportSystem&) = delete;
  TransportSystem& operator=(const TransportSystem&) = delete;
  TransportSystem(TransportSystem&&) = delete;
  TransportSystem& operator=(TransportSystem&&) = delete;

  [[nodiscard]] std::string_view name() const noexcept override { return "transport"; }
  [[nodiscard]] SystemResult<void> start() override;
  [[nodiscard]] SystemResult<void> stop() override;
  [[nodiscard]] Health health() const override;

  [[nodiscard]] std::uint16_t bound_port() const noexcept;
  [[nodiscard]] std::uint64_t max_payload_bytes() const noexcept;

  [[nodiscard]] static AuthContext authenticate_request(
      std::string_view auth_mode,
      std::optional<std::string_view> authorization_header = std::nullopt);

 private:
  struct Impl;
  std::unique_ptr<Impl> impl_;
};

}  // namespace lift_lab::transport

#endif  // LIFT_LAB_SYSTEMS_TRANSPORT_TRANSPORT_SYSTEM_HPP_
