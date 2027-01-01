#ifndef LIFT_LAB_SYSTEMS_SESSION_SYNC_SESSION_SYNC_TYPES_HPP_
#define LIFT_LAB_SYSTEMS_SESSION_SYNC_SESSION_SYNC_TYPES_HPP_

#include <cstddef>
#include <cstdint>
#include <functional>
#include <lift_core/core_types.hpp>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

namespace lift_lab::session_sync {

// Limits of one upload. Notes and profiles count together as metadata.
inline constexpr std::size_t kMaxSessionsPerUpload = 20;
inline constexpr std::size_t kMaxAdjustmentsPerUpload = 100;
inline constexpr std::size_t kMaxMetadataDeltasPerUpload = 100;

// How far ahead of the server a phone clock may be and still count as now.
inline constexpr core::TimestampMs kClockToleranceMs = 24LL * 60 * 60 * 1000;

// The recent workouts of the bundle: how far back they reach and how many.
inline constexpr core::TimestampMs kRecentSessionsWindowMs = 8LL * 24 * 60 * 60 * 1000;
inline constexpr std::size_t kMaxRecentSessions = 50;

// Every error is a fault: the same request may be sent again. A refused upload
// item is not an error, it is an IngestItem with status kRejected.
enum class SessionSyncErrorCode : std::uint8_t {
  kNone = 0,
  kInvalidArgument = 1,
  kTimeout = 2,
  kUnavailable = 3,
  kDependencyFailed = 4,
  kNotRunning = 5,
};

[[nodiscard]] constexpr std::string_view to_string(SessionSyncErrorCode code) noexcept {
  switch (code) {
    case SessionSyncErrorCode::kNone:
      return "none";
    case SessionSyncErrorCode::kInvalidArgument:
      return "invalid_argument";
    case SessionSyncErrorCode::kTimeout:
      return "timeout";
    case SessionSyncErrorCode::kUnavailable:
      return "unavailable";
    case SessionSyncErrorCode::kDependencyFailed:
      return "dependency_failed";
    case SessionSyncErrorCode::kNotRunning:
      return "not_running";
  }
  return "unknown_session_sync_error";
}

struct SessionSyncOptions {
  std::uint32_t bus_request_timeout_ms = 2000;
  // History entries for an exercise that could replace one of the program.
  std::int32_t swap_history_limit = 2;
  // Server time in epoch ms; the system clock when empty.
  std::function<core::TimestampMs()> clock{};
};

// =============================================================================
// Hydration
// =============================================================================

struct BuildHydrationBundleRequest {
  std::string user_id{};
  std::optional<std::string> program_id = std::nullopt;

  [[nodiscard]] bool operator==(const BuildHydrationBundleRequest&) const = default;
};

struct ActiveProgramSummary {
  std::string program_id{};
  std::string name{};

  [[nodiscard]] bool operator==(const ActiveProgramSummary&) const = default;
};

struct HydrationHistoryEntry {
  std::string session_id{};
  std::string mesocycle_id{};
  std::string split_day_id{};
  core::MesocyclePhase phase_tag{core::MesocyclePhase::kUnspecified};
  core::TimestampMs started_at_epoch_ms = 0;
  core::PerformedExercise exercise{};
  std::vector<core::SessionLogNote> notes{};

  [[nodiscard]] bool operator==(const HydrationHistoryEntry&) const = default;
};

struct HydrationExerciseHistory {
  std::string exercise_ref_id{};
  // Newest first.
  std::vector<HydrationHistoryEntry> entries{};

  [[nodiscard]] bool operator==(const HydrationExerciseHistory&) const = default;
};

// Totals of one finished workout.
struct RecentSession {
  std::string session_id{};
  std::string mesocycle_id{};
  std::string split_day_id{};
  // Empty when the day is not in a program any more.
  std::string split_day_name{};
  // Also empty when the day was removed and the mesocycle has ended.
  std::string program_name{};
  core::TimestampMs started_at_epoch_ms = 0;
  std::optional<core::TimestampMs> completed_at_epoch_ms = std::nullopt;
  // Exercises with at least one set.
  std::int32_t exercise_count = 0;
  std::int32_t working_set_count = 0;

  [[nodiscard]] bool operator==(const RecentSession&) const = default;
};

struct HydrationBundleReply {
  bool ok = false;
  SessionSyncErrorCode error_code = SessionSyncErrorCode::kNone;
  std::string error_message{};
  core::TimestampMs hydration_epoch_ms = 0;
  std::vector<ActiveProgramSummary> active_programs{};
  std::optional<core::Program> program = std::nullopt;
  std::optional<std::string> next_split_day_id = std::nullopt;
  std::vector<core::MasterExercise> master_exercises{};
  std::vector<core::UserExerciseOverlay> overlays{};
  std::vector<core::EquipmentSetupProfile> equipment_profiles{};
  std::vector<core::PinnedNote> pinned_notes{};
  std::vector<core::MuscleGroup> muscle_groups{};
  std::vector<HydrationExerciseHistory> exercise_history{};
  std::vector<core::MuscleGroupBalanceState> muscle_group_balance{};
  // Newest first.
  std::vector<RecentSession> recent_sessions{};

  [[nodiscard]] bool operator==(const HydrationBundleReply&) const = default;
};

// =============================================================================
// Upload
// =============================================================================

enum class IngestStatus : std::uint8_t {
  kStored = 1,
  kAlreadyStored = 2,
  kKeptNewer = 3,
  kRejected = 4,
};

struct IngestItem {
  std::string id{};
  IngestStatus status{IngestStatus::kRejected};
  // Empty unless rejected.
  std::string code{};
  std::string message{};

  [[nodiscard]] bool operator==(const IngestItem&) const = default;
};

struct IngestSessionBundleRequest {
  std::string user_id{};
  std::string device_id{};
  std::vector<core::WorkoutSession> sessions{};
  std::vector<core::ScheduleAdjustment> schedule_adjustments{};

  [[nodiscard]] bool operator==(const IngestSessionBundleRequest&) const = default;
};

struct IngestSessionBundleReply {
  bool ok = false;
  SessionSyncErrorCode error_code = SessionSyncErrorCode::kNone;
  std::string error_message{};
  // One per item, in request order.
  std::vector<IngestItem> session_results{};
  std::vector<IngestItem> schedule_adjustment_results{};

  [[nodiscard]] bool operator==(const IngestSessionBundleReply&) const = default;
};

struct MergeMetadataDeltasRequest {
  std::string user_id{};
  std::vector<core::PinnedNote> pinned_notes{};
  std::vector<core::EquipmentSetupProfile> equipment_profiles{};

  [[nodiscard]] bool operator==(const MergeMetadataDeltasRequest&) const = default;
};

struct MergeMetadataDeltasReply {
  bool ok = false;
  SessionSyncErrorCode error_code = SessionSyncErrorCode::kNone;
  std::string error_message{};
  // One per item, in request order.
  std::vector<IngestItem> pinned_note_results{};
  std::vector<IngestItem> equipment_profile_results{};

  [[nodiscard]] bool operator==(const MergeMetadataDeltasReply&) const = default;
};

// =============================================================================
// Bus Events (source: "session_sync")
// =============================================================================

struct HydrationBundleBuilt {
  std::string user_id{};
  // Empty when the bundle has no program.
  std::string program_id{};

  [[nodiscard]] bool operator==(const HydrationBundleBuilt&) const = default;
};

struct SessionBundleIngested {
  std::string user_id{};
  std::string device_id{};
  std::size_t stored = 0;
  std::size_t already_stored = 0;
  std::size_t rejected = 0;

  [[nodiscard]] bool operator==(const SessionBundleIngested&) const = default;
};

struct MetadataDeltasMerged {
  std::string user_id{};
  std::size_t stored = 0;
  std::size_t kept_newer = 0;
  std::size_t rejected = 0;

  [[nodiscard]] bool operator==(const MetadataDeltasMerged&) const = default;
};

}  // namespace lift_lab::session_sync

#endif  // LIFT_LAB_SYSTEMS_SESSION_SYNC_SESSION_SYNC_TYPES_HPP_
