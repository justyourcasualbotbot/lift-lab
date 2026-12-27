#include "systems/persistence/persistence_system.hpp"

#include <exception>
#include <string>
#include <string_view>
#include <utility>

namespace lift_lab::persistence {

namespace {

constexpr std::size_t kPersistenceEndpointQueueCapacity = 512;

[[nodiscard]] SystemErrorCode map_persistence_error_to_system(PersistenceErrorCode code) noexcept {
  switch (code) {
    case PersistenceErrorCode::kInvalidArgument:
      return SystemErrorCode::InvalidConfig;
    case PersistenceErrorCode::kIoError:
      return SystemErrorCode::IoError;
    case PersistenceErrorCode::kNotRunning:
      return SystemErrorCode::InvalidState;
    case PersistenceErrorCode::kNone:
    case PersistenceErrorCode::kNotFound:
    case PersistenceErrorCode::kAlreadyExists:
    case PersistenceErrorCode::kImmutableViolation:
    case PersistenceErrorCode::kConstraintViolation:
    case PersistenceErrorCode::kDatabaseError:
    case PersistenceErrorCode::kVersionConflict:
    case PersistenceErrorCode::kValidationFailed:
    case PersistenceErrorCode::kProgramHasHistory:
    case PersistenceErrorCode::kMesocycleNotFound:
    case PersistenceErrorCode::kContentConflict:
      return SystemErrorCode::StartupFailed;
  }
  return SystemErrorCode::InternalError;
}

template <typename ReplyT, typename Fn>
[[nodiscard]] ReplyT invoke_noexcept_reply(Fn&& fn) noexcept {
  try {
    return std::forward<Fn>(fn)();
  } catch (const std::exception& ex) {
    ReplyT reply{};
    reply.ok = false;
    reply.error_code = PersistenceErrorCode::kDatabaseError;
    reply.error_message = ex.what();
    return reply;
  } catch (...) {
    ReplyT reply{};
    reply.ok = false;
    reply.error_code = PersistenceErrorCode::kDatabaseError;
    reply.error_message = "unknown internal persistence error";
    return reply;
  }
}

}  // namespace

PersistenceSystem::PersistenceSystem(std::shared_ptr<ws::Bus> bus, PersistenceOptions options)
    : bus_(std::move(bus)), options_(std::move(options)) {}

PersistenceSystem::~PersistenceSystem() { [[maybe_unused]] const auto stopped = stop(); }

template <typename RequestT, typename HandlerT>
SystemResult<void> PersistenceSystem::register_handler(std::string_view request_name,
                                                       HandlerT&& handler) {
  auto reg_res =
      bus_->register_request_handler<RequestT>(endpoint_, std::forward<HandlerT>(handler));
  if (!reg_res.has_value()) {
    return ws::unexpected_error(SystemErrorCode::BusError,
                                "failed to register " + std::string(request_name) + ": " +
                                    ws::format_bus_error(reg_res.error()),
                                "persistence");
  }
  registrations_.push_back(std::move(*reg_res));
  return {};
}

void PersistenceSystem::teardown_bus_registrations() {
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
}

SystemResult<void> PersistenceSystem::register_catalog_handlers() {
  if (auto r = register_handler<SeedMuscleGroupsRequest>(
          "SeedMuscleGroupsRequest",
          [this](const SeedMuscleGroupsRequest& req) {
            return invoke_noexcept_reply<SeedMuscleGroupsReply>(
                [&] { return store_.seed_muscle_groups(req); });
          });
      !r.has_value()) {
    return r;
  }
  if (auto r = register_handler<ListMuscleGroupsRequest>(
          "ListMuscleGroupsRequest",
          [this](const ListMuscleGroupsRequest&) {
            return invoke_noexcept_reply<ListMuscleGroupsReply>(
                [&] { return store_.list_muscle_groups(); });
          });
      !r.has_value()) {
    return r;
  }
  if (auto r = register_handler<SeedMasterExercisesRequest>(
          "SeedMasterExercisesRequest",
          [this](const SeedMasterExercisesRequest& req) {
            return invoke_noexcept_reply<SeedMasterExercisesReply>(
                [&] { return store_.seed_master_exercises(req); });
          });
      !r.has_value()) {
    return r;
  }
  if (auto r = register_handler<AppendMasterExerciseRequest>(
          "AppendMasterExerciseRequest",
          [this](const AppendMasterExerciseRequest& req) {
            return invoke_noexcept_reply<MasterExerciseReply>(
                [&] { return store_.append_master_exercise(req); });
          });
      !r.has_value()) {
    return r;
  }
  if (auto r = register_handler<GetMasterExerciseRequest>(
          "GetMasterExerciseRequest",
          [this](const GetMasterExerciseRequest& req) {
            return invoke_noexcept_reply<MasterExerciseReply>(
                [&] { return store_.get_master_exercise(req); });
          });
      !r.has_value()) {
    return r;
  }
  if (auto r = register_handler<ListMasterExercisesRequest>(
          "ListMasterExercisesRequest",
          [this](const ListMasterExercisesRequest& req) {
            return invoke_noexcept_reply<ListMasterExercisesReply>(
                [&] { return store_.list_master_exercises(req); });
          });
      !r.has_value()) {
    return r;
  }
  if (auto r = register_handler<UpsertUserExerciseOverlayRequest>(
          "UpsertUserExerciseOverlayRequest",
          [this](const UpsertUserExerciseOverlayRequest& req) {
            return invoke_noexcept_reply<UserExerciseOverlayReply>(
                [&] { return store_.upsert_user_exercise_overlay(req); });
          });
      !r.has_value()) {
    return r;
  }
  if (auto r = register_handler<ListUserExerciseOverlaysRequest>(
          "ListUserExerciseOverlaysRequest",
          [this](const ListUserExerciseOverlaysRequest& req) {
            return invoke_noexcept_reply<ListUserExerciseOverlaysReply>(
                [&] { return store_.list_user_exercise_overlays(req); });
          });
      !r.has_value()) {
    return r;
  }
  return {};
}

SystemResult<void> PersistenceSystem::register_program_handlers() {
  if (auto r = register_handler<SaveEquipmentSetupProfileRequest>(
          "SaveEquipmentSetupProfileRequest",
          [this](const SaveEquipmentSetupProfileRequest& req) {
            return invoke_noexcept_reply<EquipmentSetupProfileReply>(
                [&] { return store_.save_equipment_setup_profile(req); });
          });
      !r.has_value()) {
    return r;
  }
  if (auto r = register_handler<ListEquipmentSetupProfilesRequest>(
          "ListEquipmentSetupProfilesRequest",
          [this](const ListEquipmentSetupProfilesRequest& req) {
            return invoke_noexcept_reply<ListEquipmentSetupProfilesReply>(
                [&] { return store_.list_equipment_setup_profiles(req); });
          });
      !r.has_value()) {
    return r;
  }
  if (auto r = register_handler<UpsertPinnedNoteRequest>(
          "UpsertPinnedNoteRequest",
          [this](const UpsertPinnedNoteRequest& req) {
            return invoke_noexcept_reply<PinnedNoteReply>(
                [&] { return store_.upsert_pinned_note(req); });
          });
      !r.has_value()) {
    return r;
  }
  if (auto r = register_handler<DismissPinnedNoteRequest>(
          "DismissPinnedNoteRequest",
          [this](const DismissPinnedNoteRequest& req) {
            return invoke_noexcept_reply<PinnedNoteReply>(
                [&] { return store_.dismiss_pinned_note(req); });
          });
      !r.has_value()) {
    return r;
  }
  if (auto r = register_handler<ListPinnedNotesRequest>(
          "ListPinnedNotesRequest",
          [this](const ListPinnedNotesRequest& req) {
            return invoke_noexcept_reply<ListPinnedNotesReply>(
                [&] { return store_.list_pinned_notes(req); });
          });
      !r.has_value()) {
    return r;
  }
  if (auto r = register_handler<SaveProgramRequest>("SaveProgramRequest",
                                                    [this](const SaveProgramRequest& req) {
                                                      return invoke_noexcept_reply<ProgramReply>(
                                                          [&] { return store_.save_program(req); });
                                                    });
      !r.has_value()) {
    return r;
  }
  if (auto r = register_handler<GetProgramRequest>("GetProgramRequest",
                                                   [this](const GetProgramRequest& req) {
                                                     return invoke_noexcept_reply<ProgramReply>(
                                                         [&] { return store_.get_program(req); });
                                                   });
      !r.has_value()) {
    return r;
  }
  if (auto r =
          register_handler<ListProgramsRequest>("ListProgramsRequest",
                                                [this](const ListProgramsRequest& req) {
                                                  return invoke_noexcept_reply<ListProgramsReply>(
                                                      [&] { return store_.list_programs(req); });
                                                });
      !r.has_value()) {
    return r;
  }
  if (auto r =
          register_handler<DeleteProgramRequest>("DeleteProgramRequest",
                                                 [this](const DeleteProgramRequest& req) {
                                                   return invoke_noexcept_reply<DeleteProgramReply>(
                                                       [&] { return store_.delete_program(req); });
                                                 });
      !r.has_value()) {
    return r;
  }
  if (auto r = register_handler<AdvanceMesocyclePhaseRequest>(
          "AdvanceMesocyclePhaseRequest",
          [this](const AdvanceMesocyclePhaseRequest& req) {
            return invoke_noexcept_reply<MesocycleReply>(
                [&] { return store_.advance_mesocycle_phase(req); });
          });
      !r.has_value()) {
    return r;
  }
  return {};
}

SystemResult<void> PersistenceSystem::register_session_handlers() {
  if (auto r = register_handler<AppendWorkoutSessionRequest>(
          "AppendWorkoutSessionRequest",
          [this](const AppendWorkoutSessionRequest& req) {
            return invoke_noexcept_reply<WorkoutSessionReply>(
                [&] { return store_.append_workout_session(req); });
          });
      !r.has_value()) {
    return r;
  }
  if (auto r = register_handler<AppendScheduleAdjustmentRequest>(
          "AppendScheduleAdjustmentRequest",
          [this](const AppendScheduleAdjustmentRequest& req) {
            return invoke_noexcept_reply<ScheduleAdjustmentReply>(
                [&] { return store_.append_schedule_adjustment(req); });
          });
      !r.has_value()) {
    return r;
  }
  if (auto r = register_handler<QuerySessionsWindowRequest>(
          "QuerySessionsWindowRequest",
          [this](const QuerySessionsWindowRequest& req) {
            return invoke_noexcept_reply<QuerySessionsWindowReply>(
                [&] { return store_.query_sessions_window(req); });
          });
      !r.has_value()) {
    return r;
  }
  if (auto r = register_handler<CheckpointWalRequest>(
          "CheckpointWalRequest",
          [this](const CheckpointWalRequest& req) {
            return invoke_noexcept_reply<CheckpointWalReply>([&] {
              auto res = store_.checkpoint_wal(req.truncate);
              if (!res.has_value()) {
                return CheckpointWalReply{
                    .ok = false,
                    .error_code = res.error().code,
                    .error_message =
                        res.error().message.value_or(std::string(to_string(res.error().code))),
                    .log_frames = 0,
                    .checkpointed_frames = 0,
                };
              }
              if (bus_ != nullptr && !bus_->is_stopped()) {
                [[maybe_unused]] const auto published = bus_->publish(
                    WalCheckpointed{
                        .log_frames = res->log_frames,
                        .checkpointed_frames = res->checkpointed_frames,
                        .truncated = req.truncate,
                    },
                    ws::MessageContext{.source = "persistence"});
              }
              return CheckpointWalReply{
                  .ok = true,
                  .error_code = PersistenceErrorCode::kNone,
                  .error_message = {},
                  .log_frames = res->log_frames,
                  .checkpointed_frames = res->checkpointed_frames,
              };
            });
          });
      !r.has_value()) {
    return r;
  }
  if (auto r = register_handler<ExportUserDataRequest>(
          "ExportUserDataRequest",
          [this](const ExportUserDataRequest& req) {
            return invoke_noexcept_reply<ExportUserDataReply>(
                [&] { return store_.export_user_data(req); });
          });
      !r.has_value()) {
    return r;
  }
  return {};
}

SystemResult<void> PersistenceSystem::register_hydration_handlers() {
  if (auto r = register_handler<QueryExerciseHistoryRequest>(
          "QueryExerciseHistoryRequest",
          [this](const QueryExerciseHistoryRequest& req) {
            return invoke_noexcept_reply<QueryExerciseHistoryReply>(
                [&] { return store_.query_exercise_history(req); });
          });
      !r.has_value()) {
    return r;
  }
  if (auto r = register_handler<QueryLastWorkingSessionsRequest>(
          "QueryLastWorkingSessionsRequest",
          [this](const QueryLastWorkingSessionsRequest& req) {
            return invoke_noexcept_reply<QueryLastWorkingSessionsReply>(
                [&] { return store_.query_last_working_sessions(req); });
          });
      !r.has_value()) {
    return r;
  }
  if (auto r = register_handler<QueryLatestMesocycleRecordsRequest>(
          "QueryLatestMesocycleRecordsRequest",
          [this](const QueryLatestMesocycleRecordsRequest& req) {
            return invoke_noexcept_reply<QueryLatestMesocycleRecordsReply>(
                [&] { return store_.query_latest_mesocycle_records(req); });
          });
      !r.has_value()) {
    return r;
  }
  return {};
}

SystemResult<void> PersistenceSystem::register_all_handlers() {
  if (auto r = register_catalog_handlers(); !r.has_value()) {
    return r;
  }
  if (auto r = register_program_handlers(); !r.has_value()) {
    return r;
  }
  if (auto r = register_session_handlers(); !r.has_value()) {
    return r;
  }
  return register_hydration_handlers();
}

SystemResult<void> PersistenceSystem::start() {
  if (bus_ == nullptr) {
    return ws::unexpected_error(SystemErrorCode::InvalidConfig, "bus must not be null",
                                "persistence");
  }

  {
    std::scoped_lock lock(state_mutex_);
    if (running_) {
      return ws::unexpected_error(SystemErrorCode::InvalidState,
                                  "persistence system already running", "persistence");
    }
    health_ = Health{.status = HealthStatus::Starting, .detail = "opening sqlite store"};
  }

  auto fail_start = [this](SystemError err) -> SystemResult<void> {
    teardown_bus_registrations();
    [[maybe_unused]] const auto closed = store_.close();
    const std::string detail = err.message.value_or(std::string(to_string(err.code)));
    {
      std::scoped_lock lock(state_mutex_);
      running_ = false;
      health_ = Health{.status = HealthStatus::Failed, .detail = detail};
    }
    return ws::unexpected_error(std::move(err));
  };

  auto open_res = store_.open(options_);
  if (!open_res.has_value()) {
    return fail_start(SystemError{
        .code = map_persistence_error_to_system(open_res.error().code),
        .message = open_res.error().message.value_or(std::string(to_string(open_res.error().code))),
        .source = "persistence",
    });
  }

  auto mig_res = store_.run_migrations(options_.migrations_dir);
  if (!mig_res.has_value()) {
    return fail_start(SystemError{
        .code = map_persistence_error_to_system(mig_res.error().code),
        .message = mig_res.error().message.value_or(std::string(to_string(mig_res.error().code))),
        .source = "persistence",
    });
  }

  auto endpoint_res = bus_->create_endpoint(ws::EndpointConfig{
      .name = "persistence", .queue_capacity = kPersistenceEndpointQueueCapacity});
  if (!endpoint_res.has_value()) {
    return fail_start(SystemError{
        .code = SystemErrorCode::BusError,
        .message = ws::format_bus_error(endpoint_res.error()),
        .source = "persistence",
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
        .source = "persistence",
    });
  }

  if (!bus_->is_stopped()) {
    for (const auto& applied : mig_res->newly_applied) {
      [[maybe_unused]] const auto pub_mig = bus_->publish(
          MigrationApplied{
              .version = applied.version,
              .applied_at_epoch_ms = applied.applied_at_epoch_ms,
          },
          ws::MessageContext{.source = "persistence"});
    }
    [[maybe_unused]] const auto pub_started = bus_->publish(
        PersistenceStarted{
            .db_path = options_.db_path.string(),
            .latest_migration = mig_res->latest_version,
            .applied_migrations_count = mig_res->total_applied,
        },
        ws::MessageContext{.source = "persistence"});
  }

  return {};
}

SystemResult<void> PersistenceSystem::stop() {
  bool was_running = false;
  {
    std::scoped_lock lock(state_mutex_);
    was_running = running_;
    running_ = false;
  }

  teardown_bus_registrations();

  if (store_.is_open()) {
    [[maybe_unused]] const auto ckpt = store_.checkpoint_wal(true);
    auto close_res = store_.close();
    if (!close_res.has_value()) {
      const std::string detail =
          close_res.error().message.value_or(std::string(to_string(close_res.error().code)));
      std::scoped_lock lock(state_mutex_);
      health_ = Health{.status = HealthStatus::Failed, .detail = detail};
      return ws::unexpected_error(SystemErrorCode::ShutdownFailed, detail, "persistence");
    }
  }

  if (was_running) {
    std::scoped_lock lock(state_mutex_);
    health_ = Health{.status = HealthStatus::Stopped, .detail = "stopped"};
  }
  return {};
}

Health PersistenceSystem::health() const {
  std::scoped_lock lock(state_mutex_);
  return health_;
}

}  // namespace lift_lab::persistence
