#include "systems/catalog_program/catalog_program_system.hpp"

#include <ws/bus/bus.h>

#include <algorithm>
#include <atomic>
#include <catch2/catch_approx.hpp>
#include <catch2/catch_test_macros.hpp>
#include <cctype>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <lift_core/validators.hpp>
#include <limits>
#include <map>
#include <memory>
#include <mutex>
#include <nlohmann/json.hpp>
#include <optional>
#include <stdexcept>
#include <string>
#include <string_view>
#include <thread>
#include <tuple>
#include <utility>
#include <vector>

#include "systems/persistence/persistence_types.hpp"

namespace {

using namespace lift_lab;
using namespace lift_lab::catalog_program;

constexpr auto kTestTimeout = std::chrono::milliseconds(3000);

[[nodiscard]] std::filesystem::path resolve_seed_file_path() {
  if (std::filesystem::exists("config/master_exercises_seed.json")) {
    return {"config/master_exercises_seed.json"};
  }
  if (std::filesystem::exists("../../config/master_exercises_seed.json")) {
    return {"../../config/master_exercises_seed.json"};
  }
  return {"config/master_exercises_seed.json"};
}

[[nodiscard]] std::string to_lower_ascii(std::string_view input) {
  std::string out(input);
  std::ranges::transform(out, out.begin(),
                         [](unsigned char ch) { return static_cast<char>(std::tolower(ch)); });
  return out;
}

[[nodiscard]] bool master_immutable_equal(const core::MasterExercise& lhs,
                                          const core::MasterExercise& rhs) {
  return lhs.id == rhs.id && lhs.canonical_name == rhs.canonical_name &&
         lhs.movement_pattern == rhs.movement_pattern &&
         lhs.equipment_category == rhs.equipment_category &&
         lhs.primary_muscle_group_id == rhs.primary_muscle_group_id &&
         lhs.secondary_muscles == rhs.secondary_muscles &&
         lhs.is_benchmark_eligible == rhs.is_benchmark_eligible &&
         lhs.biomechanical_profile == rhs.biomechanical_profile;
}

template <typename ReplyT, typename RequestT>
[[nodiscard]] ReplyT must_request(ws::Bus& bus, RequestT request) {
  auto res = bus.send_request<ReplyT>(std::move(request), ws::CommandOptions{}, kTestTimeout);
  REQUIRE(res.has_value());
  return std::move(*res);
}

template <typename T>
[[nodiscard]] const T& require_present(const std::optional<T>& opt) {
  REQUIRE(opt.has_value());
  if (!opt.has_value()) {
    throw std::runtime_error("expected optional value to be present");
  }
  return *opt;
}

// In-memory simulated persistence system over ws::Bus (zero PersistenceSystem / SQLite linkage).
class FakePersistenceBus {
 public:
  explicit FakePersistenceBus(std::shared_ptr<ws::Bus> bus) : bus_(std::move(bus)) {}

  ~FakePersistenceBus() { stop(); }

  FakePersistenceBus(const FakePersistenceBus&) = delete;
  FakePersistenceBus& operator=(const FakePersistenceBus&) = delete;

  void start() {
    auto ep = bus_->create_endpoint(
        ws::EndpointConfig{.name = "fake_persistence", .queue_capacity = 256});
    REQUIRE(ep.has_value());
    endpoint_ = std::move(*ep);

    register_all();

    auto worker = endpoint_->start_worker();
    REQUIRE(worker.has_value());
  }

  void stop() {
    for (auto& reg : regs_) {
      reg.unsubscribe();
    }
    regs_.clear();
    if (endpoint_ != nullptr) {
      if (!endpoint_->stopped()) {
        [[maybe_unused]] const auto drained = endpoint_->stop_and_drain();
      }
      endpoint_.reset();
    }
  }

  void set_forced_error(std::optional<persistence::PersistenceErrorCode> code,
                        std::string message = "injected persistence failure") {
    std::scoped_lock lock(mutex_);
    forced_error_ = code;
    forced_error_msg_ = std::move(message);
  }

  [[nodiscard]] std::vector<core::MuscleGroup> muscle_groups_snapshot() const {
    std::scoped_lock lock(mutex_);
    std::vector<core::MuscleGroup> out;
    out.reserve(muscle_groups_.size());
    for (const auto& [id, mg] : muscle_groups_) {
      (void)id;
      out.push_back(mg);
    }
    return out;
  }

  [[nodiscard]] std::vector<core::MasterExercise> master_exercises_snapshot() const {
    std::scoped_lock lock(mutex_);
    std::vector<core::MasterExercise> out;
    out.reserve(master_exercises_.size());
    for (const auto& [id, ex] : master_exercises_) {
      (void)id;
      out.push_back(ex);
    }
    return out;
  }

 private:
  template <typename RequestT, typename HandlerT>
  void reg(HandlerT&& handler) {
    auto r = bus_->register_request_handler<RequestT>(endpoint_, std::forward<HandlerT>(handler));
    REQUIRE(r.has_value());
    regs_.push_back(std::move(*r));
  }

  template <typename ReplyT>
  [[nodiscard]] std::optional<ReplyT> check_forced_error_locked() const {
    if (!forced_error_.has_value()) {
      return std::nullopt;
    }
    ReplyT reply{};
    reply.ok = false;
    reply.error_code = *forced_error_;
    reply.error_message = forced_error_msg_;
    return reply;
  }

  [[nodiscard]] persistence::SeedMuscleGroupsReply on_seed_muscle_groups(
      const persistence::SeedMuscleGroupsRequest& req) {
    std::scoped_lock lock(mutex_);
    if (auto err = check_forced_error_locked<persistence::SeedMuscleGroupsReply>()) {
      return *err;
    }
    std::size_t inserted = 0;
    for (const auto& mg : req.muscle_groups) {
      if (muscle_groups_.emplace(mg.id, mg).second) {
        ++inserted;
      }
    }
    return persistence::SeedMuscleGroupsReply{
        .ok = true,
        .error_code = persistence::PersistenceErrorCode::kNone,
        .error_message = {},
        .inserted_count = inserted,
        .total_count = muscle_groups_.size(),
    };
  }

  [[nodiscard]] persistence::ListMuscleGroupsReply on_list_muscle_groups() {
    std::scoped_lock lock(mutex_);
    if (auto err = check_forced_error_locked<persistence::ListMuscleGroupsReply>()) {
      return *err;
    }
    persistence::ListMuscleGroupsReply reply{.ok = true};
    for (const auto& [id, mg] : muscle_groups_) {
      (void)id;
      reply.muscle_groups.push_back(mg);
    }
    return reply;
  }

  [[nodiscard]] persistence::SeedMasterExercisesReply on_seed_master_exercises(
      const persistence::SeedMasterExercisesRequest& req) {
    std::scoped_lock lock(mutex_);
    if (auto err = check_forced_error_locked<persistence::SeedMasterExercisesReply>()) {
      return *err;
    }
    std::size_t inserted = 0;
    std::size_t skipped = 0;
    std::vector<std::string> conflicting;
    for (const auto& ex : req.exercises) {
      if (const auto it = master_exercises_.find(ex.id); it != master_exercises_.end()) {
        if (!master_immutable_equal(it->second, ex)) {
          conflicting.push_back(ex.id);
        }
        ++skipped;
      } else {
        master_exercises_.emplace(ex.id, ex);
        ++inserted;
      }
    }
    return persistence::SeedMasterExercisesReply{
        .ok = true,
        .error_code = persistence::PersistenceErrorCode::kNone,
        .error_message = {},
        .inserted_count = inserted,
        .skipped_count = skipped,
        .total_count = master_exercises_.size(),
        .conflicting_ids = std::move(conflicting),
    };
  }

  [[nodiscard]] persistence::MasterExerciseReply on_append_master_exercise(
      const persistence::AppendMasterExerciseRequest& req) {
    std::scoped_lock lock(mutex_);
    if (auto err = check_forced_error_locked<persistence::MasterExerciseReply>()) {
      return *err;
    }
    if (const auto it = master_exercises_.find(req.exercise.id); it != master_exercises_.end()) {
      if (master_immutable_equal(it->second, req.exercise)) {
        return persistence::MasterExerciseReply{
            .ok = false,
            .error_code = persistence::PersistenceErrorCode::kAlreadyExists,
            .error_message = "master exercise already exists: " + req.exercise.id,
        };
      }
      return persistence::MasterExerciseReply{
          .ok = false,
          .error_code = persistence::PersistenceErrorCode::kImmutableViolation,
          .error_message = "master exercise is append-only: " + req.exercise.id,
      };
    }
    master_exercises_.emplace(req.exercise.id, req.exercise);
    return persistence::MasterExerciseReply{
        .ok = true,
        .error_code = persistence::PersistenceErrorCode::kNone,
        .error_message = {},
        .exercise = req.exercise,
    };
  }

  [[nodiscard]] persistence::MasterExerciseReply on_get_master_exercise(
      const persistence::GetMasterExerciseRequest& req) {
    std::scoped_lock lock(mutex_);
    if (auto err = check_forced_error_locked<persistence::MasterExerciseReply>()) {
      return *err;
    }
    const auto it = master_exercises_.find(req.exercise_id);
    if (it == master_exercises_.end()) {
      return persistence::MasterExerciseReply{
          .ok = false,
          .error_code = persistence::PersistenceErrorCode::kNotFound,
          .error_message = "master exercise not found: " + req.exercise_id,
      };
    }
    return persistence::MasterExerciseReply{
        .ok = true,
        .error_code = persistence::PersistenceErrorCode::kNone,
        .error_message = {},
        .exercise = it->second,
    };
  }

  [[nodiscard]] persistence::ListMasterExercisesReply on_list_master_exercises(
      const persistence::ListMasterExercisesRequest& req) {
    std::scoped_lock lock(mutex_);
    if (auto err = check_forced_error_locked<persistence::ListMasterExercisesReply>()) {
      return *err;
    }
    const std::optional<std::string> lower_query =
        req.search_query.has_value() ? std::optional<std::string>(to_lower_ascii(*req.search_query))
                                     : std::nullopt;
    persistence::ListMasterExercisesReply reply{.ok = true};
    for (const auto& [id, ex] : master_exercises_) {
      (void)id;
      if (req.muscle_group_id.has_value() && ex.primary_muscle_group_id != *req.muscle_group_id) {
        continue;
      }
      if (lower_query.has_value() && !lower_query->empty() &&
          to_lower_ascii(ex.canonical_name).find(*lower_query) == std::string::npos) {
        continue;
      }
      reply.exercises.push_back(ex);
    }
    return reply;
  }

  [[nodiscard]] persistence::UserExerciseOverlayReply on_upsert_overlay(
      const persistence::UpsertUserExerciseOverlayRequest& req) {
    std::scoped_lock lock(mutex_);
    if (auto err = check_forced_error_locked<persistence::UserExerciseOverlayReply>()) {
      return *err;
    }
    const auto key = std::make_pair(req.overlay.user_id, req.overlay.exercise_ref_id);
    const auto it = overlays_.find(key);
    const bool kept_newer = it != overlays_.end() && is_newer(it->second, req.overlay);
    if (!kept_newer) {
      overlays_[key] = req.overlay;
    }
    return persistence::UserExerciseOverlayReply{
        .ok = true,
        .error_code = persistence::PersistenceErrorCode::kNone,
        .error_message = {},
        .overlay = overlays_.at(key),
        .kept_newer = kept_newer,
    };
  }

  [[nodiscard]] persistence::ListUserExerciseOverlaysReply on_list_overlays(
      const persistence::ListUserExerciseOverlaysRequest& req) {
    std::scoped_lock lock(mutex_);
    if (auto err = check_forced_error_locked<persistence::ListUserExerciseOverlaysReply>()) {
      return *err;
    }
    persistence::ListUserExerciseOverlaysReply reply{.ok = true};
    for (const auto& [key, ov] : overlays_) {
      if (key.first != req.user_id) {
        continue;
      }
      if (!req.include_archived && ov.is_archived) {
        continue;
      }
      reply.overlays.push_back(ov);
    }
    return reply;
  }

  [[nodiscard]] persistence::EquipmentSetupProfileReply on_save_profile(
      const persistence::SaveEquipmentSetupProfileRequest& req) {
    std::scoped_lock lock(mutex_);
    if (auto err = check_forced_error_locked<persistence::EquipmentSetupProfileReply>()) {
      return *err;
    }
    const auto key = std::make_pair(req.profile.user_id, req.profile.id);
    const auto it = profiles_.find(key);
    if (it != profiles_.end() && it->second.exercise_ref_id != req.profile.exercise_ref_id) {
      return store_rejection<persistence::EquipmentSetupProfileReply>(
          "equipment_setup_profile.exercise_ref_id",
          "exercise_ref_id cannot change for an existing equipment profile");
    }
    const bool kept_newer = it != profiles_.end() && is_newer(it->second, req.profile);
    if (!kept_newer) {
      profiles_[key] = req.profile;
      if (req.profile.is_default) {
        clear_sibling_defaults_locked(req.profile);
      }
    }
    return persistence::EquipmentSetupProfileReply{
        .ok = true,
        .error_code = persistence::PersistenceErrorCode::kNone,
        .error_message = {},
        .profile = profiles_.at(key),
        .kept_newer = kept_newer,
    };
  }

  [[nodiscard]] persistence::ListEquipmentSetupProfilesReply on_list_profiles(
      const persistence::ListEquipmentSetupProfilesRequest& req) {
    std::scoped_lock lock(mutex_);
    if (auto err = check_forced_error_locked<persistence::ListEquipmentSetupProfilesReply>()) {
      return *err;
    }
    persistence::ListEquipmentSetupProfilesReply reply{.ok = true};
    for (const auto& [key, prof] : profiles_) {
      if (key.first != req.user_id) {
        continue;
      }
      if (req.exercise_ref_id.has_value() && prof.exercise_ref_id != *req.exercise_ref_id) {
        continue;
      }
      reply.profiles.push_back(prof);
    }
    std::ranges::sort(reply.profiles, [](const core::EquipmentSetupProfile& a,
                                         const core::EquipmentSetupProfile& b) {
      if (a.is_default != b.is_default) {
        return a.is_default > b.is_default;
      }
      return a.profile_name < b.profile_name;
    });
    return reply;
  }

  [[nodiscard]] persistence::PinnedNoteReply on_upsert_note(
      const persistence::UpsertPinnedNoteRequest& req) {
    std::scoped_lock lock(mutex_);
    if (auto err = check_forced_error_locked<persistence::PinnedNoteReply>()) {
      return *err;
    }
    const auto key = std::make_pair(req.note.user_id, req.note.id);
    const auto it = notes_.find(key);
    if (it != notes_.end() && it->second.exercise_ref_id != req.note.exercise_ref_id) {
      return store_rejection<persistence::PinnedNoteReply>(
          "pinned_note.exercise_ref_id",
          "exercise_ref_id cannot change for an existing pinned note");
    }
    const bool kept_newer = it != notes_.end() && is_newer(it->second, req.note);
    if (!kept_newer) {
      notes_[key] = req.note;
    }
    return persistence::PinnedNoteReply{
        .ok = true,
        .error_code = persistence::PersistenceErrorCode::kNone,
        .error_message = {},
        .note = notes_.at(key),
        .kept_newer = kept_newer,
    };
  }

  [[nodiscard]] persistence::PinnedNoteReply on_dismiss_note(
      const persistence::DismissPinnedNoteRequest& req) {
    std::scoped_lock lock(mutex_);
    if (auto err = check_forced_error_locked<persistence::PinnedNoteReply>()) {
      return *err;
    }
    const auto key = std::make_pair(req.user_id, req.note_id);
    const auto it = notes_.find(key);
    if (it == notes_.end()) {
      return persistence::PinnedNoteReply{
          .ok = false,
          .error_code = persistence::PersistenceErrorCode::kNotFound,
          .error_message = "pinned note not found: " + req.note_id,
      };
    }
    it->second.status = core::PinnedNoteStatus::kDismissed;
    it->second.updated_at_epoch_ms = req.updated_at_epoch_ms;
    ++it->second.version;
    return persistence::PinnedNoteReply{
        .ok = true,
        .error_code = persistence::PersistenceErrorCode::kNone,
        .error_message = {},
        .note = it->second,
    };
  }

  [[nodiscard]] persistence::ListPinnedNotesReply on_list_notes(
      const persistence::ListPinnedNotesRequest& req) {
    std::scoped_lock lock(mutex_);
    if (auto err = check_forced_error_locked<persistence::ListPinnedNotesReply>()) {
      return *err;
    }
    persistence::ListPinnedNotesReply reply{.ok = true};
    for (const auto& [key, note] : notes_) {
      if (key.first != req.user_id) {
        continue;
      }
      if (req.exercise_ref_id.has_value() && note.exercise_ref_id != *req.exercise_ref_id) {
        continue;
      }
      if (!req.include_dismissed && note.status == core::PinnedNoteStatus::kDismissed) {
        continue;
      }
      reply.notes.push_back(note);
    }
    return reply;
  }

  [[nodiscard]] persistence::ProgramReply on_save_program(
      const persistence::SaveProgramRequest& req) {
    std::scoped_lock lock(mutex_);
    if (auto err = check_forced_error_locked<persistence::ProgramReply>()) {
      return *err;
    }
    const auto key = std::make_pair(req.program.user_id, req.program.id);
    core::Program next = req.program;
    if (const auto it = programs_.find(key); it != programs_.end()) {
      if (next.version != it->second.version) {
        if (same_content(next, it->second)) {
          return program_reply_locked(it->second);
        }
        return persistence::ProgramReply{
            .ok = false,
            .error_code = persistence::PersistenceErrorCode::kVersionConflict,
            .error_message = "program was changed since it was loaded",
        };
      }
      const auto& active = it->second.active_mesocycle;
      if (active.has_value() &&
          (!next.active_mesocycle.has_value() || next.active_mesocycle->id != active->id)) {
        return store_rejection<persistence::ProgramReply>(
            "program.active_mesocycle.id", "the active mesocycle changes only through Advance");
      }
      next.created_at_epoch_ms = it->second.created_at_epoch_ms;
      next.version = it->second.version + 1;
    } else if (next.version != 0) {
      return persistence::ProgramReply{
          .ok = false,
          .error_code = persistence::PersistenceErrorCode::kNotFound,
          .error_message = "program not found: " + next.id,
      };
    } else {
      next.version = 1;
    }
    if (next.active_mesocycle.has_value() && !cycles_[key].contains(next.active_mesocycle->id)) {
      std::int32_t highest = 0;
      for (const auto& [id, cycle] : cycles_[key]) {
        highest = std::max(highest, cycle.cycle_number);
      }
      if (next.active_mesocycle->cycle_number != highest + 1) {
        auto rejected = store_rejection<persistence::ProgramReply>(
            "program.active_mesocycle.cycle_number", "unexpected cycle_number");
        rejected.error_field_code = "invalid_cycle_number";
        return rejected;
      }
    }
    programs_[key] = next;
    if (next.active_mesocycle.has_value()) {
      cycles_[key][next.active_mesocycle->id] = *next.active_mesocycle;
    }
    return program_reply_locked(next);
  }

  [[nodiscard]] persistence::ProgramReply on_get_program(
      const persistence::GetProgramRequest& req) {
    std::scoped_lock lock(mutex_);
    if (auto err = check_forced_error_locked<persistence::ProgramReply>()) {
      return *err;
    }
    const auto it = programs_.find(std::make_pair(req.user_id, req.program_id));
    if (it == programs_.end()) {
      return persistence::ProgramReply{
          .ok = false,
          .error_code = persistence::PersistenceErrorCode::kNotFound,
          .error_message = "program not found: " + req.program_id,
      };
    }
    return program_reply_locked(it->second);
  }

  [[nodiscard]] persistence::ListProgramsReply on_list_programs(
      const persistence::ListProgramsRequest& req) {
    std::scoped_lock lock(mutex_);
    if (auto err = check_forced_error_locked<persistence::ListProgramsReply>()) {
      return *err;
    }
    persistence::ListProgramsReply reply{.ok = true};
    for (const auto& [key, prog] : programs_) {
      if (key.first != req.user_id) {
        continue;
      }
      if (!req.include_archived && prog.status == core::ProgramStatus::kArchived) {
        continue;
      }
      reply.programs.push_back(prog);
    }
    return reply;
  }

  [[nodiscard]] persistence::DeleteProgramReply on_delete_program(
      const persistence::DeleteProgramRequest& req) {
    std::scoped_lock lock(mutex_);
    if (auto err = check_forced_error_locked<persistence::DeleteProgramReply>()) {
      return *err;
    }
    const auto it = programs_.find(std::make_pair(req.user_id, req.program_id));
    if (it == programs_.end()) {
      return persistence::DeleteProgramReply{
          .ok = false,
          .error_code = persistence::PersistenceErrorCode::kNotFound,
          .error_message = "program not found",
      };
    }
    if (it->second.version != req.version) {
      return persistence::DeleteProgramReply{
          .ok = false,
          .error_code = persistence::PersistenceErrorCode::kVersionConflict,
          .error_message = "program was changed since it was loaded",
      };
    }
    cycles_.erase(it->first);
    programs_.erase(it);
    return persistence::DeleteProgramReply{.ok = true, .program_id = req.program_id};
  }

  [[nodiscard]] persistence::MesocycleReply on_advance_mesocycle(
      const persistence::AdvanceMesocyclePhaseRequest& req) {
    std::scoped_lock lock(mutex_);
    if (auto err = check_forced_error_locked<persistence::MesocycleReply>()) {
      return *err;
    }
    const auto it = programs_.find(std::make_pair(req.user_id, req.program_id));
    if (it == programs_.end()) {
      return persistence::MesocycleReply{
          .ok = false,
          .error_code = persistence::PersistenceErrorCode::kNotFound,
          .error_message = "mesocycle not found",
      };
    }
    auto& meso = it->second.active_mesocycle;
    if (!meso.has_value() || meso->id != req.mesocycle_id) {
      return persistence::MesocycleReply{
          .ok = false,
          .error_code = persistence::PersistenceErrorCode::kNotFound,
          .error_message = "mesocycle not found",
      };
    }
    if (req.next_phase == core::MesocyclePhase::kInitial) {
      auto& cycles = cycles_[it->first];
      cycles[meso->id].end_date_epoch_ms = req.updated_at_epoch_ms;
      std::int32_t highest = 0;
      for (const auto& [id, cycle] : cycles) {
        highest = std::max(highest, cycle.cycle_number);
      }
      meso->id = "fake-cycle-" + std::to_string(highest + 1);
      meso->cycle_number = highest + 1;
      meso->start_date_epoch_ms = req.updated_at_epoch_ms;
      meso->benchmark_discontinuous = false;
    }
    meso->current_phase = req.next_phase;
    cycles_[it->first][meso->id] = *meso;
    it->second.updated_at_epoch_ms = req.updated_at_epoch_ms;
    ++it->second.version;
    return persistence::MesocycleReply{
        .ok = true,
        .error_code = persistence::PersistenceErrorCode::kNone,
        .error_message = {},
        .mesocycle = meso,
        .program_version = it->second.version,
    };
  }

  template <typename RowT>
  [[nodiscard]] static bool is_newer(const RowT& stored, const RowT& incoming) {
    return std::tie(stored.version, stored.updated_at_epoch_ms) >
           std::tie(incoming.version, incoming.updated_at_epoch_ms);
  }

  template <typename ReplyT>
  [[nodiscard]] static ReplyT store_rejection(std::string field_path, std::string message) {
    ReplyT reply{};
    reply.ok = false;
    reply.error_code = persistence::PersistenceErrorCode::kValidationFailed;
    reply.error_message = std::move(message);
    reply.error_field_path = std::move(field_path);
    reply.error_field_code = "immutable_field";
    return reply;
  }

  [[nodiscard]] static bool same_content(core::Program lhs, core::Program rhs) {
    lhs.version = rhs.version = 0;
    lhs.created_at_epoch_ms = rhs.created_at_epoch_ms = 0;
    lhs.updated_at_epoch_ms = rhs.updated_at_epoch_ms = 0;
    return lhs == rhs;
  }

  void clear_sibling_defaults_locked(const core::EquipmentSetupProfile& winner) {
    for (auto& [key, existing] : profiles_) {
      if (key.first == winner.user_id && existing.exercise_ref_id == winner.exercise_ref_id &&
          existing.id != winner.id && existing.is_default) {
        existing.is_default = false;
        ++existing.version;
        existing.updated_at_epoch_ms =
            std::max(existing.updated_at_epoch_ms + 1, winner.updated_at_epoch_ms);
      }
    }
  }

  [[nodiscard]] persistence::ProgramReply program_reply_locked(const core::Program& program) {
    persistence::ProgramReply reply{.ok = true};
    reply.program = program;
    for (const auto& [id, cycle] : cycles_[std::make_pair(program.user_id, program.id)]) {
      reply.mesocycles.push_back(cycle);
    }
    std::ranges::sort(reply.mesocycles, {}, &core::Mesocycle::cycle_number);
    return reply;
  }

  void register_all() {
    reg<persistence::SeedMuscleGroupsRequest>(
        [this](const persistence::SeedMuscleGroupsRequest& req) {
          return on_seed_muscle_groups(req);
        });
    reg<persistence::ListMuscleGroupsRequest>(
        [this](const persistence::ListMuscleGroupsRequest&) { return on_list_muscle_groups(); });
    reg<persistence::SeedMasterExercisesRequest>(
        [this](const persistence::SeedMasterExercisesRequest& req) {
          return on_seed_master_exercises(req);
        });
    reg<persistence::AppendMasterExerciseRequest>(
        [this](const persistence::AppendMasterExerciseRequest& req) {
          return on_append_master_exercise(req);
        });
    reg<persistence::GetMasterExerciseRequest>(
        [this](const persistence::GetMasterExerciseRequest& req) {
          return on_get_master_exercise(req);
        });
    reg<persistence::ListMasterExercisesRequest>(
        [this](const persistence::ListMasterExercisesRequest& req) {
          return on_list_master_exercises(req);
        });
    reg<persistence::UpsertUserExerciseOverlayRequest>(
        [this](const persistence::UpsertUserExerciseOverlayRequest& req) {
          return on_upsert_overlay(req);
        });
    reg<persistence::ListUserExerciseOverlaysRequest>(
        [this](const persistence::ListUserExerciseOverlaysRequest& req) {
          return on_list_overlays(req);
        });
    reg<persistence::SaveEquipmentSetupProfileRequest>(
        [this](const persistence::SaveEquipmentSetupProfileRequest& req) {
          return on_save_profile(req);
        });
    reg<persistence::ListEquipmentSetupProfilesRequest>(
        [this](const persistence::ListEquipmentSetupProfilesRequest& req) {
          return on_list_profiles(req);
        });
    reg<persistence::UpsertPinnedNoteRequest>(
        [this](const persistence::UpsertPinnedNoteRequest& req) { return on_upsert_note(req); });
    reg<persistence::DismissPinnedNoteRequest>(
        [this](const persistence::DismissPinnedNoteRequest& req) { return on_dismiss_note(req); });
    reg<persistence::ListPinnedNotesRequest>(
        [this](const persistence::ListPinnedNotesRequest& req) { return on_list_notes(req); });
    reg<persistence::SaveProgramRequest>(
        [this](const persistence::SaveProgramRequest& req) { return on_save_program(req); });
    reg<persistence::GetProgramRequest>(
        [this](const persistence::GetProgramRequest& req) { return on_get_program(req); });
    reg<persistence::ListProgramsRequest>(
        [this](const persistence::ListProgramsRequest& req) { return on_list_programs(req); });
    reg<persistence::DeleteProgramRequest>(
        [this](const persistence::DeleteProgramRequest& req) { return on_delete_program(req); });
    reg<persistence::AdvanceMesocyclePhaseRequest>(
        [this](const persistence::AdvanceMesocyclePhaseRequest& req) {
          return on_advance_mesocycle(req);
        });
  }

  std::shared_ptr<ws::Bus> bus_;
  std::shared_ptr<ws::Endpoint> endpoint_;
  std::vector<ws::RegistrationHandle> regs_;

  mutable std::mutex mutex_;
  std::optional<persistence::PersistenceErrorCode> forced_error_ = std::nullopt;
  std::string forced_error_msg_;
  std::map<std::string, core::MuscleGroup> muscle_groups_;
  std::map<std::string, core::MasterExercise> master_exercises_;
  std::map<std::pair<std::string, std::string>, core::UserExerciseOverlay> overlays_;
  std::map<std::pair<std::string, std::string>, core::EquipmentSetupProfile> profiles_;
  std::map<std::pair<std::string, std::string>, core::PinnedNote> notes_;
  std::map<std::pair<std::string, std::string>, core::Program> programs_;
  std::map<std::pair<std::string, std::string>, std::map<std::string, core::Mesocycle>> cycles_;
};

struct EventRecorder {
  explicit EventRecorder(std::shared_ptr<ws::Bus> bus) : bus_(std::move(bus)) {
    auto ep =
        bus_->create_endpoint(ws::EndpointConfig{.name = "event_observer", .queue_capacity = 256});
    REQUIRE(ep.has_value());
    endpoint_ = std::move(*ep);

    subscribe<MasterCatalogSeeded>(seeded);
    subscribe<MasterExerciseAppended>(master_appended);
    subscribe<UserOverlayUpdated>(overlay_updated);
    subscribe<EquipmentProfileSaved>(profile_saved);
    subscribe<PinnedNoteUpdated>(note_updated);
    subscribe<ProgramUpdated>(program_updated);
    subscribe<MesocyclePhaseAdvanced>(mesocycle_advanced);
    subscribe<ProgramDeleted>(program_deleted);
    subscribe<CatalogValidationFailed>(validation_failed);
  }

  ~EventRecorder() {
    for (auto& sub : subs_) {
      sub.unsubscribe();
    }
    subs_.clear();
    if (endpoint_ != nullptr && !endpoint_->stopped()) {
      [[maybe_unused]] const auto drained = endpoint_->stop_and_drain();
    }
  }

  void drain() {
    if (endpoint_ != nullptr) {
      [[maybe_unused]] const auto count = endpoint_->drain();
    }
  }

  std::vector<MasterCatalogSeeded> seeded;
  std::vector<MasterExerciseAppended> master_appended;
  std::vector<UserOverlayUpdated> overlay_updated;
  std::vector<EquipmentProfileSaved> profile_saved;
  std::vector<PinnedNoteUpdated> note_updated;
  std::vector<ProgramUpdated> program_updated;
  std::vector<MesocyclePhaseAdvanced> mesocycle_advanced;
  std::vector<ProgramDeleted> program_deleted;
  std::vector<CatalogValidationFailed> validation_failed;

 private:
  template <typename EventT>
  void subscribe(std::vector<EventT>& target) {
    auto s =
        bus_->subscribe<EventT>(endpoint_, [&target](const EventT& ev) { target.push_back(ev); });
    REQUIRE(s.has_value());
    subs_.push_back(std::move(*s));
  }

  std::shared_ptr<ws::Bus> bus_;
  std::shared_ptr<ws::Endpoint> endpoint_;
  std::vector<ws::RegistrationHandle> subs_;
};

[[nodiscard]] core::UserExerciseOverlay make_overlay(
    std::string exercise_ref_id, std::string user_id,
    std::optional<std::string> master_exercise_id = std::nullopt, bool is_custom = false,
    std::optional<std::string> custom_name = std::nullopt,
    std::optional<std::string> custom_primary_muscle_id = std::nullopt,
    std::vector<core::SecondaryMuscleWeight> custom_secondary_muscles = {},
    std::optional<bool> is_benchmark_eligible_override = std::nullopt, bool is_archived = false,
    core::TimestampMs updated_at_epoch_ms = 1700002000000LL) {
  return core::UserExerciseOverlay{
      .exercise_ref_id = std::move(exercise_ref_id),
      .user_id = std::move(user_id),
      .master_exercise_id = std::move(master_exercise_id),
      .is_custom = is_custom,
      .custom_name = std::move(custom_name),
      .custom_primary_muscle_id = std::move(custom_primary_muscle_id),
      .custom_secondary_muscles = std::move(custom_secondary_muscles),
      .is_benchmark_eligible_override = is_benchmark_eligible_override,
      .is_archived = is_archived,
      .updated_at_epoch_ms = updated_at_epoch_ms,
      .version = 0,
  };
}

[[nodiscard]] core::EquipmentSetupAttributes make_attrs(
    std::optional<double> bench_angle_deg = std::nullopt,
    std::optional<std::string> j_hook_height = std::nullopt,
    std::optional<std::string> safety_pin_slot = std::nullopt) {
  return core::EquipmentSetupAttributes{
      .bench_angle_deg = bench_angle_deg,
      .j_hook_height = std::move(j_hook_height),
      .safety_pin_slot = std::move(safety_pin_slot),
      .cable_pulley_height = std::nullopt,
      .seat_slot = std::nullopt,
      .attachment = std::nullopt,
      .grip_width = std::nullopt,
      .custom_kv = {},
  };
}

[[nodiscard]] core::EquipmentSetupProfile make_profile(
    std::string id, std::string user_id, std::string exercise_ref_id, std::string profile_name,
    bool is_default, double load_increment_kg,
    core::EquipmentSetupAttributes attributes = make_attrs()) {
  return core::EquipmentSetupProfile{
      .id = std::move(id),
      .user_id = std::move(user_id),
      .exercise_ref_id = std::move(exercise_ref_id),
      .profile_name = std::move(profile_name),
      .is_default = is_default,
      .attributes = std::move(attributes),
      .load_increment_kg = load_increment_kg,
      .updated_at_epoch_ms = 1700002000000LL,
      .version = 0,
  };
}

[[nodiscard]] core::PinnedNote make_note(
    std::string id, std::string user_id, std::string exercise_ref_id, std::string content,
    core::PinnedNoteStatus status = core::PinnedNoteStatus::kUnspecified,
    core::TimestampMs updated_at_epoch_ms = 1700003000000LL) {
  return core::PinnedNote{
      .id = std::move(id),
      .user_id = std::move(user_id),
      .exercise_ref_id = std::move(exercise_ref_id),
      .program_id = std::nullopt,
      .content = std::move(content),
      .status = status,
      .updated_at_epoch_ms = updated_at_epoch_ms,
      .version = 0,
  };
}

[[nodiscard]] core::ProgramExerciseSlot make_slot(
    std::string id, std::string split_day_id, std::int32_t order_index, std::string exercise_ref_id,
    std::int32_t target_sets, bool is_benchmark = false,
    std::optional<double> starting_weight_kg = 80.0,
    std::optional<std::string> equipment_profile_id = std::nullopt,
    core::ExerciseStructuralType structural_type = core::ExerciseStructuralType::kStandard,
    core::IntensifierType default_intensifier = core::IntensifierType::kNone,
    std::optional<std::string> superset_group_id = std::nullopt) {
  return core::ProgramExerciseSlot{
      .id = std::move(id),
      .split_day_id = std::move(split_day_id),
      .order_index = order_index,
      .exercise_ref_id = std::move(exercise_ref_id),
      .equipment_profile_id = std::move(equipment_profile_id),
      .structural_type = structural_type,
      .superset_group_id = std::move(superset_group_id),
      .is_benchmark = is_benchmark,
      .planned_warmups = {},
      .target_sets = target_sets,
      .target_rep_spec = core::TargetRepSpec::from_rep_range(6, 10),
      .starting_weight_kg = starting_weight_kg,
      .weight_unit = core::WeightUnit::kKg,
      .default_intensifier = default_intensifier,
      .program_comments = {},
  };
}

[[nodiscard]] core::Program make_sample_program(std::string user_id = "user-a",
                                                std::string program_id = "prog-1") {
  core::WorkoutSplitDay day1{
      .id = "day-upper-a",
      .program_id = program_id,
      .day_index = 0,
      .name = "Upper A",
      .target_muscle_group_ids = {"chest", "lats", "triceps"},
      .slots =
          {
              make_slot("slot-bench-1", "day-upper-a", 0, "ex-barbell-bench-press", 4, true, 100.0),
              make_slot("slot-row-1", "day-upper-a", 1, "ex-barbell-bent-over-row", 4, false, 80.0),
          },
  };
  core::WorkoutSplitDay day2{
      .id = "day-upper-b",
      .program_id = program_id,
      .day_index = 1,
      .name = "Upper B",
      .target_muscle_group_ids = {"chest", "quads"},
      .slots =
          {
              make_slot("slot-incline-1", "day-upper-b", 0, "ex-incline-dumbbell-press", 4, false,
                        32.5),
              make_slot("slot-squat-1", "day-upper-b", 1, "ex-barbell-back-squat", 4, true, 120.0),
          },
  };
  core::Mesocycle meso{
      .id = "meso-1",
      .program_id = program_id,
      .user_id = user_id,
      .cycle_number = 1,
      .current_phase = core::MesocyclePhase::kInitial,
      .phase_week_plan =
          core::PhaseWeekPlan{
              .initial_weeks = 2,
              .intense_weeks = 3,
              .deload_weeks = 1,
              .benchmark_weeks = 1,
          },
      .start_date_epoch_ms = 1700000000000LL,
      .end_date_epoch_ms = std::nullopt,
      .benchmark_discontinuous = false,
  };
  return core::Program{
      .id = std::move(program_id),
      .user_id = std::move(user_id),
      .name = "Hypertrophy Anchor Split",
      .goal = "Balanced hypertrophy with benchmark tracking",
      .status = core::ProgramStatus::kActive,
      .history_window_x = 4,
      .created_at_epoch_ms = 1700000000000LL,
      .updated_at_epoch_ms = 1700000000000LL,
      .split_days = {std::move(day1), std::move(day2)},
      .active_mesocycle = std::move(meso),
  };
}

[[nodiscard]] const core::MuscleGroupBalanceState* find_balance(
    const std::vector<core::MuscleGroupBalanceState>& states, std::string_view muscle_id) {
  for (const auto& state : states) {
    if (state.muscle_group_id == muscle_id) {
      return &state;
    }
  }
  return nullptr;
}

struct TestHarness {
  std::shared_ptr<ws::Bus> bus = std::make_shared<ws::Bus>();
  FakePersistenceBus persistence{bus};
  EventRecorder events{bus};
  CatalogProgramSystem catalog;

  explicit TestHarness(CatalogProgramOptions options =
                           CatalogProgramOptions{
                               .seed_file_path = resolve_seed_file_path(),
                               .seed_on_start = true,
                               .bus_request_timeout_ms = 2000,
                           })
      : catalog(bus, std::move(options)) {
    persistence.start();
    auto started = catalog.start();
    REQUIRE(started.has_value());
    REQUIRE(catalog.health().status == HealthStatus::Healthy);
  }

  ~TestHarness() {
    [[maybe_unused]] const auto stopped = catalog.stop();
    persistence.stop();
  }
};

[[nodiscard]] std::string verify_seed_boot_and_restart() {
  auto bus = std::make_shared<ws::Bus>();
  FakePersistenceBus persistence(bus);
  persistence.start();
  EventRecorder events(bus);

  const CatalogProgramOptions opts{
      .seed_file_path = resolve_seed_file_path(),
      .seed_on_start = true,
      .bus_request_timeout_ms = 2000,
  };

  {
    CatalogProgramSystem sys(bus, opts);
    if (sys.name() != "catalog_program" || sys.health().status != HealthStatus::Stopped) {
      return "unexpected initial catalog_program state";
    }
    if (!sys.start().has_value() || sys.health().status != HealthStatus::Healthy) {
      return "first boot start failed";
    }
    events.drain();
    if (events.seeded.size() != 1 || events.seeded[0].muscle_groups_inserted != 14 ||
        events.seeded[0].muscle_groups_total != 14 || events.seeded[0].exercises_inserted != 32 ||
        events.seeded[0].exercises_skipped != 0 || events.seeded[0].exercises_total != 32) {
      return "unexpected first boot MasterCatalogSeeded counts";
    }
    const auto mg_reply = must_request<ListMuscleGroupsReply>(*bus, ListMuscleGroupsRequest{});
    if (!mg_reply.ok || mg_reply.muscle_groups.size() != 14) {
      return "ListMuscleGroups returned unexpected size";
    }
    const auto seeded_exercises = persistence.master_exercises_snapshot();
    if (seeded_exercises.size() != 32) {
      return "unexpected seeded master exercise count";
    }
    for (const auto& ex : seeded_exercises) {
      if (!core::validate_master_exercise(ex).has_value()) {
        return "seeded exercise failed lift_core validation: " + ex.id;
      }
    }
    if (!sys.stop().has_value() || sys.health().status != HealthStatus::Stopped) {
      return "first boot stop failed";
    }
  }

  {
    CatalogProgramSystem sys2(bus, opts);
    if (!sys2.start().has_value()) {
      return "second boot start failed";
    }
    events.drain();
    if (events.seeded.size() != 2 || events.seeded[1].muscle_groups_inserted != 0 ||
        events.seeded[1].muscle_groups_total != 14 || events.seeded[1].exercises_inserted != 0 ||
        events.seeded[1].exercises_skipped != 32 || events.seeded[1].exercises_total != 32) {
      return "second boot seeding was not idempotent";
    }
    if (!sys2.stop().has_value()) {
      return "second boot stop failed";
    }
  }
  return {};
}

[[nodiscard]] std::string verify_mesocycle_phase_loop(TestHarness& h) {
  const std::vector<core::MesocyclePhase> transitions = {
      core::MesocyclePhase::kIntense,
      core::MesocyclePhase::kDeload,
      core::MesocyclePhase::kBenchmark,
      core::MesocyclePhase::kInitial,
  };
  core::TimestampMs ts = 1700004001000LL;
  for (const auto next : transitions) {
    const auto adv = must_request<AdvanceMesocyclePhaseReply>(*h.bus, AdvanceMesocyclePhaseRequest{
                                                                          .user_id = "user-a",
                                                                          .program_id = "prog-meso",
                                                                          .mesocycle_id = "meso-1",
                                                                          .next_phase = next,
                                                                          .updated_at_epoch_ms = ts,
                                                                      });
    if (!adv.ok || !adv.mesocycle.has_value() || adv.mesocycle->current_phase != next) {
      return "mesocycle phase transition failed";
    }
    const bool new_cycle = next == core::MesocyclePhase::kInitial;
    if ((adv.mesocycle->id == "meso-1") == new_cycle ||
        adv.mesocycle->cycle_number != (new_cycle ? 2 : 1)) {
      return "unexpected mesocycle identity after advance";
    }
    ts += 1000;
  }
  h.events.drain();
  if (h.events.mesocycle_advanced.size() != 4 ||
      h.events.mesocycle_advanced[0].previous_phase != core::MesocyclePhase::kInitial ||
      h.events.mesocycle_advanced[0].next_phase != core::MesocyclePhase::kIntense ||
      h.events.mesocycle_advanced[3].previous_phase != core::MesocyclePhase::kBenchmark ||
      h.events.mesocycle_advanced[3].next_phase != core::MesocyclePhase::kInitial) {
    return "unexpected MesocyclePhaseAdvanced event sequence";
  }
  return {};
}

}  // namespace

TEST_CASE("CatalogProgramSystem seeds master catalog on start and validates every seed entry",
          "[catalog_program][seed]") {
  CHECK(verify_seed_boot_and_restart().empty());
}

TEST_CASE("CatalogProgramSystem AppendMasterExercise validates and enforces append-only semantics",
          "[catalog_program][master_exercise]") {
  TestHarness h;
  h.events.drain();

  const core::MasterExercise new_ex{
      .id = "ex-pendulum-squat",
      .canonical_name = "Pendulum Squat",
      .movement_pattern = core::MovementPattern::kSquat,
      .equipment_category = core::EquipmentCategory::kMachine,
      .primary_muscle_group_id = "quads",
      .secondary_muscles = {core::SecondaryMuscleWeight{.muscle_group_id = "glutes",
                                                        .volume_weight = 0.5}},
      .is_benchmark_eligible = true,
      .biomechanical_profile = "arc_path_deep_knee_flexion",
      .created_at_epoch_ms = 1700001000000LL,
  };

  // Valid append.
  const auto ok_reply = must_request<AppendMasterExerciseReply>(
      *h.bus, AppendMasterExerciseRequest{.exercise = new_ex});
  REQUIRE(ok_reply.ok);
  CHECK(require_present(ok_reply.exercise) == new_ex);
  h.events.drain();
  REQUIRE(h.events.master_appended.size() == 1);
  CHECK(h.events.master_appended[0].exercise_id == "ex-pendulum-squat");

  // Identical duplicate -> kAlreadyExists.
  const auto dup_reply = must_request<AppendMasterExerciseReply>(
      *h.bus, AppendMasterExerciseRequest{.exercise = new_ex});
  CHECK(!dup_reply.ok);
  CHECK(dup_reply.error_code == CatalogErrorCode::kAlreadyExists);
  CHECK(!dup_reply.field_errors.empty());

  // Conflicting edit on existing ID -> kImmutableViolation.
  core::MasterExercise modified = new_ex;
  modified.canonical_name = "Mutated Pendulum Squat";
  const auto imm_reply = must_request<AppendMasterExerciseReply>(
      *h.bus, AppendMasterExerciseRequest{.exercise = modified});
  CHECK(!imm_reply.ok);
  CHECK(imm_reply.error_code == CatalogErrorCode::kImmutableViolation);
  CHECK(!imm_reply.field_errors.empty());

  // Invalid domain field (unknown muscle group) -> kValidationFailed.
  core::MasterExercise bad_muscle = new_ex;
  bad_muscle.id = "ex-bad-muscle";
  bad_muscle.primary_muscle_group_id = "nonexistent_muscle";
  const auto bad_muscle_reply = must_request<AppendMasterExerciseReply>(
      *h.bus, AppendMasterExerciseRequest{.exercise = bad_muscle});
  CHECK(!bad_muscle_reply.ok);
  CHECK(bad_muscle_reply.error_code == CatalogErrorCode::kValidationFailed);
  REQUIRE(!bad_muscle_reply.field_errors.empty());
  CHECK(bad_muscle_reply.field_errors[0].field_path == "master_exercise.primary_muscle_group_id");

  // Invalid domain invariant (secondary duplicates primary) -> kValidationFailed.
  core::MasterExercise dup_sec = new_ex;
  dup_sec.id = "ex-dup-secondary";
  dup_sec.secondary_muscles = {
      core::SecondaryMuscleWeight{.muscle_group_id = "quads", .volume_weight = 0.5}};
  const auto dup_sec_reply = must_request<AppendMasterExerciseReply>(
      *h.bus, AppendMasterExerciseRequest{.exercise = dup_sec});
  CHECK(!dup_sec_reply.ok);
  CHECK(dup_sec_reply.error_code == CatalogErrorCode::kValidationFailed);

  h.events.drain();
  CHECK(h.events.validation_failed.size() >= 3);
}

TEST_CASE(
    "CatalogProgramSystem UpsertUserExerciseOverlay handles overrides, custom, and validation",
    "[catalog_program][overlay]") {
  TestHarness h;

  // Archive a master exercise.
  const auto archive_reply = must_request<UpsertUserExerciseOverlayReply>(
      *h.bus,
      UpsertUserExerciseOverlayRequest{
          .overlay = make_overlay("ex-cable-chest-fly", "user-a", "ex-cable-chest-fly", false,
                                  std::nullopt, std::nullopt, {}, std::nullopt, true),
      });
  REQUIRE(archive_reply.ok);
  CHECK(require_present(archive_reply.overlay).is_archived);

  // Custom rename & muscle/benchmark override on master exercise.
  const auto override_reply = must_request<UpsertUserExerciseOverlayReply>(
      *h.bus,
      UpsertUserExerciseOverlayRequest{
          .overlay = make_overlay(
              "ex-barbell-bench-press", "user-a", "ex-barbell-bench-press", false,
              "Competition Pause Bench", "chest",
              {core::SecondaryMuscleWeight{.muscle_group_id = "triceps", .volume_weight = 0.5}},
              true, false, 1700002000100LL),
      });
  REQUIRE(override_reply.ok);
  CHECK(require_present(override_reply.overlay).custom_name == "Competition Pause Bench");

  // Custom user exercise.
  const auto custom_reply = must_request<UpsertUserExerciseOverlayReply>(
      *h.bus,
      UpsertUserExerciseOverlayRequest{
          .overlay = make_overlay(
              "custom-belt-squat", "user-a", std::nullopt, true, "Pit Shark Belt Squat", "quads",
              {core::SecondaryMuscleWeight{.muscle_group_id = "glutes", .volume_weight = 0.5}},
              true, false, 1700002000200LL),
      });
  REQUIRE(custom_reply.ok);
  CHECK(require_present(custom_reply.overlay).is_custom);

  // Invalid reference: non-custom overlay pointing to missing master exercise.
  const auto missing_master_reply = must_request<UpsertUserExerciseOverlayReply>(
      *h.bus, UpsertUserExerciseOverlayRequest{
                  .overlay = make_overlay("ex-ghost", "user-a", "ex-does-not-exist", false),
              });
  CHECK(!missing_master_reply.ok);
  CHECK(missing_master_reply.error_code == CatalogErrorCode::kNotFound);
  CHECK(!missing_master_reply.field_errors.empty());

  // Invalid custom exercise missing custom_name and custom_primary_muscle_id.
  const auto bad_custom_reply = must_request<UpsertUserExerciseOverlayReply>(
      *h.bus, UpsertUserExerciseOverlayRequest{
                  .overlay = make_overlay("custom-incomplete", "user-a", std::nullopt, true),
              });
  CHECK(!bad_custom_reply.ok);
  CHECK(bad_custom_reply.error_code == CatalogErrorCode::kValidationFailed);
  CHECK(bad_custom_reply.field_errors.size() >= 2);

  // Invalid secondary weight (> 1.0).
  const auto bad_weight_reply = must_request<UpsertUserExerciseOverlayReply>(
      *h.bus,
      UpsertUserExerciseOverlayRequest{
          .overlay = make_overlay(
              "custom-bad-weight", "user-a", std::nullopt, true, "Weird Curl", "biceps",
              {core::SecondaryMuscleWeight{.muscle_group_id = "forearms", .volume_weight = 1.5}}),
      });
  CHECK(!bad_weight_reply.ok);
  CHECK(bad_weight_reply.error_code == CatalogErrorCode::kValidationFailed);

  h.events.drain();
  CHECK(h.events.overlay_updated.size() == 3);
  CHECK(h.events.validation_failed.size() >= 3);
}

TEST_CASE("CatalogProgramSystem SaveEquipmentSetupProfile and default profile auto-population",
          "[catalog_program][equipment_profile]") {
  TestHarness h;

  // Reject invalid load_increment_kg <= 0.
  const auto bad_inc = must_request<SaveEquipmentSetupProfileReply>(
      *h.bus, SaveEquipmentSetupProfileRequest{
                  .profile = make_profile("prof-bad", "user-a", "ex-barbell-bench-press",
                                          "Bad Increment", true, 0.0),
              });
  CHECK(!bad_inc.ok);
  CHECK(bad_inc.error_code == CatalogErrorCode::kValidationFailed);
  REQUIRE(!bad_inc.field_errors.empty());
  CHECK(bad_inc.field_errors[0].field_path == "equipment_setup_profile.load_increment_kg");

  // Reject out-of-range bench angle.
  const auto bad_angle = must_request<SaveEquipmentSetupProfileReply>(
      *h.bus, SaveEquipmentSetupProfileRequest{
                  .profile = make_profile("prof-bad-angle", "user-a", "ex-barbell-bench-press",
                                          "Vertical?", false, 2.5, make_attrs(120.0)),
              });
  CHECK(!bad_angle.ok);
  CHECK(bad_angle.error_code == CatalogErrorCode::kValidationFailed);

  // Save valid default profile for bench press and non-default secondary profile.
  const auto default_bench = must_request<SaveEquipmentSetupProfileReply>(
      *h.bus, SaveEquipmentSetupProfileRequest{
                  .profile = make_profile("prof-bench-default", "user-a", "ex-barbell-bench-press",
                                          "Power Rack 1", true, 2.5, make_attrs(0.0, "11", "6")),
              });
  REQUIRE(default_bench.ok);

  const auto alt_bench = must_request<SaveEquipmentSetupProfileReply>(
      *h.bus, SaveEquipmentSetupProfileRequest{
                  .profile = make_profile("prof-bench-alt", "user-a", "ex-barbell-bench-press",
                                          "Combo Rack", false, 1.25),
              });
  REQUIRE(alt_bench.ok);

  // Save a profile belonging to another user and another exercise for mismatch tests.
  REQUIRE(must_request<SaveEquipmentSetupProfileReply>(
              *h.bus,
              SaveEquipmentSetupProfileRequest{
                  .profile = make_profile("prof-other-user", "user-b", "ex-barbell-bench-press",
                                          "Other User Rack", true, 2.5),
              })
              .ok);

  REQUIRE(must_request<SaveEquipmentSetupProfileReply>(
              *h.bus,
              SaveEquipmentSetupProfileRequest{
                  .profile = make_profile("prof-squat-only", "user-a", "ex-barbell-back-squat",
                                          "Squat Rack", false, 2.5),
              })
              .ok);

  // Auto-populate default profile when slot.equipment_profile_id == std::nullopt,
  // and preserve explicit profile when provided.
  core::Program prog = make_sample_program("user-a", "prog-auto-prof");
  prog.split_days[0].slots[0].equipment_profile_id = std::nullopt;       // ex-barbell-bench-press
  prog.split_days[1].slots[1].equipment_profile_id = "prof-squat-only";  // explicit

  const auto created = must_request<CreateOrUpdateProgramReply>(
      *h.bus, CreateOrUpdateProgramRequest{.program = prog});
  REQUIRE(created.ok);
  const auto& saved_prog = require_present(created.program);
  CHECK(saved_prog.split_days[0].slots[0].equipment_profile_id == "prof-bench-default");
  CHECK(saved_prog.split_days[0].slots[1].equipment_profile_id == std::nullopt);
  CHECK(saved_prog.split_days[1].slots[1].equipment_profile_id == "prof-squat-only");

  // Reject explicit profile belonging to another user.
  core::Program foreign_prof = make_sample_program("user-a", "prog-foreign-prof");
  foreign_prof.split_days[0].slots[0].equipment_profile_id = "prof-other-user";
  const auto foreign_reply = must_request<CreateOrUpdateProgramReply>(
      *h.bus, CreateOrUpdateProgramRequest{.program = foreign_prof});
  CHECK(!foreign_reply.ok);
  CHECK(foreign_reply.error_code == CatalogErrorCode::kValidationFailed);
  REQUIRE(!foreign_reply.field_errors.empty());
  CHECK(foreign_reply.field_errors[0].code == "equipment_profile_not_found");

  // Reject explicit profile belonging to a different exercise.
  core::Program mismatch_prof = foreign_prof;
  mismatch_prof.split_days[0].slots[0].equipment_profile_id = "prof-squat-only";
  const auto mismatch_reply = must_request<CreateOrUpdateProgramReply>(
      *h.bus, CreateOrUpdateProgramRequest{.program = mismatch_prof});
  CHECK(!mismatch_reply.ok);
  CHECK(mismatch_reply.error_code == CatalogErrorCode::kValidationFailed);
  REQUIRE(!mismatch_reply.field_errors.empty());
  CHECK(mismatch_reply.field_errors[0].code == "equipment_profile_mismatch");

  h.events.drain();
  CHECK(h.events.profile_saved.size() == 4);
}

TEST_CASE("CatalogProgramSystem UpsertPinnedNote and DismissPinnedNote lifecycle",
          "[catalog_program][pinned_notes]") {
  TestHarness h;

  // Reject empty content.
  const auto empty_reply = must_request<UpsertPinnedNoteReply>(
      *h.bus, UpsertPinnedNoteRequest{
                  .note = make_note("note-empty", "user-a", "ex-barbell-bench-press", "   "),
              });
  CHECK(!empty_reply.ok);
  CHECK(empty_reply.error_code == CatalogErrorCode::kValidationFailed);
  REQUIRE(!empty_reply.field_errors.empty());
  CHECK(empty_reply.field_errors[0].field_path == "pinned_note.content");

  // Upsert with kUnspecified status normalizes to kActive.
  const auto upsert_reply = must_request<UpsertPinnedNoteReply>(
      *h.bus, UpsertPinnedNoteRequest{
                  .note = make_note("note-1", "user-a", "ex-barbell-bench-press",
                                    "Retract scapulae and touch mid-sternum",
                                    core::PinnedNoteStatus::kUnspecified, 1700003000000LL),
              });
  REQUIRE(upsert_reply.ok);
  CHECK(require_present(upsert_reply.note).status == core::PinnedNoteStatus::kActive);

  // Dismiss note -> transitions to kDismissed.
  const auto dismiss_reply =
      must_request<DismissPinnedNoteReply>(*h.bus, DismissPinnedNoteRequest{
                                                       .user_id = "user-a",
                                                       .note_id = "note-1",
                                                       .updated_at_epoch_ms = 1700003005000LL,
                                                   });
  REQUIRE(dismiss_reply.ok);
  CHECK(require_present(dismiss_reply.note).status == core::PinnedNoteStatus::kDismissed);

  h.events.drain();
  REQUIRE(h.events.note_updated.size() == 2);
  CHECK(h.events.note_updated[0].status == core::PinnedNoteStatus::kActive);
  CHECK(h.events.note_updated[1].status == core::PinnedNoteStatus::kDismissed);
}

TEST_CASE("CatalogProgramSystem Program balance, starting_weight_kg, and benchmark eligibility",
          "[catalog_program][program][balance][benchmark]") {
  TestHarness h;

  // Create a valid multi-day program and verify planned balance (1.0 primary + 0.5 secondary).
  // Day 1: Bench (4 sets: chest=4, triceps=2, front_delts=2)
  //      + Barbell Row (4 sets: upper_back=4, lats=2, biceps=2, rear_delts=2)
  // Day 2: Incline DB Press (4 sets: chest=4, front_delts=2, triceps=2)
  //      + Back Squat (4 sets: quads=4, glutes=2)
  core::Program prog = make_sample_program("user-a", "prog-balance");
  prog.split_days[0].slots[0].starting_weight_kg = 100.0;         // positive
  prog.split_days[0].slots[1].starting_weight_kg = std::nullopt;  // optional omitted
  prog.split_days[1].slots[0].starting_weight_kg = 0.0;           // zero allowed (e.g. bodyweight)

  const auto preview_reply = must_request<PreviewProgramBalanceReply>(
      *h.bus, PreviewProgramBalanceRequest{.program = prog});
  REQUIRE(preview_reply.ok);

  const auto create_reply = must_request<CreateOrUpdateProgramReply>(
      *h.bus, CreateOrUpdateProgramRequest{.program = prog});
  REQUIRE(create_reply.ok);
  CHECK(create_reply.planned_balance == preview_reply.planned_balance);

  const auto* chest = find_balance(create_reply.planned_balance, "chest");
  const auto* triceps = find_balance(create_reply.planned_balance, "triceps");
  const auto* front_delts = find_balance(create_reply.planned_balance, "front_delts");
  const auto* quads = find_balance(create_reply.planned_balance, "quads");
  const auto* glutes = find_balance(create_reply.planned_balance, "glutes");
  REQUIRE(chest != nullptr);
  REQUIRE(triceps != nullptr);
  REQUIRE(front_delts != nullptr);
  REQUIRE(quads != nullptr);
  REQUIRE(glutes != nullptr);
  CHECK(chest->rolling_7d_effective_sets == Catch::Approx(8.0));
  CHECK(chest->rolling_7d_sessions == 2);
  CHECK(chest->days_since_last_hit == core::kNeverHitDays);
  CHECK(triceps->rolling_7d_effective_sets == Catch::Approx(4.0));
  CHECK(triceps->rolling_7d_sessions == 2);
  CHECK(front_delts->rolling_7d_effective_sets == Catch::Approx(4.0));
  CHECK(quads->rolling_7d_effective_sets == Catch::Approx(4.0));
  CHECK(glutes->rolling_7d_effective_sets == Catch::Approx(2.0));

  // GetProgram returns persisted program and identical planned balance.
  const auto get_reply = must_request<GetProgramReply>(
      *h.bus, GetProgramRequest{.user_id = "user-a", .program_id = "prog-balance"});
  REQUIRE(get_reply.ok);
  CHECK(require_present(get_reply.program).id == "prog-balance");
  CHECK(get_reply.planned_balance == create_reply.planned_balance);

  // ListPrograms returns the program for user-a and empty for user-b.
  const auto list_a = must_request<ListProgramsReply>(
      *h.bus, ListProgramsRequest{.user_id = "user-a", .include_archived = false});
  REQUIRE(list_a.ok);
  REQUIRE(list_a.programs.size() == 1);
  const auto list_b = must_request<ListProgramsReply>(
      *h.bus, ListProgramsRequest{.user_id = "user-b", .include_archived = false});
  REQUIRE(list_b.ok);
  CHECK(list_b.programs.empty());

  // Negative starting_weight_kg rejected.
  core::Program neg_weight = prog;
  neg_weight.split_days[0].slots[0].starting_weight_kg = -2.5;
  const auto neg_reply = must_request<CreateOrUpdateProgramReply>(
      *h.bus, CreateOrUpdateProgramRequest{.program = neg_weight});
  CHECK(!neg_reply.ok);
  CHECK(neg_reply.error_code == CatalogErrorCode::kValidationFailed);

  // Benchmark rejection #1: ineligible exercise (ex-cable-chest-fly has
  // is_benchmark_eligible=false).
  core::Program bad_ex_bench = prog;
  bad_ex_bench.split_days[0].slots[0].exercise_ref_id = "ex-cable-chest-fly";
  bad_ex_bench.split_days[0].slots[0].is_benchmark = true;
  const auto bad_ex_reply = must_request<CreateOrUpdateProgramReply>(
      *h.bus, CreateOrUpdateProgramRequest{.program = bad_ex_bench});
  CHECK(!bad_ex_reply.ok);
  CHECK(bad_ex_reply.error_code == CatalogErrorCode::kBenchmarkEligibilityViolation);
  CHECK(!bad_ex_reply.field_errors.empty());

  // Benchmark rejection #2: kMyorepMatch structural type.
  core::Program myorep_bench = prog;
  myorep_bench.split_days[0].slots[0].structural_type = core::ExerciseStructuralType::kMyorepMatch;
  myorep_bench.split_days[0].slots[0].is_benchmark = true;
  const auto myorep_reply = must_request<CreateOrUpdateProgramReply>(
      *h.bus, CreateOrUpdateProgramRequest{.program = myorep_bench});
  CHECK(!myorep_reply.ok);
  CHECK(myorep_reply.error_code == CatalogErrorCode::kBenchmarkEligibilityViolation);
  CHECK(!myorep_reply.field_errors.empty());

  // Benchmark rejection #3: kGiantSet structural type.
  core::Program giant_bench = prog;
  giant_bench.split_days[0].slots[0].structural_type = core::ExerciseStructuralType::kGiantSet;
  giant_bench.split_days[0].slots[0].is_benchmark = true;
  const auto giant_reply = must_request<CreateOrUpdateProgramReply>(
      *h.bus, CreateOrUpdateProgramRequest{.program = giant_bench});
  CHECK(!giant_reply.ok);
  CHECK(giant_reply.error_code == CatalogErrorCode::kBenchmarkEligibilityViolation);

  // Benchmark rejection #4: kSuperset structural type.
  core::Program superset_bench = prog;
  superset_bench.split_days[0].slots[0].structural_type = core::ExerciseStructuralType::kSuperset;
  superset_bench.split_days[0].slots[0].superset_group_id = "ss-1";
  superset_bench.split_days[0].slots[0].is_benchmark = true;
  const auto superset_reply = must_request<CreateOrUpdateProgramReply>(
      *h.bus, CreateOrUpdateProgramRequest{.program = superset_bench});
  CHECK(!superset_reply.ok);
  CHECK(superset_reply.error_code == CatalogErrorCode::kBenchmarkEligibilityViolation);

  // Benchmark rejection #5: default_intensifier != kNone (kDropset).
  core::Program dropset_bench = prog;
  dropset_bench.split_days[0].slots[0].default_intensifier = core::IntensifierType::kDropset;
  dropset_bench.split_days[0].slots[0].is_benchmark = true;
  const auto dropset_reply = must_request<CreateOrUpdateProgramReply>(
      *h.bus, CreateOrUpdateProgramRequest{.program = dropset_bench});
  CHECK(!dropset_reply.ok);
  CHECK(dropset_reply.error_code == CatalogErrorCode::kBenchmarkEligibilityViolation);
  CHECK(!dropset_reply.field_errors.empty());

  // Overlay override: overriding benchmark eligibility to false rejects benchmark on bench press.
  REQUIRE(
      must_request<UpsertUserExerciseOverlayReply>(
          *h.bus,
          UpsertUserExerciseOverlayRequest{
              .overlay = make_overlay("ex-barbell-bench-press", "user-a", "ex-barbell-bench-press",
                                      false, std::nullopt, std::nullopt, {}, false),
          })
          .ok);
  const auto overridden_bench_reply = must_request<CreateOrUpdateProgramReply>(
      *h.bus, CreateOrUpdateProgramRequest{.program = prog});
  CHECK(!overridden_bench_reply.ok);
  CHECK(overridden_bench_reply.error_code == CatalogErrorCode::kBenchmarkEligibilityViolation);

  h.events.drain();
  CHECK(h.events.program_updated.size() == 1);
  CHECK(h.events.validation_failed.size() >= 7);
}

TEST_CASE("CatalogProgramSystem AdvanceMesocyclePhase enforces canonical phase loop",
          "[catalog_program][mesocycle]") {
  TestHarness h;

  const core::Program prog = make_sample_program("user-a", "prog-meso");
  REQUIRE(must_request<CreateOrUpdateProgramReply>(*h.bus,
                                                   CreateOrUpdateProgramRequest{.program = prog})
              .ok);

  // Invalid skip: kInitial -> kDeload rejected.
  const auto skip_reply = must_request<AdvanceMesocyclePhaseReply>(
      *h.bus, AdvanceMesocyclePhaseRequest{
                  .user_id = "user-a",
                  .program_id = "prog-meso",
                  .mesocycle_id = "meso-1",
                  .next_phase = core::MesocyclePhase::kDeload,
                  .updated_at_epoch_ms = 1700004000000LL,
              });
  CHECK(!skip_reply.ok);
  CHECK(skip_reply.error_code == CatalogErrorCode::kValidationFailed);
  REQUIRE(!skip_reply.field_errors.empty());
  CHECK(skip_reply.field_errors[0].code == "invalid_phase_transition");

  // Unspecified next_phase rejected.
  const auto unspec_reply = must_request<AdvanceMesocyclePhaseReply>(
      *h.bus, AdvanceMesocyclePhaseRequest{
                  .user_id = "user-a",
                  .program_id = "prog-meso",
                  .mesocycle_id = "meso-1",
                  .next_phase = core::MesocyclePhase::kUnspecified,
                  .updated_at_epoch_ms = 1700004000001LL,
              });
  CHECK(!unspec_reply.ok);
  CHECK(unspec_reply.error_code == CatalogErrorCode::kValidationFailed);

  // Mismatched mesocycle_id returns kNotFound.
  const auto wrong_id = must_request<AdvanceMesocyclePhaseReply>(
      *h.bus, AdvanceMesocyclePhaseRequest{
                  .user_id = "user-a",
                  .program_id = "prog-meso",
                  .mesocycle_id = "meso-wrong",
                  .next_phase = core::MesocyclePhase::kIntense,
                  .updated_at_epoch_ms = 1700004000002LL,
              });
  CHECK(!wrong_id.ok);
  CHECK(wrong_id.error_code == CatalogErrorCode::kNotFound);

  // Full valid loop: kInitial -> kIntense -> kDeload -> kBenchmark -> kInitial.
  CHECK(verify_mesocycle_phase_loop(h).empty());
}

TEST_CASE("CatalogProgramSystem ListExercises and persistence error/timeout propagation",
          "[catalog_program][list][errors]") {
  TestHarness h;

  // Add archived overlay, active custom overlay, equipment profile, active note, and dismissed
  // note.
  REQUIRE(
      must_request<UpsertUserExerciseOverlayReply>(
          *h.bus,
          UpsertUserExerciseOverlayRequest{
              .overlay = make_overlay("ex-cable-chest-fly", "user-a", "ex-cable-chest-fly", false,
                                      std::nullopt, std::nullopt, {}, std::nullopt, true),
          })
          .ok);
  REQUIRE(must_request<UpsertUserExerciseOverlayReply>(
              *h.bus,
              UpsertUserExerciseOverlayRequest{
                  .overlay = make_overlay("custom-db-squeeze-press", "user-a", std::nullopt, true,
                                          "DB Squeeze Press", "chest"),
              })
              .ok);
  REQUIRE(must_request<SaveEquipmentSetupProfileReply>(
              *h.bus,
              SaveEquipmentSetupProfileRequest{
                  .profile = make_profile("prof-1", "user-a", "ex-barbell-bench-press",
                                          "Main Bench", true, 2.5),
              })
              .ok);
  REQUIRE(
      must_request<UpsertPinnedNoteReply>(
          *h.bus,
          UpsertPinnedNoteRequest{
              .note = make_note("note-active", "user-a", "ex-barbell-bench-press", "Active cue"),
          })
          .ok);
  REQUIRE(
      must_request<UpsertPinnedNoteReply>(
          *h.bus,
          UpsertPinnedNoteRequest{
              .note = make_note("note-dismissed", "user-a", "ex-barbell-bench-press", "Old cue"),
          })
          .ok);
  REQUIRE(must_request<DismissPinnedNoteReply>(*h.bus,
                                               DismissPinnedNoteRequest{
                                                   .user_id = "user-a",
                                                   .note_id = "note-dismissed",
                                                   .updated_at_epoch_ms = 1700005000000LL,
                                               })
              .ok);

  // Filter master exercises by muscle_group_id = "chest" and search_query = "press", excluding
  // archived overlays.
  const auto filtered = must_request<ListExercisesReply>(*h.bus, ListExercisesRequest{
                                                                     .user_id = "user-a",
                                                                     .muscle_group_id = "chest",
                                                                     .include_archived = false,
                                                                     .search_query = "press",
                                                                 });
  REQUIRE(filtered.ok);
  CHECK(filtered.master_exercises.size() == 3);
  CHECK(filtered.overlays.size() == 1);
  CHECK(filtered.overlays[0].exercise_ref_id == "custom-db-squeeze-press");
  CHECK(filtered.equipment_profiles.size() == 1);
  REQUIRE(filtered.pinned_notes.size() == 1);
  CHECK(filtered.pinned_notes[0].id == "note-active");

  // With include_archived = true, both overlays appear.
  const auto with_archived = must_request<ListExercisesReply>(*h.bus, ListExercisesRequest{
                                                                          .user_id = "user-a",
                                                                          .include_archived = true,
                                                                      });
  REQUIRE(with_archived.ok);
  CHECK(with_archived.master_exercises.size() == 32);
  CHECK(with_archived.overlays.size() == 2);

  // Persistence database error propagates cleanly without throwing.
  h.persistence.set_forced_error(persistence::PersistenceErrorCode::kDatabaseError,
                                 "simulated sqlite busy error");
  const auto db_err_reply = must_request<ListMuscleGroupsReply>(*h.bus, ListMuscleGroupsRequest{});
  CHECK(!db_err_reply.ok);
  CHECK(db_err_reply.error_code == CatalogErrorCode::kPersistenceError);
  CHECK(db_err_reply.error_message.find("simulated sqlite busy error") != std::string::npos);

  // Timeout / unavailable persistence handler propagates cleanly without throwing.
  h.persistence.set_forced_error(std::nullopt);
  auto bus2 = std::make_shared<ws::Bus>();
  CatalogProgramSystem no_persist_sys(bus2, CatalogProgramOptions{
                                                .seed_file_path = resolve_seed_file_path(),
                                                .seed_on_start = false,
                                                .bus_request_timeout_ms = 50,
                                            });
  REQUIRE(no_persist_sys.start().has_value());
  const auto timeout_reply = must_request<ListMuscleGroupsReply>(*bus2, ListMuscleGroupsRequest{});
  CHECK(!timeout_reply.ok);
  CHECK(timeout_reply.error_code == CatalogErrorCode::kPersistenceError);
  REQUIRE(no_persist_sys.stop().has_value());
}

namespace {

void must_upsert_overlay(TestHarness& h, const core::UserExerciseOverlay& overlay) {
  REQUIRE(must_request<UpsertUserExerciseOverlayReply>(
              *h.bus, UpsertUserExerciseOverlayRequest{.overlay = overlay})
              .ok);
}

[[nodiscard]] ListExercisesReply must_list(TestHarness& h, std::optional<std::string> muscle,
                                           std::optional<std::string> search,
                                           bool include_archived = false) {
  auto reply = must_request<ListExercisesReply>(
      *h.bus, ListExercisesRequest{.user_id = "user-a",
                                   .muscle_group_id = std::move(muscle),
                                   .include_archived = include_archived,
                                   .search_query = std::move(search)});
  REQUIRE(reply.ok);
  return reply;
}

[[nodiscard]] bool has_master(const ListExercisesReply& reply, std::string_view id) {
  return std::ranges::any_of(reply.master_exercises, [id](const auto& ex) { return ex.id == id; });
}

// "field_path code" of a save rejected by validation, else empty.
[[nodiscard]] std::string save_rejection(ws::Bus& bus, const core::Program& program) {
  const auto reply = must_request<CreateOrUpdateProgramReply>(
      bus, CreateOrUpdateProgramRequest{.program = program});
  if (reply.ok || reply.error_code != CatalogErrorCode::kValidationFailed ||
      reply.field_errors.size() != 1) {
    return {};
  }
  return reply.field_errors[0].field_path + " " + reply.field_errors[0].code;
}

}  // namespace

TEST_CASE("CatalogProgramSystem ListExercises filters effective entries and hides archived ones",
          "[catalog_program][list][integrity]") {
  TestHarness h;

  must_upsert_overlay(h, make_overlay("ex-cable-chest-fly", "user-a", "ex-cable-chest-fly", false,
                                      std::nullopt, std::nullopt, {}, std::nullopt, true));
  must_upsert_overlay(h, make_overlay("ex-barbell-bench-press", "user-a", "ex-barbell-bench-press",
                                      false, "Zercher Special", "quads"));

  CHECK(!has_master(must_list(h, std::nullopt, std::nullopt), "ex-cable-chest-fly"));
  CHECK(has_master(must_list(h, std::nullopt, std::nullopt, true), "ex-cable-chest-fly"));

  const auto by_name = must_list(h, std::nullopt, "zercher");
  REQUIRE(by_name.master_exercises.size() == 1);
  CHECK(by_name.master_exercises[0].id == "ex-barbell-bench-press");
  CHECK(by_name.overlays.size() == 1);
  CHECK(!has_master(must_list(h, std::nullopt, "bench press"), "ex-barbell-bench-press"));
  CHECK(has_master(must_list(h, "quads", std::nullopt), "ex-barbell-bench-press"));
  CHECK(!has_master(must_list(h, "chest", std::nullopt), "ex-barbell-bench-press"));
}

TEST_CASE("CatalogProgramSystem rejects writes against unknown or reused exercise ids",
          "[catalog_program][integrity]") {
  TestHarness h;

  const auto profile = must_request<SaveEquipmentSetupProfileReply>(
      *h.bus, SaveEquipmentSetupProfileRequest{
                  .profile = make_profile("p-ghost", "user-a", "ex-ghost", "Ghost", false, 2.5)});
  CHECK(profile.error_code == CatalogErrorCode::kValidationFailed);
  REQUIRE(!profile.field_errors.empty());
  CHECK(profile.field_errors[0].field_path == "equipment_setup_profile.exercise_ref_id");

  const auto note = must_request<UpsertPinnedNoteReply>(
      *h.bus, UpsertPinnedNoteRequest{.note = make_note("n-ghost", "user-a", "ex-ghost", "cue")});
  CHECK(note.error_code == CatalogErrorCode::kValidationFailed);
  REQUIRE(!note.field_errors.empty());
  CHECK(note.field_errors[0].field_path == "pinned_note.exercise_ref_id");

  // A custom exercise under a master id used to change that master's muscle credit.
  const auto reused = must_request<UpsertUserExerciseOverlayReply>(
      *h.bus, UpsertUserExerciseOverlayRequest{.overlay = make_overlay("ex-barbell-bench-press",
                                                                       "user-a", std::nullopt, true,
                                                                       "Impostor", "quads")});
  CHECK(reused.error_code == CatalogErrorCode::kValidationFailed);
  REQUIRE(!reused.field_errors.empty());
  CHECK(reused.field_errors[0].code == "master_exercise_id_reused");

  // The user's own custom exercise is a known reference.
  REQUIRE(must_request<UpsertUserExerciseOverlayReply>(
              *h.bus, UpsertUserExerciseOverlayRequest{.overlay = make_overlay(
                                                           "custom-press", "user-a", std::nullopt,
                                                           true, "Custom Press", "chest")})
              .ok);
  CHECK(must_request<UpsertPinnedNoteReply>(
            *h.bus,
            UpsertPinnedNoteRequest{.note = make_note("n-ok", "user-a", "custom-press", "cue")})
            .ok);

  const auto heavy_step = must_request<SaveEquipmentSetupProfileReply>(
      *h.bus,
      SaveEquipmentSetupProfileRequest{
          .profile = make_profile("p-step", "user-a", "custom-press", "Step", false, 101.0)});
  REQUIRE(!heavy_step.field_errors.empty());
  CHECK(heavy_step.field_errors[0].field_path == "equipment_setup_profile.load_increment_kg");
}

TEST_CASE("CatalogProgramSystem keeps an empty equipment profile and reports version conflicts",
          "[catalog_program][program][integrity]") {
  TestHarness h;
  REQUIRE(
      must_request<SaveEquipmentSetupProfileReply>(
          *h.bus, SaveEquipmentSetupProfileRequest{.profile = make_profile("prof-default", "user-a",
                                                                           "ex-barbell-bench-press",
                                                                           "Rack", true, 2.5)})
          .ok);
  core::Program prog = make_sample_program("user-a", "prog-none");
  prog.split_days[0].slots[0].equipment_profile_id = "";

  const auto created = must_request<CreateOrUpdateProgramReply>(
      *h.bus, CreateOrUpdateProgramRequest{.program = prog});
  REQUIRE(created.ok);
  const auto& saved = require_present(created.program);
  CHECK(saved.version == 1);
  CHECK(!saved.split_days[0].slots[0].equipment_profile_id.has_value());
  CHECK(created.mesocycles.size() == 1);

  core::Program other = prog;
  other.name = "Changed elsewhere";
  const auto conflict = must_request<CreateOrUpdateProgramReply>(
      *h.bus, CreateOrUpdateProgramRequest{.program = other});
  CHECK(!conflict.ok);
  CHECK(conflict.error_code == CatalogErrorCode::kVersionConflict);

  const auto advanced = must_request<AdvanceMesocyclePhaseReply>(
      *h.bus, AdvanceMesocyclePhaseRequest{.user_id = "user-a",
                                           .program_id = "prog-none",
                                           .mesocycle_id = "meso-1",
                                           .next_phase = core::MesocyclePhase::kIntense,
                                           .updated_at_epoch_ms = 1700004000000LL});
  CHECK(advanced.program_version == 2);
}

TEST_CASE("CatalogProgramSystem rejects a save that drops or replaces the active mesocycle",
          "[catalog_program][program][integrity]") {
  TestHarness h;
  core::Program prog = make_sample_program("user-a", "prog-meso");
  const auto created = must_request<CreateOrUpdateProgramReply>(
      *h.bus, CreateOrUpdateProgramRequest{.program = prog});
  REQUIRE(created.ok);

  core::Program omitted = require_present(created.program);
  omitted.name = "Renamed";
  omitted.active_mesocycle.reset();
  core::Program replaced = require_present(created.program);
  if (replaced.active_mesocycle.has_value()) {
    replaced.active_mesocycle->id = "meso-other";
  }
  CHECK(save_rejection(*h.bus, omitted) == "program.active_mesocycle.id immutable_field");
  CHECK(save_rejection(*h.bus, replaced) == "program.active_mesocycle.id immutable_field");
}

TEST_CASE("CatalogProgramSystem starts when a seeded master exercise was edited",
          "[catalog_program][seed][integrity]") {
  auto bus = std::make_shared<ws::Bus>();
  FakePersistenceBus persistence(bus);
  persistence.start();
  EventRecorder events(bus);
  {
    CatalogProgramSystem first(bus,
                               CatalogProgramOptions{.seed_file_path = resolve_seed_file_path()});
    REQUIRE(first.start().has_value());
  }

  std::ifstream in(resolve_seed_file_path());
  auto doc = nlohmann::json::parse(in);
  auto& exercise = doc.at("master_exercises").at(0);
  const auto edited_id = exercise.at("id").get<std::string>();
  exercise["biomechanical_profile"] = "reworded in a later release";
  const auto edited_path =
      std::filesystem::temp_directory_path() /
      ("lift_lab_seed_" +
       std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()) + ".json");
  std::ofstream(edited_path) << doc.dump();

  CatalogProgramSystem second(bus, CatalogProgramOptions{.seed_file_path = edited_path});
  const bool started = second.start().has_value();
  std::filesystem::remove(edited_path);
  REQUIRE(started);
  events.drain();
  REQUIRE(events.seeded.size() == 2);
  CHECK(events.seeded[1].conflicting_exercise_ids == std::vector<std::string>{edited_id});
}

// NOLINTNEXTLINE(readability-function-cognitive-complexity)
TEST_CASE("CatalogProgramSystem DeleteProgram validates, maps store errors, and publishes",
          "[catalog_program][program][delete]") {
  TestHarness h;
  REQUIRE(must_request<CreateOrUpdateProgramReply>(
              *h.bus,
              CreateOrUpdateProgramRequest{.program = make_sample_program("user-a", "prog-del")})
              .ok);
  const auto remove = [&h](std::string user_id, std::string program_id, std::int64_t version) {
    return must_request<DeleteProgramReply>(
        *h.bus, DeleteProgramRequest{.user_id = std::move(user_id),
                                     .program_id = std::move(program_id),
                                     .version = version});
  };

  const auto blank = remove(" ", "", 0);
  CHECK(!blank.ok);
  CHECK(blank.error_code == CatalogErrorCode::kValidationFailed);
  REQUIRE(blank.field_errors.size() == 3);
  CHECK(blank.field_errors[0].field_path == "user_id");
  CHECK(blank.field_errors[1].field_path == "program_id");
  CHECK(blank.field_errors[2].field_path == "version");

  const auto negative = remove("user-a", "prog-del", -1);
  CHECK(negative.error_code == CatalogErrorCode::kValidationFailed);
  REQUIRE(negative.field_errors.size() == 1);
  CHECK(negative.field_errors[0].field_path == "version");

  CHECK(remove("user-a", "prog-nope", 1).error_code == CatalogErrorCode::kNotFound);
  CHECK(remove("user-b", "prog-del", 1).error_code == CatalogErrorCode::kNotFound);
  CHECK(remove("user-a", "prog-del", 7).error_code == CatalogErrorCode::kVersionConflict);

  h.persistence.set_forced_error(persistence::PersistenceErrorCode::kProgramHasHistory,
                                 "has logged workouts");
  const auto history = remove("user-a", "prog-del", 1);
  CHECK(history.error_code == CatalogErrorCode::kProgramHasHistory);
  CHECK(history.error_message.find("has logged workouts") != std::string::npos);
  CHECK(to_string(history.error_code) == "program_has_history");

  h.persistence.set_forced_error(persistence::PersistenceErrorCode::kDatabaseError);
  CHECK(remove("user-a", "prog-del", 1).error_code == CatalogErrorCode::kPersistenceError);
  h.persistence.set_forced_error(std::nullopt);

  h.events.drain();
  CHECK(h.events.program_deleted.empty());

  const auto ok = remove("user-a", "prog-del", 1);
  REQUIRE(ok.ok);
  CHECK(ok.program_id == "prog-del");
  h.events.drain();
  REQUIRE(h.events.program_deleted.size() == 1);
  CHECK(h.events.program_deleted[0] ==
        ProgramDeleted{.user_id = "user-a", .program_id = "prog-del"});
}
