#include "systems/session_sync/session_sync_system.hpp"

#include <algorithm>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <exception>
#include <lift_core/balance.hpp>
#include <lift_core/metrics.hpp>
#include <map>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <tuple>
#include <utility>
#include <vector>

#include "systems/catalog_program/catalog_program_types.hpp"
#include "systems/persistence/persistence_types.hpp"

namespace lift_lab::session_sync {

namespace {

namespace cat = lift_lab::catalog_program;
namespace db = lift_lab::persistence;

constexpr std::size_t kEndpointQueueCapacity = 256;
constexpr std::string_view kSystemSource = "session_sync";
// A session is in the balance by its finish time but queried by its start time,
// so the window query reaches this much further back.
constexpr core::TimestampMs kLongestSessionMs = 30 * core::kMsPerDay;
constexpr std::string_view kWrongUserMessage = "user_id does not match the authenticated user";

// A failure that ends the whole request.
struct Fault {
  SessionSyncErrorCode code = SessionSyncErrorCode::kDependencyFailed;
  std::string message;
};

template <typename T>
struct Expected {
  std::optional<T> value;
  Fault fault{};
};

template <typename ReplyT>
[[nodiscard]] ReplyT make_fault_reply(const Fault& fault) {
  ReplyT reply{};
  reply.ok = false;
  reply.error_code = fault.code;
  reply.error_message = fault.message;
  return reply;
}

template <typename ReplyT, typename Fn>
[[nodiscard]] ReplyT invoke_noexcept_reply(Fn&& fn) noexcept {
  try {
    return std::forward<Fn>(fn)();
  } catch (const std::exception& ex) {
    return make_fault_reply<ReplyT>({.message = ex.what()});
  } catch (...) {
    return make_fault_reply<ReplyT>({.message = "unknown internal session_sync error"});
  }
}

[[nodiscard]] SessionSyncErrorCode map_bus_error(ws::BusErrorCode code) noexcept {
  switch (code) {
    case ws::BusErrorCode::Timeout:
      return SessionSyncErrorCode::kTimeout;
    case ws::BusErrorCode::NoCommandHandler:
    case ws::BusErrorCode::BusStopped:
    case ws::BusErrorCode::QueueFull:
      return SessionSyncErrorCode::kUnavailable;
    case ws::BusErrorCode::InvalidArgument:
    case ws::BusErrorCode::DuplicateCommandHandler:
    case ws::BusErrorCode::HandlerThrew:
      return SessionSyncErrorCode::kDependencyFailed;
  }
  return SessionSyncErrorCode::kDependencyFailed;
}

// Any reply, also one with ok == false. Only a bus failure is a fault here.
template <typename ReplyT, typename RequestT>
[[nodiscard]] Expected<ReplyT> send(ws::Bus& bus, std::uint32_t timeout_ms, RequestT request) {
  auto res = bus.send_request<ReplyT>(std::move(request),
                                      ws::CommandOptions{.source = std::string(kSystemSource)},
                                      std::chrono::milliseconds(timeout_ms));
  if (!res.has_value()) {
    return {.value = std::nullopt,
            .fault = {.code = map_bus_error(res.error().code),
                      .message = ws::format_bus_error(res.error())}};
  }
  return {.value = std::move(*res)};
}

// A query: a reply with ok == false is a fault too.
template <typename ReplyT, typename RequestT>
[[nodiscard]] Expected<ReplyT> query(ws::Bus& bus, std::uint32_t timeout_ms, RequestT request) {
  auto res = send<ReplyT>(bus, timeout_ms, std::move(request));
  if (res.value.has_value() && !res.value->ok) {
    return {.value = std::nullopt, .fault = {.message = res.value->error_message}};
  }
  return res;
}

[[nodiscard]] bool is_other_user(std::string_view supplied, std::string_view user_id) noexcept {
  return !supplied.empty() && supplied != user_id;
}

// Fills in the user IDs of a session and its children. False when one of them
// names somebody else.
[[nodiscard]] bool claim_session(core::WorkoutSession& session, const std::string& user_id) {
  if (is_other_user(session.user_id, user_id)) {
    return false;
  }
  session.user_id = user_id;
  for (auto& note : session.notes) {
    if (is_other_user(note.user_id, user_id)) {
      return false;
    }
    note.user_id = user_id;
  }
  for (auto& exercise : session.exercises) {
    if (!exercise.equipment_profile_snapshot.has_value()) {
      continue;
    }
    auto& snapshot = *exercise.equipment_profile_snapshot;
    if (is_other_user(snapshot.user_id, user_id)) {
      return false;
    }
    snapshot.user_id = user_id;
  }
  return true;
}

[[nodiscard]] IngestItem accepted(const std::string& id, IngestStatus status) {
  return IngestItem{.id = id, .status = status};
}

[[nodiscard]] IngestItem rejected(const std::string& id, std::string_view code,
                                  std::string message) {
  return IngestItem{.id = id,
                    .status = IngestStatus::kRejected,
                    .code = std::string(code),
                    .message = std::move(message)};
}

[[nodiscard]] IngestItem wrong_user(const std::string& id) {
  return rejected(id, db::to_string(db::PersistenceErrorCode::kValidationFailed),
                  std::string(kWrongUserMessage));
}

// The reason of a refusal, led by the field it is about unless it already names it.
[[nodiscard]] std::string refusal_message(const std::string& field_path,
                                          const std::string& message) {
  if (field_path.empty() || message.find(field_path) != std::string::npos) {
    return message;
  }
  return field_path + ": " + message;
}

// The result of one ledger append; empty on a fault.
template <typename ReplyT>
[[nodiscard]] std::optional<IngestItem> append_result(const std::string& id, const ReplyT& reply) {
  if (reply.ok) {
    return accepted(id, reply.inserted ? IngestStatus::kStored : IngestStatus::kAlreadyStored);
  }
  if (db::is_permanent_append_refusal(reply.error_code)) {
    return rejected(id, db::to_string(reply.error_code),
                    refusal_message(reply.error_field_path, reply.error_message));
  }
  return std::nullopt;
}

// Refusals of a metadata upsert that a retry cannot change.
[[nodiscard]] bool is_permanent_upsert_refusal(cat::CatalogErrorCode code) noexcept {
  return code == cat::CatalogErrorCode::kValidationFailed ||
         code == cat::CatalogErrorCode::kInvalidArgument ||
         code == cat::CatalogErrorCode::kImmutableViolation;
}

// The result of one metadata upsert; empty on a fault. An identical repeat is
// written again by the upsert, so it reports as stored.
template <typename ReplyT>
[[nodiscard]] std::optional<IngestItem> upsert_result(const std::string& id, const ReplyT& reply) {
  if (reply.ok) {
    return accepted(id, reply.kept_newer ? IngestStatus::kKeptNewer : IngestStatus::kStored);
  }
  if (is_permanent_upsert_refusal(reply.error_code)) {
    const std::string field_path =
        reply.field_errors.empty() ? std::string{} : reply.field_errors.front().field_path;
    return rejected(id, cat::to_string(cat::CatalogErrorCode::kValidationFailed),
                    refusal_message(field_path, reply.error_message));
  }
  return std::nullopt;
}

[[nodiscard]] std::size_t count_status(const std::vector<IngestItem>& items, IngestStatus status) {
  return static_cast<std::size_t>(std::ranges::count(items, status, &IngestItem::status));
}

// History limit per exercise: the program's own exercises, then the other
// non-archived ones that share a primary muscle with them.
[[nodiscard]] std::vector<db::ExerciseHistoryLimit> history_limits(
    const core::Program& program, const std::vector<core::UserExerciseOverlay>& overlays,
    const std::map<std::string, core::ExerciseMuscleAttribution>& attributions,
    std::int32_t swap_limit) {
  std::map<std::string, std::int32_t> limits;
  std::set<std::string> muscles;
  for (const auto& day : program.split_days) {
    for (const auto& slot : day.slots) {
      if (slot.exercise_ref_id.empty()) {
        continue;
      }
      limits[slot.exercise_ref_id] = std::max(0, program.history_window_x);
      if (const auto it = attributions.find(slot.exercise_ref_id);
          it != attributions.end() && !it->second.primary_muscle_group_id.empty()) {
        muscles.insert(it->second.primary_muscle_group_id);
      }
    }
  }
  std::set<std::string_view> archived;
  for (const auto& overlay : overlays) {
    if (overlay.is_archived) {
      archived.insert(overlay.exercise_ref_id);
    }
  }
  for (const auto& [exercise_ref_id, attribution] : attributions) {
    if (muscles.contains(attribution.primary_muscle_group_id) &&
        !archived.contains(exercise_ref_id)) {
      limits.try_emplace(exercise_ref_id, std::max(0, swap_limit));
    }
  }

  std::vector<db::ExerciseHistoryLimit> out;
  out.reserve(limits.size());
  for (const auto& [exercise_ref_id, limit] : limits) {
    out.push_back({.exercise_ref_id = exercise_ref_id, .limit = limit});
  }
  return out;
}

// Without the IDs a read-only view does not need.
[[nodiscard]] HydrationExerciseHistory to_history(db::ExerciseHistory history) {
  HydrationExerciseHistory out{.exercise_ref_id = std::move(history.exercise_ref_id)};
  out.entries.reserve(history.entries.size());
  for (auto& entry : history.entries) {
    entry.exercise.session_id.clear();
    for (auto& set : entry.exercise.sets) {
      set.id.clear();
      set.performed_exercise_id.clear();
    }
    out.entries.push_back({.session_id = std::move(entry.session_id),
                           .mesocycle_id = std::move(entry.mesocycle_id),
                           .split_day_id = std::move(entry.split_day_id),
                           .phase_tag = entry.phase_tag,
                           .started_at_epoch_ms = entry.started_at_epoch_ms,
                           .exercise = std::move(entry.exercise),
                           .notes = std::move(entry.notes)});
  }
  return out;
}

// Lists the active programs and puts the one the phone gets into the reply: the
// one asked for, else the only one.
void choose_program(std::vector<core::Program> programs,
                    const std::optional<std::string>& program_id, HydrationBundleReply& reply) {
  std::erase_if(programs, [](const core::Program& program) {
    return program.status != core::ProgramStatus::kActive;
  });
  for (const auto& program : programs) {
    reply.active_programs.push_back({.program_id = program.id, .name = program.name});
  }
  if (const auto chosen = std::ranges::find_if(
          programs, [&](const core::Program& program) { return program.id == program_id; });
      chosen != programs.end()) {
    reply.program = std::move(*chosen);
  } else if (programs.size() == 1) {
    reply.program = std::move(programs.front());
  }
}

// The names a recent workout is shown with, from programs of every status.
struct ProgramNames {
  struct Day {
    std::string day_name;
    std::string program_name;
  };
  std::map<std::string, Day> by_split_day;
  std::map<std::string, std::string> by_mesocycle;
};

[[nodiscard]] ProgramNames program_names(const std::vector<core::Program>& programs) {
  ProgramNames names;
  for (const auto& program : programs) {
    for (const auto& day : program.split_days) {
      names.by_split_day.try_emplace(day.id, day.name, program.name);
    }
    if (const auto& meso = program.active_mesocycle; meso.has_value()) {
      names.by_mesocycle.try_emplace(meso->id, program.name);
    }
  }
  return names;
}

[[nodiscard]] RecentSession to_recent(const core::WorkoutSession& session,
                                      const ProgramNames& names) {
  RecentSession out{.session_id = session.id,
                    .mesocycle_id = session.mesocycle_id,
                    .split_day_id = session.split_day_id,
                    .started_at_epoch_ms = session.started_at_epoch_ms,
                    .completed_at_epoch_ms = session.completed_at_epoch_ms};
  if (const auto day = names.by_split_day.find(session.split_day_id);
      day != names.by_split_day.end()) {
    out.split_day_name = day->second.day_name;
    out.program_name = day->second.program_name;
  } else if (const auto meso = names.by_mesocycle.find(session.mesocycle_id);
             meso != names.by_mesocycle.end()) {
    out.program_name = meso->second;
  }
  for (const auto& exercise : session.exercises) {
    out.exercise_count += exercise.sets.empty() ? 0 : 1;
    out.working_set_count += static_cast<std::int32_t>(
        std::ranges::count_if(exercise.sets, core::counts_as_working_set));
  }
  return out;
}

// The workouts started between the two times, newest first.
[[nodiscard]] std::vector<RecentSession> recent_sessions(
    const std::vector<core::WorkoutSession>& sessions, const ProgramNames& names,
    core::TimestampMs since, core::TimestampMs until) {
  std::vector<const core::WorkoutSession*> recent;
  for (const auto& session : sessions) {
    if (session.started_at_epoch_ms >= since && session.started_at_epoch_ms <= until) {
      recent.push_back(&session);
    }
  }
  std::ranges::sort(recent, [](const auto* lhs, const auto* rhs) {
    return std::tie(lhs->started_at_epoch_ms, lhs->id) >
           std::tie(rhs->started_at_epoch_ms, rhs->id);
  });
  recent.resize(std::min(recent.size(), kMaxRecentSessions));

  std::vector<RecentSession> out;
  out.reserve(recent.size());
  for (const auto* session : recent) {
    out.push_back(to_recent(*session, names));
  }
  return out;
}

struct BalanceSessions {
  std::vector<core::WorkoutSession> sessions;
  // The later of the server's time and the newest accepted finish time.
  core::TimestampMs as_of = 0;
};

// Merged by session id, so that no set counts twice.
[[nodiscard]] BalanceSessions merge_sessions(std::vector<core::WorkoutSession> first,
                                             std::vector<core::WorkoutSession> second,
                                             core::TimestampMs now) {
  std::map<std::string, core::WorkoutSession> by_id;
  for (auto* sessions : {&first, &second}) {
    for (auto& session : *sessions) {
      by_id.try_emplace(session.id, std::move(session));
    }
  }
  BalanceSessions out{.sessions = {}, .as_of = now};
  out.sessions.reserve(by_id.size());
  for (auto& [id, session] : by_id) {
    const core::TimestampMs finished =
        session.completed_at_epoch_ms.value_or(session.started_at_epoch_ms);
    if (finished <= now + kClockToleranceMs) {
      out.as_of = std::max(out.as_of, finished);
    }
    out.sessions.push_back(std::move(session));
  }
  return out;
}

}  // namespace

std::optional<std::string> next_split_day_id(
    const std::vector<core::WorkoutSplitDay>& days,
    const std::optional<core::WorkoutSession>& session,
    const std::optional<core::ScheduleAdjustment>& skipped_day) {
  if (days.empty()) {
    return std::nullopt;
  }
  std::vector<const core::WorkoutSplitDay*> ordered;
  ordered.reserve(days.size());
  for (const auto& day : days) {
    ordered.push_back(&day);
  }
  std::ranges::sort(ordered, [](const auto* lhs, const auto* rhs) {
    return std::tie(lhs->day_index, lhs->id) < std::tie(rhs->day_index, rhs->id);
  });

  const bool skip_is_newest =
      skipped_day.has_value() &&
      (!session.has_value() || skipped_day->created_at_epoch_ms > session->started_at_epoch_ms);
  if (!skip_is_newest && !session.has_value()) {
    return ordered.front()->id;
  }
  const std::string& last =
      skip_is_newest ? skipped_day->planned_split_day_id : session->split_day_id;
  const auto it =
      std::ranges::find_if(ordered, [&last](const auto* day) { return day->id == last; });
  if (it == ordered.end()) {
    return ordered.front()->id;
  }
  if (skip_is_newest &&
      skipped_day->resolution_mode == core::ScheduleResolutionMode::kShiftSchedule) {
    return (*it)->id;
  }
  const auto next = it + 1;
  return next == ordered.end() ? ordered.front()->id : (*next)->id;
}

SessionSyncSystem::SessionSyncSystem(std::shared_ptr<ws::Bus> bus, SessionSyncOptions options)
    : bus_(std::move(bus)), options_(std::move(options)) {}

SessionSyncSystem::~SessionSyncSystem() { [[maybe_unused]] const auto stopped = stop(); }

template <typename RequestT, typename HandlerT>
SystemResult<void> SessionSyncSystem::register_handler(std::string_view request_name,
                                                       HandlerT&& handler) {
  auto reg_res =
      bus_->register_request_handler<RequestT>(endpoint_, std::forward<HandlerT>(handler));
  if (!reg_res.has_value()) {
    return ws::unexpected_error(SystemErrorCode::BusError,
                                "failed to register " + std::string(request_name) + ": " +
                                    ws::format_bus_error(reg_res.error()),
                                std::string(kSystemSource));
  }
  registrations_.push_back(std::move(*reg_res));
  return {};
}

SystemResult<void> SessionSyncSystem::register_all_handlers() {
  if (auto r = register_handler<BuildHydrationBundleRequest>(
          "BuildHydrationBundleRequest",
          [this](const BuildHydrationBundleRequest& req) {
            return invoke_noexcept_reply<HydrationBundleReply>(
                [&] { return handle_build_hydration_bundle(req); });
          });
      !r.has_value()) {
    return r;
  }
  if (auto r = register_handler<IngestSessionBundleRequest>(
          "IngestSessionBundleRequest",
          [this](const IngestSessionBundleRequest& req) {
            return invoke_noexcept_reply<IngestSessionBundleReply>(
                [&] { return handle_ingest_session_bundle(req); });
          });
      !r.has_value()) {
    return r;
  }
  return register_handler<MergeMetadataDeltasRequest>(
      "MergeMetadataDeltasRequest", [this](const MergeMetadataDeltasRequest& req) {
        return invoke_noexcept_reply<MergeMetadataDeltasReply>(
            [&] { return handle_merge_metadata_deltas(req); });
      });
}

template <typename EventT>
void SessionSyncSystem::publish_event(EventT&& event) const noexcept {
  try {
    if (bus_ != nullptr && !bus_->is_stopped()) {
      [[maybe_unused]] const auto published = bus_->publish(
          std::forward<EventT>(event), ws::MessageContext{.source = std::string(kSystemSource)});
    }
  } catch (...) {
    return;
  }
}

void SessionSyncSystem::teardown_bus_registrations() noexcept {
  try {
    for (auto& reg : registrations_) {
      reg.unsubscribe();
    }
    registrations_.clear();
    if (endpoint_ != nullptr) {
      if (!endpoint_->stopped()) {
        [[maybe_unused]] const auto drained = endpoint_->stop_and_drain();
      }
      endpoint_.reset();
    }
  } catch (...) {
    return;
  }
}

SystemResult<void> SessionSyncSystem::start() {
  try {
    if (bus_ == nullptr) {
      return ws::unexpected_error(SystemErrorCode::InvalidConfig, "bus must not be null",
                                  std::string(kSystemSource));
    }

    {
      std::scoped_lock lock(state_mutex_);
      if (running_) {
        return ws::unexpected_error(SystemErrorCode::InvalidState,
                                    "session_sync system already running",
                                    std::string(kSystemSource));
      }
      health_ = Health{.status = HealthStatus::Starting, .detail = "starting session_sync"};
    }

    auto fail_start = [this](SystemError err) -> SystemResult<void> {
      teardown_bus_registrations();
      const std::string detail = err.message.value_or(std::string(to_string(err.code)));
      {
        std::scoped_lock lock(state_mutex_);
        running_ = false;
        health_ = Health{.status = HealthStatus::Failed, .detail = detail};
      }
      return ws::unexpected_error(std::move(err));
    };

    auto endpoint_res = bus_->create_endpoint(ws::EndpointConfig{
        .name = std::string(kSystemSource), .queue_capacity = kEndpointQueueCapacity});
    if (!endpoint_res.has_value()) {
      return fail_start(SystemError{
          .code = SystemErrorCode::BusError,
          .message = ws::format_bus_error(endpoint_res.error()),
          .source = std::string(kSystemSource),
      });
    }
    endpoint_ = std::move(*endpoint_res);

    if (auto reg_res = register_all_handlers(); !reg_res.has_value()) {
      return fail_start(std::move(reg_res.error()));
    }

    {
      std::scoped_lock lock(state_mutex_);
      running_ = true;
      health_ = Health{.status = HealthStatus::Healthy, .detail = "ready"};
    }

    auto worker_res = endpoint_->start_worker();
    if (!worker_res.has_value()) {
      return fail_start(SystemError{
          .code = SystemErrorCode::BusError,
          .message = ws::format_bus_error(worker_res.error()),
          .source = std::string(kSystemSource),
      });
    }
    return {};
  } catch (const std::exception& ex) {
    teardown_bus_registrations();
    std::scoped_lock lock(state_mutex_);
    running_ = false;
    health_ = Health{.status = HealthStatus::Failed, .detail = ex.what()};
    return ws::unexpected_error(SystemErrorCode::InternalError, ex.what(),
                                std::string(kSystemSource));
  }
}

SystemResult<void> SessionSyncSystem::stop() {
  bool was_running = false;
  {
    std::scoped_lock lock(state_mutex_);
    was_running = running_;
    running_ = false;
  }

  teardown_bus_registrations();

  if (was_running) {
    std::scoped_lock lock(state_mutex_);
    health_ = Health{.status = HealthStatus::Stopped, .detail = "stopped"};
  }
  return {};
}

Health SessionSyncSystem::health() const {
  std::scoped_lock lock(state_mutex_);
  return health_;
}

core::TimestampMs SessionSyncSystem::now_epoch_ms() const {
  if (options_.clock) {
    return options_.clock();
  }
  return std::chrono::duration_cast<std::chrono::milliseconds>(
             std::chrono::system_clock::now().time_since_epoch())
      .count();
}

// =============================================================================
// Request Handlers
// =============================================================================

HydrationBundleReply SessionSyncSystem::handle_build_hydration_bundle(
    const BuildHydrationBundleRequest& request) {
  if (request.user_id.empty()) {
    return make_fault_reply<HydrationBundleReply>(
        {.code = SessionSyncErrorCode::kInvalidArgument, .message = "user_id must be non-empty"});
  }
  const std::uint32_t timeout = options_.bus_request_timeout_ms;
  const core::TimestampMs now = now_epoch_ms();
  // Records dated after this come from a wrong phone clock.
  const core::TimestampMs latest_accepted = now + kClockToleranceMs;

  auto programs = query<cat::ListProgramsReply>(
      *bus_, timeout,
      cat::ListProgramsRequest{.user_id = request.user_id, .include_archived = true});
  if (!programs.value.has_value()) {
    return make_fault_reply<HydrationBundleReply>(programs.fault);
  }
  auto registry = query<cat::ListExercisesReply>(
      *bus_, timeout,
      cat::ListExercisesRequest{.user_id = request.user_id, .include_archived = true});
  if (!registry.value.has_value()) {
    return make_fault_reply<HydrationBundleReply>(registry.fault);
  }
  auto muscles = query<cat::ListMuscleGroupsReply>(*bus_, timeout, cat::ListMuscleGroupsRequest{});
  if (!muscles.value.has_value()) {
    return make_fault_reply<HydrationBundleReply>(muscles.fault);
  }

  HydrationBundleReply reply{};
  reply.hydration_epoch_ms = now;
  reply.master_exercises = std::move(registry.value->master_exercises);
  reply.overlays = std::move(registry.value->overlays);
  reply.equipment_profiles = std::move(registry.value->equipment_profiles);
  reply.pinned_notes = std::move(registry.value->pinned_notes);
  reply.muscle_groups = std::move(muscles.value->muscle_groups);

  const ProgramNames names = program_names(programs.value->programs);
  choose_program(std::move(programs.value->programs), request.program_id, reply);

  if (reply.program.has_value() && reply.program->active_mesocycle.has_value()) {
    auto latest = query<db::QueryLatestMesocycleRecordsReply>(
        *bus_, timeout,
        db::QueryLatestMesocycleRecordsRequest{
            .user_id = request.user_id,
            .mesocycle_id = reply.program->active_mesocycle->id,
            .as_of_epoch_ms = latest_accepted,
        });
    if (!latest.value.has_value()) {
      return make_fault_reply<HydrationBundleReply>(latest.fault);
    }
    reply.next_split_day_id = next_split_day_id(reply.program->split_days, latest.value->session,
                                                latest.value->skipped_day);
  }

  const auto attributions =
      core::make_effective_attributions(reply.master_exercises, reply.overlays);
  if (reply.program.has_value()) {
    auto history = query<db::QueryExerciseHistoryReply>(
        *bus_, timeout,
        db::QueryExerciseHistoryRequest{
            .user_id = request.user_id,
            .exercises = history_limits(*reply.program, reply.overlays, attributions,
                                        options_.swap_history_limit),
        });
    if (!history.value.has_value()) {
      return make_fault_reply<HydrationBundleReply>(history.fault);
    }
    reply.exercise_history.reserve(history.value->exercises.size());
    for (auto& exercise : history.value->exercises) {
      reply.exercise_history.push_back(to_history(std::move(exercise)));
    }
  }

  // The balance needs the last seven days, and for days_since_last_hit the last
  // working session of every exercise.
  auto last_working = query<db::QueryLastWorkingSessionsReply>(
      *bus_, timeout,
      db::QueryLastWorkingSessionsRequest{.user_id = request.user_id,
                                          .as_of_epoch_ms = latest_accepted});
  if (!last_working.value.has_value()) {
    return make_fault_reply<HydrationBundleReply>(last_working.fault);
  }
  auto window = query<db::QuerySessionsWindowReply>(
      *bus_, timeout,
      db::QuerySessionsWindowRequest{
          .user_id = request.user_id,
          .since_epoch_ms = now - core::kRollingWindowMs - kLongestSessionMs,
          .until_epoch_ms = latest_accepted,
      });
  if (!window.value.has_value()) {
    return make_fault_reply<HydrationBundleReply>(window.fault);
  }

  reply.recent_sessions = recent_sessions(window.value->sessions, names,
                                          now - kRecentSessionsWindowMs, latest_accepted);

  const BalanceSessions balance_sessions = merge_sessions(std::move(last_working.value->sessions),
                                                          std::move(window.value->sessions), now);
  auto balance = core::compute_rolling_7d_balance(
      core::MuscleGroupBalanceInput{.user_id = request.user_id,
                                    .as_of_epoch_ms = balance_sessions.as_of,
                                    .muscle_groups = reply.muscle_groups,
                                    .exercise_attributions = attributions,
                                    .default_thresholds = {},
                                    .thresholds_by_muscle_group = {}},
      balance_sessions.sessions);
  if (!balance.has_value()) {
    return make_fault_reply<HydrationBundleReply>(
        {.message = "balance: " + balance.error().message.value_or(
                                      std::string(core::to_string(balance.error().code)))});
  }
  reply.muscle_group_balance = std::move(*balance);

  reply.ok = true;
  publish_event(HydrationBundleBuilt{
      .user_id = request.user_id,
      .program_id = reply.program.has_value() ? reply.program->id : std::string{},
  });
  return reply;
}

IngestSessionBundleReply SessionSyncSystem::handle_ingest_session_bundle(
    const IngestSessionBundleRequest& request) {
  if (request.user_id.empty()) {
    return make_fault_reply<IngestSessionBundleReply>(
        {.code = SessionSyncErrorCode::kInvalidArgument, .message = "user_id must be non-empty"});
  }
  const std::uint32_t timeout = options_.bus_request_timeout_ms;
  IngestSessionBundleReply reply{};

  for (core::WorkoutSession session : request.sessions) {
    const std::string id = session.id;
    if (!claim_session(session, request.user_id)) {
      reply.session_results.push_back(wrong_user(id));
      continue;
    }
    auto appended = send<db::WorkoutSessionReply>(
        *bus_, timeout, db::AppendWorkoutSessionRequest{.session = std::move(session)});
    if (!appended.value.has_value()) {
      return make_fault_reply<IngestSessionBundleReply>(appended.fault);
    }
    auto result = append_result(id, *appended.value);
    if (!result.has_value()) {
      return make_fault_reply<IngestSessionBundleReply>({.message = appended.value->error_message});
    }
    reply.session_results.push_back(std::move(*result));
  }

  for (core::ScheduleAdjustment adjustment : request.schedule_adjustments) {
    const std::string id = adjustment.id;
    if (is_other_user(adjustment.user_id, request.user_id)) {
      reply.schedule_adjustment_results.push_back(wrong_user(id));
      continue;
    }
    adjustment.user_id = request.user_id;
    auto appended = send<db::ScheduleAdjustmentReply>(
        *bus_, timeout, db::AppendScheduleAdjustmentRequest{.adjustment = std::move(adjustment)});
    if (!appended.value.has_value()) {
      return make_fault_reply<IngestSessionBundleReply>(appended.fault);
    }
    auto result = append_result(id, *appended.value);
    if (!result.has_value()) {
      return make_fault_reply<IngestSessionBundleReply>({.message = appended.value->error_message});
    }
    reply.schedule_adjustment_results.push_back(std::move(*result));
  }

  reply.ok = true;
  SessionBundleIngested event{.user_id = request.user_id, .device_id = request.device_id};
  for (const auto* results : {&reply.session_results, &reply.schedule_adjustment_results}) {
    event.stored += count_status(*results, IngestStatus::kStored);
    event.already_stored += count_status(*results, IngestStatus::kAlreadyStored);
    event.rejected += count_status(*results, IngestStatus::kRejected);
  }
  publish_event(std::move(event));
  return reply;
}

MergeMetadataDeltasReply SessionSyncSystem::handle_merge_metadata_deltas(
    const MergeMetadataDeltasRequest& request) {
  if (request.user_id.empty()) {
    return make_fault_reply<MergeMetadataDeltasReply>(
        {.code = SessionSyncErrorCode::kInvalidArgument, .message = "user_id must be non-empty"});
  }
  const std::uint32_t timeout = options_.bus_request_timeout_ms;
  MergeMetadataDeltasReply reply{};

  for (core::PinnedNote note : request.pinned_notes) {
    const std::string id = note.id;
    if (is_other_user(note.user_id, request.user_id)) {
      reply.pinned_note_results.push_back(wrong_user(id));
      continue;
    }
    note.user_id = request.user_id;
    // The upsert would store an unspecified status as active.
    if (note.status != core::PinnedNoteStatus::kActive &&
        note.status != core::PinnedNoteStatus::kDismissed) {
      reply.pinned_note_results.push_back(
          rejected(id, cat::to_string(cat::CatalogErrorCode::kValidationFailed),
                   "pinned_note.status: must be active or dismissed"));
      continue;
    }
    auto saved = send<cat::UpsertPinnedNoteReply>(
        *bus_, timeout, cat::UpsertPinnedNoteRequest{.note = std::move(note)});
    if (!saved.value.has_value()) {
      return make_fault_reply<MergeMetadataDeltasReply>(saved.fault);
    }
    auto result = upsert_result(id, *saved.value);
    if (!result.has_value()) {
      return make_fault_reply<MergeMetadataDeltasReply>({.message = saved.value->error_message});
    }
    reply.pinned_note_results.push_back(std::move(*result));
  }

  for (core::EquipmentSetupProfile profile : request.equipment_profiles) {
    const std::string id = profile.id;
    if (is_other_user(profile.user_id, request.user_id)) {
      reply.equipment_profile_results.push_back(wrong_user(id));
      continue;
    }
    profile.user_id = request.user_id;
    auto saved = send<cat::SaveEquipmentSetupProfileReply>(
        *bus_, timeout, cat::SaveEquipmentSetupProfileRequest{.profile = std::move(profile)});
    if (!saved.value.has_value()) {
      return make_fault_reply<MergeMetadataDeltasReply>(saved.fault);
    }
    auto result = upsert_result(id, *saved.value);
    if (!result.has_value()) {
      return make_fault_reply<MergeMetadataDeltasReply>({.message = saved.value->error_message});
    }
    reply.equipment_profile_results.push_back(std::move(*result));
  }

  reply.ok = true;
  MetadataDeltasMerged event{.user_id = request.user_id};
  for (const auto* results : {&reply.pinned_note_results, &reply.equipment_profile_results}) {
    event.stored += count_status(*results, IngestStatus::kStored);
    event.kept_newer += count_status(*results, IngestStatus::kKeptNewer);
    event.rejected += count_status(*results, IngestStatus::kRejected);
  }
  publish_event(std::move(event));
  return reply;
}

}  // namespace lift_lab::session_sync
