#ifndef LIFT_LAB_SYSTEMS_SESSION_SYNC_SESSION_SYNC_SYSTEM_HPP_
#define LIFT_LAB_SYSTEMS_SESSION_SYNC_SESSION_SYNC_SYSTEM_HPP_

#include <ws/bus/bus.h>

#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include "system/isystem.hpp"
#include "systems/session_sync/session_sync_types.hpp"

namespace lift_lab::session_sync {

// The training day after the newest record: the session or the skipped day,
// whichever is later (the session when both are equally late). A shifted skip
// repeats its day; anything else moves on by day_index. Without a record, or
// when that day left the program, it is the first day. Empty without days.
[[nodiscard]] std::optional<std::string> next_split_day_id(
    const std::vector<core::WorkoutSplitDay>& days,
    const std::optional<core::WorkoutSession>& session,
    const std::optional<core::ScheduleAdjustment>& skipped_day);

class SessionSyncSystem final : public ISystem {
 public:
  explicit SessionSyncSystem(std::shared_ptr<ws::Bus> bus, SessionSyncOptions options = {});
  ~SessionSyncSystem() override;

  SessionSyncSystem(const SessionSyncSystem&) = delete;
  SessionSyncSystem& operator=(const SessionSyncSystem&) = delete;
  SessionSyncSystem(SessionSyncSystem&&) = delete;
  SessionSyncSystem& operator=(SessionSyncSystem&&) = delete;

  [[nodiscard]] std::string_view name() const noexcept override { return "session_sync"; }
  [[nodiscard]] SystemResult<void> start() override;
  [[nodiscard]] SystemResult<void> stop() override;
  [[nodiscard]] Health health() const override;

 private:
  template <typename RequestT, typename HandlerT>
  [[nodiscard]] SystemResult<void> register_handler(std::string_view request_name,
                                                    HandlerT&& handler);

  [[nodiscard]] SystemResult<void> register_all_handlers();

  [[nodiscard]] HydrationBundleReply handle_build_hydration_bundle(
      const BuildHydrationBundleRequest& request);
  [[nodiscard]] IngestSessionBundleReply handle_ingest_session_bundle(
      const IngestSessionBundleRequest& request);
  [[nodiscard]] MergeMetadataDeltasReply handle_merge_metadata_deltas(
      const MergeMetadataDeltasRequest& request);

  [[nodiscard]] core::TimestampMs now_epoch_ms() const;

  template <typename EventT>
  void publish_event(EventT&& event) const noexcept;

  void teardown_bus_registrations() noexcept;

  std::shared_ptr<ws::Bus> bus_;
  SessionSyncOptions options_;

  std::shared_ptr<ws::Endpoint> endpoint_;
  std::vector<ws::RegistrationHandle> registrations_;

  mutable std::mutex state_mutex_;
  bool running_ = false;
  Health health_{.status = HealthStatus::Stopped, .detail = "not started"};
};

}  // namespace lift_lab::session_sync

#endif  // LIFT_LAB_SYSTEMS_SESSION_SYNC_SESSION_SYNC_SYSTEM_HPP_
