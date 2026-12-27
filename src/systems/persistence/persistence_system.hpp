#ifndef LIFT_LAB_SYSTEMS_PERSISTENCE_PERSISTENCE_SYSTEM_HPP_
#define LIFT_LAB_SYSTEMS_PERSISTENCE_PERSISTENCE_SYSTEM_HPP_

#include <ws/bus/bus.h>

#include <memory>
#include <mutex>
#include <string>
#include <string_view>
#include <vector>

#include "system/isystem.hpp"
#include "systems/persistence/persistence_types.hpp"
#include "systems/persistence/sqlite_store.hpp"

namespace lift_lab::persistence {

class PersistenceSystem final : public ISystem {
 public:
  PersistenceSystem(std::shared_ptr<ws::Bus> bus, PersistenceOptions options);
  ~PersistenceSystem() override;

  PersistenceSystem(const PersistenceSystem&) = delete;
  PersistenceSystem& operator=(const PersistenceSystem&) = delete;
  PersistenceSystem(PersistenceSystem&&) = delete;
  PersistenceSystem& operator=(PersistenceSystem&&) = delete;

  [[nodiscard]] std::string_view name() const noexcept override { return "persistence"; }
  [[nodiscard]] SystemResult<void> start() override;
  [[nodiscard]] SystemResult<void> stop() override;
  [[nodiscard]] Health health() const override;

  [[nodiscard]] const PersistenceOptions& options() const noexcept { return options_; }

 private:
  template <typename RequestT, typename HandlerT>
  [[nodiscard]] SystemResult<void> register_handler(std::string_view request_name,
                                                    HandlerT&& handler);

  [[nodiscard]] SystemResult<void> register_catalog_handlers();
  [[nodiscard]] SystemResult<void> register_program_handlers();
  [[nodiscard]] SystemResult<void> register_session_handlers();
  [[nodiscard]] SystemResult<void> register_hydration_handlers();
  [[nodiscard]] SystemResult<void> register_all_handlers();

  void teardown_bus_registrations();

  std::shared_ptr<ws::Bus> bus_;
  PersistenceOptions options_;
  SqliteStore store_;

  std::shared_ptr<ws::Endpoint> endpoint_;
  std::vector<ws::RegistrationHandle> registrations_;

  mutable std::mutex state_mutex_;
  bool running_ = false;
  Health health_{.status = HealthStatus::Stopped, .detail = "not started"};
};

}  // namespace lift_lab::persistence

#endif  // LIFT_LAB_SYSTEMS_PERSISTENCE_PERSISTENCE_SYSTEM_HPP_
