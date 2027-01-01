#include "systems/session_sync/session_sync_system.hpp"

#include <ws/bus/bus.h>

#include <algorithm>
#include <atomic>
#include <catch2/catch_test_macros.hpp>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <thread>
#include <utility>
#include <vector>

#include "catalog_api.pb.h"
#include "sync_api.pb.h"
#include "systems/catalog_program/catalog_program_types.hpp"
#include "systems/persistence/persistence_types.hpp"
#include "systems/transport/routes_sync.hpp"

namespace {

using namespace lift_lab;
using namespace lift_lab::session_sync;
namespace cat = lift_lab::catalog_program;
namespace db = lift_lab::persistence;
namespace pb = liftlab::v1;

constexpr core::TimestampMs kNow = 1'800'000'000'000LL;
constexpr core::TimestampMs kHour = 3'600'000LL;
constexpr core::TimestampMs kDay = 24 * kHour;
constexpr auto kTestTimeout = std::chrono::milliseconds(3000);

[[nodiscard]] core::WorkoutSplitDay make_day(const std::string& id, std::int32_t index,
                                             const std::vector<std::string>& exercises = {}) {
  core::WorkoutSplitDay day;
  day.id = id;
  day.day_index = index;
  for (const auto& exercise : exercises) {
    core::ProgramExerciseSlot slot;
    slot.id = id;
    slot.id.append("-").append(exercise);
    slot.exercise_ref_id = exercise;
    day.slots.push_back(slot);
  }
  return day;
}

[[nodiscard]] core::Program make_program(
    const std::string& id, core::ProgramStatus status = core::ProgramStatus::kActive) {
  core::Program program;
  program.id = id;
  program.user_id = "local";
  program.name = "Program " + id;
  program.status = status;
  program.history_window_x = 6;
  program.split_days = {make_day(id + "-a", 0, {"bench"}), make_day(id + "-b", 1, {"row"})};
  program.active_mesocycle = core::Mesocycle{};
  program.active_mesocycle->id = id + "-meso";
  return program;
}

[[nodiscard]] core::MasterExercise make_master(const std::string& id, const std::string& muscle) {
  core::MasterExercise exercise;
  exercise.id = id;
  exercise.primary_muscle_group_id = muscle;
  return exercise;
}

// A finished session with `sets` working sets of one exercise.
[[nodiscard]] core::WorkoutSession make_session(const std::string& id, core::TimestampMs finished,
                                                const std::string& exercise = "bench",
                                                int sets = 1) {
  core::WorkoutSession session;
  session.id = id;
  session.user_id = "local";
  session.started_at_epoch_ms = finished - kHour;
  session.completed_at_epoch_ms = finished;
  core::PerformedExercise performed;
  performed.id = id + "-ex";
  performed.actual_exercise_ref_id = exercise;
  for (int i = 0; i < sets; ++i) {
    core::PerformedSet set;
    set.id = id + "-set-" + std::to_string(i);
    set.set_kind = core::SetKind::kWorking;
    set.clusters.emplace_back().reps_completed = 8;
    performed.sets.push_back(set);
  }
  session.exercises.push_back(performed);
  return session;
}

[[nodiscard]] core::ScheduleAdjustment make_skip(const std::string& day, core::TimestampMs created,
                                                 core::ScheduleResolutionMode mode) {
  core::ScheduleAdjustment skip;
  skip.id = "skip-" + day;
  skip.planned_split_day_id = day;
  skip.kind = core::ScheduleAdjustmentKind::kSkippedDay;
  skip.resolution_mode = mode;
  skip.created_at_epoch_ms = created;
  return skip;
}

[[nodiscard]] core::PinnedNote make_active_note(const std::string& id,
                                                const std::string& user_id = {}) {
  core::PinnedNote note;
  note.id = id;
  note.user_id = user_id;
  note.status = core::PinnedNoteStatus::kActive;
  return note;
}

// A record with only its ids set.
template <typename RowT>
[[nodiscard]] RowT row(const std::string& id, const std::string& user_id = {}) {
  RowT out{};
  out.id = id;
  out.user_id = user_id;
  return out;
}

// Stands in for persistence and catalog_program. Tests set the data and read
// the requests; the mutex covers the worker thread.
struct Fake {
  std::mutex mutex;

  std::vector<core::Program> programs;
  std::vector<core::MasterExercise> masters{
      make_master("bench", "chest"), make_master("fly", "chest"), make_master("incline", "chest"),
      make_master("row", "back"), make_master("squat", "quads")};
  std::vector<core::UserExerciseOverlay> overlays;
  std::optional<core::WorkoutSession> latest_session;
  std::optional<core::ScheduleAdjustment> latest_skip;
  std::vector<core::WorkoutSession> last_working;
  std::vector<core::WorkoutSession> window;

  // Answers of the writes; the default is a successful insert.
  db::PersistenceErrorCode append_error = db::PersistenceErrorCode::kNone;
  bool inserted = true;
  cat::CatalogErrorCode upsert_error = cat::CatalogErrorCode::kNone;
  bool kept_newer = false;
  // The field a refusal names, when not empty.
  std::string refused_field;
  std::chrono::milliseconds append_delay{0};

  std::vector<db::ExerciseHistoryLimit> history_request;
  int history_queries = 0;
  std::vector<core::TimestampMs> as_of_requests;
  int record_queries = 0;
  db::QuerySessionsWindowRequest window_request;
  std::vector<core::WorkoutSession> appended_sessions;
  std::vector<core::ScheduleAdjustment> appended_adjustments;
  std::vector<core::PinnedNote> notes;
  std::vector<core::EquipmentSetupProfile> profiles;

  std::shared_ptr<ws::Endpoint> endpoint;
  std::vector<ws::RegistrationHandle> registrations;

  template <typename RequestT, typename HandlerT>
  void reg(ws::Bus& bus, HandlerT&& handler) {
    auto r = bus.register_request_handler<RequestT>(endpoint, std::forward<HandlerT>(handler));
    REQUIRE(r.has_value());
    registrations.push_back(std::move(*r));
  }

  template <typename ReplyT>
  [[nodiscard]] ReplyT append_reply() const {
    ReplyT reply{};
    reply.ok = append_error == db::PersistenceErrorCode::kNone;
    reply.error_code = append_error;
    reply.error_message = reply.ok ? "" : "store says no";
    reply.inserted = reply.ok && inserted;
    reply.error_field_path = refused_field;
    return reply;
  }

  template <typename ReplyT>
  [[nodiscard]] ReplyT upsert_reply() const {
    ReplyT reply{};
    reply.ok = upsert_error == cat::CatalogErrorCode::kNone;
    reply.error_code = upsert_error;
    reply.error_message = reply.ok ? "" : "catalog says no";
    reply.kept_newer = reply.ok && kept_newer;
    if (!refused_field.empty()) {
      reply.field_errors.push_back({.field_path = refused_field});
    }
    return reply;
  }

  void start(ws::Bus& bus) {
    auto ep = bus.create_endpoint(ws::EndpointConfig{.name = "fake", .queue_capacity = 256});
    REQUIRE(ep.has_value());
    endpoint = std::move(*ep);

    reg<cat::ListProgramsRequest>(bus, [this](const cat::ListProgramsRequest& request) {
      std::scoped_lock lock(mutex);
      cat::ListProgramsReply reply{.ok = true, .programs = programs};
      // As the store does.
      if (!request.include_archived) {
        std::erase_if(reply.programs, [](const core::Program& program) {
          return program.status == core::ProgramStatus::kArchived;
        });
      }
      return reply;
    });
    reg<cat::ListExercisesRequest>(bus, [this](const cat::ListExercisesRequest&) {
      std::scoped_lock lock(mutex);
      return cat::ListExercisesReply{.ok = true, .master_exercises = masters, .overlays = overlays};
    });
    reg<cat::ListMuscleGroupsRequest>(bus, [](const cat::ListMuscleGroupsRequest&) {
      cat::ListMuscleGroupsReply reply{.ok = true};
      for (const std::string id : {"chest", "back", "quads"}) {
        core::MuscleGroup group;
        group.id = id;
        reply.muscle_groups.push_back(group);
      }
      return reply;
    });
    reg<db::QueryLatestMesocycleRecordsRequest>(
        bus, [this](const db::QueryLatestMesocycleRecordsRequest& request) {
          std::scoped_lock lock(mutex);
          ++record_queries;
          as_of_requests.push_back(request.as_of_epoch_ms);
          return db::QueryLatestMesocycleRecordsReply{
              .ok = true, .session = latest_session, .skipped_day = latest_skip};
        });
    reg<db::QueryExerciseHistoryRequest>(
        bus, [this](const db::QueryExerciseHistoryRequest& request) {
          std::scoped_lock lock(mutex);
          ++history_queries;
          history_request = request.exercises;
          db::QueryExerciseHistoryReply reply{.ok = true};
          for (const auto& wanted : request.exercises) {
            db::ExerciseHistory history{.exercise_ref_id = wanted.exercise_ref_id};
            if (wanted.exercise_ref_id == "bench") {
              const auto session = make_session("old", kNow - kDay);
              db::ExerciseHistoryEntry entry{.session_id = session.id,
                                             .exercise = session.exercises.front()};
              entry.exercise.session_id = session.id;
              entry.exercise.sets.front().performed_exercise_id = entry.exercise.id;
              history.entries.push_back(entry);
            }
            reply.exercises.push_back(history);
          }
          return reply;
        });
    reg<db::QueryLastWorkingSessionsRequest>(
        bus, [this](const db::QueryLastWorkingSessionsRequest& request) {
          std::scoped_lock lock(mutex);
          as_of_requests.push_back(request.as_of_epoch_ms);
          return db::QueryLastWorkingSessionsReply{.ok = true, .sessions = last_working};
        });
    reg<db::QuerySessionsWindowRequest>(bus, [this](const db::QuerySessionsWindowRequest& request) {
      std::scoped_lock lock(mutex);
      window_request = request;
      return db::QuerySessionsWindowReply{.ok = true, .sessions = window};
    });
    reg<db::AppendWorkoutSessionRequest>(bus,
                                         [this](const db::AppendWorkoutSessionRequest& request) {
                                           std::this_thread::sleep_for(append_delay);
                                           std::scoped_lock lock(mutex);
                                           appended_sessions.push_back(request.session);
                                           return append_reply<db::WorkoutSessionReply>();
                                         });
    reg<db::AppendScheduleAdjustmentRequest>(
        bus, [this](const db::AppendScheduleAdjustmentRequest& request) {
          std::scoped_lock lock(mutex);
          appended_adjustments.push_back(request.adjustment);
          return append_reply<db::ScheduleAdjustmentReply>();
        });
    reg<cat::UpsertPinnedNoteRequest>(bus, [this](const cat::UpsertPinnedNoteRequest& request) {
      std::scoped_lock lock(mutex);
      notes.push_back(request.note);
      return upsert_reply<cat::UpsertPinnedNoteReply>();
    });
    reg<cat::SaveEquipmentSetupProfileRequest>(
        bus, [this](const cat::SaveEquipmentSetupProfileRequest& request) {
          std::scoped_lock lock(mutex);
          profiles.push_back(request.profile);
          return upsert_reply<cat::SaveEquipmentSetupProfileReply>();
        });
    REQUIRE(endpoint->start_worker().has_value());
  }

  void stop() {
    for (auto& registration : registrations) {
      registration.unsubscribe();
    }
    registrations.clear();
    if (endpoint != nullptr && !endpoint->stopped()) {
      [[maybe_unused]] const auto drained = endpoint->stop_and_drain();
    }
  }
};

struct Harness {
  std::shared_ptr<ws::Bus> bus = std::make_shared<ws::Bus>();
  Fake fake;
  std::unique_ptr<SessionSyncSystem> system;

  explicit Harness(std::uint32_t timeout_ms = 2000) {
    fake.start(*bus);
    system = std::make_unique<SessionSyncSystem>(
        bus,
        SessionSyncOptions{.bus_request_timeout_ms = timeout_ms, .clock = [] { return kNow; }});
    REQUIRE(system->start().has_value());
  }

  ~Harness() {
    system.reset();
    fake.stop();
  }

  Harness(const Harness&) = delete;
  Harness& operator=(const Harness&) = delete;
  Harness(Harness&&) = delete;
  Harness& operator=(Harness&&) = delete;

  template <typename ReplyT, typename RequestT>
  [[nodiscard]] ReplyT request(RequestT req) {
    auto res = bus->send_request<ReplyT>(std::move(req), ws::CommandOptions{}, kTestTimeout);
    REQUIRE(res.has_value());
    return std::move(*res);
  }

  [[nodiscard]] HydrationBundleReply hydrate(std::optional<std::string> program_id = std::nullopt) {
    return request<HydrationBundleReply>(
        BuildHydrationBundleRequest{.user_id = "local", .program_id = std::move(program_id)});
  }
};

[[nodiscard]] std::int32_t limit_of(const std::vector<db::ExerciseHistoryLimit>& limits,
                                    const std::string& id) {
  for (const auto& limit : limits) {
    if (limit.exercise_ref_id == id) {
      return limit.limit;
    }
  }
  return -1;
}

[[nodiscard]] core::MuscleGroupBalanceState balance_of(const HydrationBundleReply& reply,
                                                       const std::string& muscle) {
  for (const auto& state : reply.muscle_group_balance) {
    if (state.muscle_group_id == muscle) {
      return state;
    }
  }
  FAIL("no balance for " << muscle);
  return {};
}

}  // namespace

TEST_CASE("Sync next split day follows the newest record", "[session_sync][next_day]") {
  using Mode = core::ScheduleResolutionMode;
  // Unordered on purpose, with gaps in day_index.
  const std::vector<core::WorkoutSplitDay> days{make_day("c", 7), make_day("a", 1),
                                                make_day("b", 3)};
  const auto session = [](const std::string& day, core::TimestampMs at) {
    core::WorkoutSession out;
    out.split_day_id = day;
    out.started_at_epoch_ms = at;
    return std::optional(out);
  };
  const auto skip = [](const std::string& day, core::TimestampMs at, Mode mode) {
    return std::optional(make_skip(day, at, mode));
  };
  const std::optional<core::WorkoutSession> none;
  const std::optional<core::ScheduleAdjustment> no_skip;

  struct Row {
    const char* name;
    std::optional<core::WorkoutSession> session;
    std::optional<core::ScheduleAdjustment> skip;
    std::string expected;
  };
  const std::vector<Row> table{
      {"no record", none, no_skip, "a"},
      {"after a session", session("a", 10), no_skip, "b"},
      {"last day wraps", session("c", 10), no_skip, "a"},
      {"day left the program", session("gone", 10), no_skip, "a"},
      {"session newer than skip", session("b", 20), skip("c", 10, Mode::kShiftSchedule), "c"},
      {"skip and continue", session("c", 10), skip("a", 20, Mode::kSkipAndContinue), "b"},
      {"redistribute", session("c", 10), skip("b", 20, Mode::kRedistributeUndertrained), "c"},
      {"shift repeats the day", session("c", 10), skip("b", 20, Mode::kShiftSchedule), "b"},
      {"shift of a removed day", none, skip("gone", 20, Mode::kShiftSchedule), "a"},
      {"skip alone", none, skip("c", 20, Mode::kSkipAndContinue), "a"},
      {"equal times: session wins", session("a", 10), skip("c", 10, Mode::kShiftSchedule), "b"},
  };
  for (const auto& row : table) {
    INFO(row.name);
    CHECK(next_split_day_id(days, row.session, row.skip) == row.expected);
  }
  CHECK_FALSE(next_split_day_id({}, session("a", 1), no_skip).has_value());
}

// NOLINTNEXTLINE(readability-function-cognitive-complexity)
TEST_CASE("Sync hydration picks the program", "[session_sync][hydration]") {
  Harness h;
  SECTION("no active program still succeeds") {
    h.fake.programs = {make_program("draft", core::ProgramStatus::kDraft)};
    const auto reply = h.hydrate("draft");
    REQUIRE(reply.ok);
    CHECK(reply.hydration_epoch_ms == kNow);
    CHECK(reply.active_programs.empty());
    CHECK_FALSE(reply.program.has_value());
    CHECK_FALSE(reply.next_split_day_id.has_value());
    CHECK(reply.exercise_history.empty());
    CHECK(h.fake.history_queries == 0);
    CHECK(reply.master_exercises.size() == 5);
    CHECK(reply.muscle_group_balance.size() == 3);
  }
  SECTION("a single active program is used, also for an unusable program_id") {
    h.fake.programs = {make_program("one"), make_program("done", core::ProgramStatus::kCompleted)};
    for (const auto& asked : {std::optional<std::string>{}, std::optional<std::string>{"done"}}) {
      const auto reply = h.hydrate(asked);
      REQUIRE(reply.ok);
      REQUIRE(reply.program.has_value());
      CHECK(reply.program.value_or(core::Program{}).id == "one");
      CHECK(reply.next_split_day_id == "one-a");
      CHECK(reply.active_programs ==
            std::vector<ActiveProgramSummary>{{.program_id = "one", .name = "Program one"}});
    }
  }
  SECTION("with several, only a usable program_id picks one") {
    h.fake.programs = {make_program("one"), make_program("two")};
    const auto without = h.hydrate();
    CHECK(without.active_programs.size() == 2);
    CHECK_FALSE(without.program.has_value());
    CHECK_FALSE(h.hydrate("nope").program.has_value());
    const auto picked = h.hydrate("two");
    REQUIRE(picked.program.has_value());
    CHECK(picked.program.value_or(core::Program{}).id == "two");
  }
  SECTION("a program without a mesocycle has no next day") {
    auto program = make_program("one");
    program.active_mesocycle.reset();
    h.fake.programs = {program};
    const auto reply = h.hydrate();
    REQUIRE(reply.program.has_value());
    CHECK_FALSE(reply.next_split_day_id.has_value());
    CHECK(h.fake.record_queries == 0);
  }
}

TEST_CASE("Sync hydration limits history and clears read-only ids", "[session_sync][history]") {
  Harness h;
  h.fake.programs = {make_program("one")};
  core::UserExerciseOverlay archived_bench;
  archived_bench.exercise_ref_id = "bench";
  archived_bench.is_archived = true;
  core::UserExerciseOverlay archived_incline = archived_bench;
  archived_incline.exercise_ref_id = "incline";
  core::UserExerciseOverlay custom;
  custom.exercise_ref_id = "my-press";
  custom.is_custom = true;
  custom.custom_primary_muscle_id = "chest";
  h.fake.overlays = {archived_bench, archived_incline, custom};

  const auto reply = h.hydrate();
  REQUIRE(reply.ok);
  const auto& limits = h.fake.history_request;
  CHECK(limit_of(limits, "bench") == 6);  // in the program, archived or not
  CHECK(limit_of(limits, "row") == 6);
  CHECK(limit_of(limits, "fly") == 2);  // shares the chest
  CHECK(limit_of(limits, "my-press") == 2);
  CHECK(limit_of(limits, "incline") == -1);  // archived
  CHECK(limit_of(limits, "squat") == -1);    // another muscle
  CHECK(limits.size() == 4);

  // Every covered exercise is listed, also without entries.
  REQUIRE(reply.exercise_history.size() == 4);
  const auto& bench = reply.exercise_history.front();
  REQUIRE(bench.exercise_ref_id == "bench");
  REQUIRE(bench.entries.size() == 1);
  const auto& exercise = bench.entries.front().exercise;
  CHECK(exercise.session_id.empty());
  CHECK(exercise.id == "old-ex");
  CHECK(exercise.sets.front().id.empty());
  CHECK(exercise.sets.front().performed_exercise_id.empty());
}

TEST_CASE("Sync hydration ignores a wrong phone clock", "[session_sync][clock]") {
  Harness h;
  h.fake.programs = {make_program("one")};

  SECTION("up to 24 hours ahead counts as now") {
    h.fake.window = {make_session("near", kNow + (20 * kHour)),
                     make_session("earlier", kNow - (6 * kDay) - (23 * kHour), "row")};
    const auto reply = h.hydrate();
    REQUIRE(reply.ok);
    CHECK(balance_of(reply, "chest").rolling_7d_sessions == 1);
    CHECK(balance_of(reply, "chest").days_since_last_hit == 0);
    // The window moved with as_of, so the older session left it.
    CHECK(balance_of(reply, "back").rolling_7d_sessions == 0);
  }
  SECTION("further ahead is left out") {
    h.fake.last_working = {make_session("far", kNow + (25 * kHour))};
    h.fake.window = {make_session("earlier", kNow - (2 * kDay))};
    const auto reply = h.hydrate();
    REQUIRE(reply.ok);
    CHECK(balance_of(reply, "chest").rolling_7d_sessions == 1);
    CHECK(balance_of(reply, "chest").days_since_last_hit == 2);
  }
  CHECK(h.fake.as_of_requests == std::vector<core::TimestampMs>{kNow + kDay, kNow + kDay});
  CHECK(h.fake.window_request.until_epoch_ms == kNow + kDay);
  CHECK(h.fake.window_request.since_epoch_ms < kNow - (7 * kDay));
}

TEST_CASE("Sync hydration counts each session once", "[session_sync][balance]") {
  Harness h;
  const auto recent = make_session("recent", kNow - kDay, "bench", 3);
  h.fake.last_working = {recent, make_session("old", kNow - (20 * kDay), "row")};
  h.fake.window = {recent};
  const auto reply = h.hydrate();
  REQUIRE(reply.ok);
  CHECK(balance_of(reply, "chest").rolling_7d_effective_sets == 3.0);
  CHECK(balance_of(reply, "back").rolling_7d_effective_sets == 0.0);
  CHECK(balance_of(reply, "back").days_since_last_hit == 20);
}

// NOLINTNEXTLINE(readability-function-cognitive-complexity)
TEST_CASE("Sync upload reports one result per item", "[session_sync][upload]") {
  Harness h;
  IngestSessionBundleRequest upload{.user_id = "local"};
  upload.sessions = {make_session("s1", kNow)};
  upload.sessions.front().user_id.clear();
  core::ScheduleAdjustment skip =
      make_skip("a", kNow, core::ScheduleResolutionMode::kSkipAndContinue);
  upload.schedule_adjustments = {skip};

  SECTION("stored, with the user id filled in") {
    upload.sessions.front().notes.push_back(row<core::SessionLogNote>("n"));
    upload.sessions.front().exercises.front().equipment_profile_snapshot.emplace();
    const auto reply = h.request<IngestSessionBundleReply>(upload);
    REQUIRE(reply.ok);
    CHECK(reply.session_results ==
          std::vector<IngestItem>{{.id = "s1", .status = IngestStatus::kStored}});
    CHECK(reply.schedule_adjustment_results ==
          std::vector<IngestItem>{{.id = "skip-a", .status = IngestStatus::kStored}});
    const auto& stored = h.fake.appended_sessions.at(0);
    CHECK(stored.user_id == "local");
    CHECK(stored.notes.at(0).user_id == "local");
    CHECK(stored.exercises.at(0)
              .equipment_profile_snapshot.value_or(core::EquipmentSetupProfile{})
              .user_id == "local");
    CHECK(h.fake.appended_adjustments.at(0).user_id == "local");
  }
  SECTION("a repeat is already stored") {
    h.fake.inserted = false;
    const auto reply = h.request<IngestSessionBundleReply>(upload);
    CHECK(reply.session_results.at(0).status == IngestStatus::kAlreadyStored);
    CHECK(reply.schedule_adjustment_results.at(0).status == IngestStatus::kAlreadyStored);
  }
  SECTION("a permanent refusal is rejected with its code") {
    for (const auto code :
         {db::PersistenceErrorCode::kValidationFailed, db::PersistenceErrorCode::kMesocycleNotFound,
          db::PersistenceErrorCode::kContentConflict}) {
      h.fake.append_error = code;
      const auto reply = h.request<IngestSessionBundleReply>(upload);
      REQUIRE(reply.ok);
      for (const auto& item :
           {reply.session_results.at(0), reply.schedule_adjustment_results.at(0)}) {
        CHECK(item.status == IngestStatus::kRejected);
        CHECK(item.code == db::to_string(code));
        CHECK(item.message == "store says no");
      }
    }
  }
  SECTION("the reason is led by the refused field") {
    h.fake.append_error = db::PersistenceErrorCode::kValidationFailed;
    h.fake.refused_field = "row.reps";
    const auto reply = h.request<IngestSessionBundleReply>(upload);
    CHECK(reply.session_results.at(0).message == "row.reps: store says no");
    CHECK(reply.schedule_adjustment_results.at(0).message == "row.reps: store says no");
  }
  SECTION("any other refusal fails the whole request") {
    for (const auto code :
         {db::PersistenceErrorCode::kDatabaseError, db::PersistenceErrorCode::kIoError,
          db::PersistenceErrorCode::kConstraintViolation, db::PersistenceErrorCode::kNotRunning}) {
      h.fake.append_error = code;
      const auto reply = h.request<IngestSessionBundleReply>(upload);
      CHECK_FALSE(reply.ok);
      CHECK(reply.error_code == SessionSyncErrorCode::kDependencyFailed);
      CHECK(reply.session_results.empty());
    }
  }
}

// NOLINTNEXTLINE(readability-function-cognitive-complexity)
TEST_CASE("Sync upload rejects another user inside an item", "[session_sync][tenant]") {
  Harness h;
  IngestSessionBundleRequest upload{.user_id = "local"};
  auto top = make_session("top", kNow);
  top.user_id = "other";
  auto note = make_session("note", kNow);
  note.notes.push_back(row<core::SessionLogNote>("n", "other"));
  auto snapshot = make_session("snapshot", kNow);
  snapshot.exercises.front().equipment_profile_snapshot.emplace().user_id = "other";
  upload.sessions = {top, note, snapshot, make_session("mine", kNow)};
  core::ScheduleAdjustment skip =
      make_skip("a", kNow, core::ScheduleResolutionMode::kSkipAndContinue);
  skip.user_id = "other";
  upload.schedule_adjustments = {skip};

  const auto reply = h.request<IngestSessionBundleReply>(upload);
  REQUIRE(reply.ok);
  REQUIRE(reply.session_results.size() == 4);
  for (std::size_t i = 0; i < 3; ++i) {
    CHECK(reply.session_results[i].status == IngestStatus::kRejected);
    CHECK(reply.session_results[i].code == "validation_failed");
  }
  CHECK(reply.session_results[3].status == IngestStatus::kStored);
  CHECK(reply.schedule_adjustment_results.at(0).code == "validation_failed");
  CHECK(h.fake.appended_sessions.size() == 1);
  CHECK(h.fake.appended_adjustments.empty());

  MergeMetadataDeltasRequest deltas{.user_id = "local"};
  deltas.pinned_notes = {make_active_note("p", "other")};
  deltas.equipment_profiles = {row<core::EquipmentSetupProfile>("e", "other")};
  const auto merged = h.request<MergeMetadataDeltasReply>(deltas);
  CHECK(merged.pinned_note_results.at(0).code == "validation_failed");
  CHECK(merged.equipment_profile_results.at(0).code == "validation_failed");
  CHECK(h.fake.notes.empty());
  CHECK(h.fake.profiles.empty());
}

// NOLINTNEXTLINE(readability-function-cognitive-complexity)
TEST_CASE("Sync metadata deltas report the upsert outcome", "[session_sync][metadata]") {
  Harness h;
  MergeMetadataDeltasRequest deltas{.user_id = "local"};
  deltas.pinned_notes = {make_active_note("p")};
  deltas.equipment_profiles = {row<core::EquipmentSetupProfile>("e")};

  SECTION("stored, also when sent again") {
    for (int attempt = 0; attempt < 2; ++attempt) {
      const auto reply = h.request<MergeMetadataDeltasReply>(deltas);
      CHECK(reply.pinned_note_results.at(0).status == IngestStatus::kStored);
      CHECK(reply.equipment_profile_results.at(0).status == IngestStatus::kStored);
    }
    CHECK(h.fake.notes.at(0).user_id == "local");
    CHECK(h.fake.profiles.at(0).user_id == "local");
  }
  SECTION("kept newer") {
    h.fake.kept_newer = true;
    const auto reply = h.request<MergeMetadataDeltasReply>(deltas);
    CHECK(reply.pinned_note_results.at(0).status == IngestStatus::kKeptNewer);
    CHECK(reply.equipment_profile_results.at(0).status == IngestStatus::kKeptNewer);
  }
  SECTION("a permanent refusal becomes validation_failed with the reason") {
    for (const auto code :
         {cat::CatalogErrorCode::kValidationFailed, cat::CatalogErrorCode::kInvalidArgument,
          cat::CatalogErrorCode::kImmutableViolation}) {
      h.fake.upsert_error = code;
      const auto reply = h.request<MergeMetadataDeltasReply>(deltas);
      REQUIRE(reply.ok);
      CHECK(reply.pinned_note_results.at(0).code == "validation_failed");
      CHECK(reply.equipment_profile_results.at(0).message == "catalog says no");
    }
  }
  SECTION("the reason is led by the field, once") {
    h.fake.upsert_error = cat::CatalogErrorCode::kValidationFailed;
    h.fake.refused_field = "row.load";
    const auto led = h.request<MergeMetadataDeltasReply>(deltas);
    CHECK(led.pinned_note_results.at(0).message == "row.load: catalog says no");
    CHECK(led.equipment_profile_results.at(0).message == "row.load: catalog says no");
    h.fake.refused_field = "catalog";
    const auto named = h.request<MergeMetadataDeltasReply>(deltas);
    CHECK(named.pinned_note_results.at(0).message == "catalog says no");
  }
  SECTION("a note that is neither active nor dismissed never reaches the upsert") {
    deltas.pinned_notes.front().status = core::PinnedNoteStatus::kUnspecified;
    deltas.pinned_notes.push_back(make_active_note("p2"));
    deltas.pinned_notes.back().status = core::PinnedNoteStatus::kDismissed;
    const auto reply = h.request<MergeMetadataDeltasReply>(deltas);
    REQUIRE(reply.ok);
    CHECK(reply.pinned_note_results.at(0) ==
          IngestItem{.id = "p",
                     .status = IngestStatus::kRejected,
                     .code = "validation_failed",
                     .message = "pinned_note.status: must be active or dismissed"});
    CHECK(reply.pinned_note_results.at(1).status == IngestStatus::kStored);
    REQUIRE(h.fake.notes.size() == 1);
    CHECK(h.fake.notes.front().id == "p2");
  }
  SECTION("a fault fails the whole request") {
    for (const auto code :
         {cat::CatalogErrorCode::kPersistenceError, cat::CatalogErrorCode::kNotRunning}) {
      h.fake.upsert_error = code;
      const auto reply = h.request<MergeMetadataDeltasReply>(deltas);
      CHECK_FALSE(reply.ok);
      CHECK(reply.pinned_note_results.empty());
    }
  }
}

TEST_CASE("Sync reports unreachable peers as a fault", "[session_sync][faults]") {
  const auto bus = std::make_shared<ws::Bus>();
  SessionSyncSystem system(bus, SessionSyncOptions{.bus_request_timeout_ms = 200});
  REQUIRE(system.start().has_value());
  CHECK(system.health().status == HealthStatus::Healthy);

  auto upload = IngestSessionBundleRequest{.user_id = "local"};
  upload.sessions = {make_session("s1", kNow)};
  const auto reply =
      bus->send_request<IngestSessionBundleReply>(upload, ws::CommandOptions{}, kTestTimeout);
  REQUIRE(reply.has_value());
  CHECK_FALSE(reply->ok);
  CHECK(reply->error_code == SessionSyncErrorCode::kUnavailable);

  REQUIRE(system.stop().has_value());
  CHECK(system.health().status == HealthStatus::Stopped);
}

// NOLINTNEXTLINE(readability-function-cognitive-complexity)
TEST_CASE("Sync answers 504 when a bus call times out", "[session_sync][faults]") {
  namespace http = boost::beast::http;
  Harness h(100);
  h.fake.append_delay = std::chrono::milliseconds(400);

  pb::IngestSessionBundleRequest upload;
  upload.add_sessions()->set_id("s1");
  http::request<http::string_body> req{http::verb::post, "/api/v1/sync/upload", 11};
  req.set(http::field::content_type, "application/x-protobuf");
  req.set(http::field::accept, "application/x-protobuf");
  REQUIRE(upload.SerializeToString(&req.body()));
  req.prepare_payload();

  transport::CatalogRouteContext ctx;
  ctx.bus = h.bus;
  ctx.auth.user_id = "local";
  ctx.bus_request_timeout_ms = static_cast<std::uint32_t>(kTestTimeout.count());
  const auto res = transport::handle_sync_v1_request(req, {"api", "v1", "sync", "upload"}, ctx);

  CHECK(res.result() == http::status::gateway_timeout);
  // An error body, so no item is reported as rejected.
  pb::CatalogApiErrorResponse error;
  REQUIRE(error.ParseFromString(res.body()));
  CHECK(error.error().code() == pb::ERROR_CODE_UNAVAILABLE);
}

// =============================================================================
// Recent sessions
// =============================================================================

namespace {

[[nodiscard]] core::WorkoutSession started(const std::string& id, core::TimestampMs at) {
  return make_session(id, at + kHour);
}

[[nodiscard]] std::vector<std::string> ids_of(const std::vector<RecentSession>& sessions) {
  std::vector<std::string> ids;
  ids.reserve(sessions.size());
  for (const auto& session : sessions) {
    ids.push_back(session.session_id);
  }
  return ids;
}

}  // namespace

// NOLINTNEXTLINE(readability-function-cognitive-complexity)
TEST_CASE("Sync hydration lists the recent sessions", "[session_sync][recent]") {
  Harness h;

  SECTION("newest first, from 8 days back to the clock tolerance, without a program") {
    const core::TimestampMs edge = kNow - (8 * kDay);
    const core::TimestampMs ahead = kNow + kDay;
    h.fake.window = {started("edge", edge),         started("too-old", edge - 1),
                     started("tie-1", kNow - kDay), started("tie-2", kNow - kDay),
                     started("ahead", ahead),       started("too-far", ahead + 1),
                     started("today", kNow - kHour)};
    const auto reply = h.hydrate();
    REQUIRE(reply.ok);
    CHECK_FALSE(reply.program.has_value());
    CHECK(ids_of(reply.recent_sessions) ==
          std::vector<std::string>{"ahead", "today", "tie-2", "tie-1", "edge"});
  }

  SECTION("at most 50, the newest ones") {
    for (int i = 0; i < 60; ++i) {
      h.fake.window.push_back(started("s" + std::to_string(i), kNow - (60 * kHour) + (i * kHour)));
    }
    const auto reply = h.hydrate();
    REQUIRE(reply.recent_sessions.size() == 50);
    CHECK(reply.recent_sessions.front().session_id == "s59");
    CHECK(reply.recent_sessions.back().session_id == "s10");
  }

  SECTION("only working sets with a completed rep count") {
    auto session = make_session("s", kNow, "bench", 2);
    auto& sets = session.exercises.front().sets;
    auto warm_up = sets.front();
    warm_up.set_kind = core::SetKind::kWarmup;
    auto missed = sets.front();
    missed.clusters.front().reps_completed = 0;
    sets.push_back(warm_up);
    sets.push_back(missed);
    core::PerformedExercise warm_up_only;
    warm_up_only.sets = {warm_up};
    session.exercises.push_back(warm_up_only);
    session.exercises.emplace_back();  // no set
    h.fake.window = {session};

    const auto reply = h.hydrate();
    REQUIRE(reply.recent_sessions.size() == 1);
    const auto& recent = reply.recent_sessions.front();
    CHECK(recent.exercise_count == 2);
    CHECK(recent.working_set_count == 2);
    CHECK(recent.started_at_epoch_ms == kNow - kHour);
    CHECK(recent.completed_at_epoch_ms == kNow);
  }

  SECTION("names come from programs of any status") {
    auto chosen = make_program("one");
    auto other = make_program("two");
    auto archived = make_program("old", core::ProgramStatus::kArchived);
    for (auto* program : {&chosen, &other, &archived}) {
      for (auto& day : program->split_days) {
        day.name = "Day " + day.id;
      }
    }
    h.fake.programs = {chosen, other, archived};

    const auto of = [](const std::string& id, const std::string& meso, const std::string& day,
                       int hours_ago) {
      auto session = started(id, kNow - (hours_ago * kHour));
      session.mesocycle_id = meso;
      session.split_day_id = day;
      return session;
    };
    h.fake.window = {
        of("not-chosen", "two-meso", "two-b", 1), of("archived", "old-meso", "old-a", 2),
        // The day wins over the mesocycle.
        of("by-day", "two-meso", "one-a", 3), of("edited-away", "two-meso", "two-gone", 4),
        of("no-program", "gone-meso", "gone-a", 5)};

    const auto reply = h.hydrate("one");
    REQUIRE(reply.ok);
    CHECK(reply.active_programs.size() == 2);
    struct Names {
      std::string day;
      std::string program;
    };
    const std::vector<Names> expected{{"Day two-b", "Program two"},
                                      {"Day old-a", "Program old"},
                                      {"Day one-a", "Program one"},
                                      {"", "Program two"},
                                      {"", ""}};
    REQUIRE(reply.recent_sessions.size() == expected.size());
    for (std::size_t i = 0; i < expected.size(); ++i) {
      const auto& recent = reply.recent_sessions[i];
      INFO(recent.session_id);
      CHECK(recent.split_day_name == expected[i].day);
      CHECK(recent.program_name == expected[i].program);
    }
    CHECK(reply.recent_sessions.front().mesocycle_id == "two-meso");
    CHECK(reply.recent_sessions.front().split_day_id == "two-b");
  }
}

// =============================================================================
// Payload ceiling
// =============================================================================

namespace {

// Exercise i has entries started at (entry count - j) * 100 + i, newest first.
[[nodiscard]] pb::HydrationBundle make_bundle(int exercises, int entries,
                                              std::size_t entry_bytes = 300) {
  pb::HydrationBundle bundle;
  bundle.add_master_exercises()->set_id("keep-me");
  for (int i = 0; i < exercises; ++i) {
    auto* history = bundle.add_exercise_history();
    history->set_actual_exercise_ref_id("ex-" + std::to_string(i));
    for (int j = 0; j < entries; ++j) {
      auto* entry = history->add_entries();
      entry->set_session_id(std::string(entry_bytes, 's'));
      entry->mutable_started_at()->set_epoch_ms(((entries - j) * 100) + i);
    }
  }
  return bundle;
}

}  // namespace

// NOLINTNEXTLINE(readability-function-cognitive-complexity)
TEST_CASE("Sync trimming drops the oldest history first", "[session_sync][payload]") {
  const pb::HydrationBundle full = make_bundle(3, 40);
  const std::size_t size = full.ByteSizeLong();

  SECTION("a bundle that fits is left alone") {
    auto bundle = full;
    transport::trim_hydration_history(bundle, size);
    CHECK_FALSE(bundle.history_truncated());
    CHECK(bundle.ByteSizeLong() == size);
  }
  SECTION("only as much as needed goes, oldest first across exercises") {
    // Several limits, so that length prefixes of different widths are crossed.
    for (const std::size_t limit : {size - 1, size / 2, size / 7, std::size_t{2000}}) {
      INFO(limit);
      auto bundle = full;
      transport::trim_hydration_history(bundle, limit);
      CHECK(bundle.history_truncated());
      CHECK(bundle.ByteSizeLong() <= limit);
      CHECK(bundle.master_exercises_size() == 1);
      REQUIRE(bundle.exercise_history_size() == 3);
      std::int64_t oldest_kept = INT64_MAX;
      std::int64_t newest_dropped = 0;
      for (int i = 0; i < 3; ++i) {
        const int kept = bundle.exercise_history(i).entries_size();
        REQUIRE(kept >= 1);
        oldest_kept = std::min(
            oldest_kept, bundle.exercise_history(i).entries(kept - 1).started_at().epoch_ms());
        if (kept < 40) {
          newest_dropped = std::max(newest_dropped,
                                    full.exercise_history(i).entries(kept).started_at().epoch_ms());
        }
      }
      CHECK(newest_dropped < oldest_kept);
      // One entry more would not have fitted.
      const auto entry_bytes = full.exercise_history(0).entries(0).ByteSizeLong();
      CHECK(bundle.ByteSizeLong() + entry_bytes + 3 > limit);
    }
  }
  SECTION("lengths of three bytes are counted in full") {
    // Entries and exercises above 16,383 bytes. The limit is the exact size
    // without the two oldest entries, so a byte counted short drops a third.
    const pb::HydrationBundle large = make_bundle(1, 5, 17'000);
    auto expected = large;
    expected.set_history_truncated(true);
    expected.mutable_exercise_history(0)->mutable_entries()->DeleteSubrange(3, 2);
    auto bundle = large;
    transport::trim_hydration_history(bundle, expected.ByteSizeLong());
    CHECK(bundle.ByteSizeLong() <= expected.ByteSizeLong());
    CHECK(bundle.exercise_history(0).entries_size() == 3);
  }
  SECTION("the newest entries go last, the exercises stay") {
    auto bundle = full;
    transport::trim_hydration_history(bundle, 800);
    CHECK(bundle.history_truncated());
    REQUIRE(bundle.exercise_history_size() == 3);
    // Two entries of 300+ bytes fit: those of the two exercises trained last.
    CHECK(bundle.exercise_history(0).entries_size() == 0);
    CHECK(bundle.exercise_history(1).entries_size() == 1);
    CHECK(bundle.exercise_history(2).entries_size() == 1);
  }
  SECTION(
      "the newest entry of a rarely trained exercise outlasts younger "
      "history") {
    auto bundle = full;
    auto* rare = bundle.add_exercise_history();
    rare->set_actual_exercise_ref_id("rare");
    auto* only = rare->add_entries();
    only->set_session_id(std::string(300, 's'));
    only->mutable_started_at()->set_epoch_ms(1);  // older than everything else
    transport::trim_hydration_history(bundle, size / 2);
    CHECK(bundle.history_truncated());
    CHECK(bundle.exercise_history(3).entries_size() == 1);
  }
  SECTION("nothing but history is dropped") {
    auto bundle = full;
    transport::trim_hydration_history(bundle, 1);
    CHECK(bundle.master_exercises_size() == 1);
    CHECK(bundle.exercise_history_size() == 3);
    for (const auto& history : bundle.exercise_history()) {
      CHECK(history.entries_size() == 0);
    }
  }
}
