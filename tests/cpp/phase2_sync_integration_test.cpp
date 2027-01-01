#include <google/protobuf/message.h>
#include <google/protobuf/stubs/stringpiece.h>
#include <google/protobuf/util/json_util.h>
#include <google/protobuf/util/message_differencer.h>
#include <sqlite3.h>
#include <user/user_api.h>

#include <algorithm>
#include <atomic>
#include <boost/asio/io_context.hpp>
#include <boost/asio/ip/tcp.hpp>
#include <boost/beast/core.hpp>
#include <boost/beast/http.hpp>
#include <catch2/catch_test_macros.hpp>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <initializer_list>
#include <iostream>
#include <nlohmann/json.hpp>
#include <string>
#include <string_view>
#include <vector>

#include "catalog_api.pb.h"
#include "common.pb.h"
#include "domain.pb.h"
#include "sync_api.pb.h"

namespace {

namespace asio = boost::asio;
namespace beast = boost::beast;
namespace http = beast::http;
namespace pb = liftlab::v1;
using tcp = asio::ip::tcp;

constexpr std::string_view kProtoMime = "application/x-protobuf";
constexpr std::string_view kJsonMime = "application/json";
constexpr std::int64_t kHour = 3'600'000LL;
constexpr std::int64_t kDay = 24 * kHour;
constexpr std::string_view kBench = "ex-barbell-bench-press";
constexpr std::string_view kRow = "ex-barbell-bent-over-row";

[[nodiscard]] std::int64_t now_ms() {
  return std::chrono::duration_cast<std::chrono::milliseconds>(
             std::chrono::system_clock::now().time_since_epoch())
      .count();
}

// A real server on a loopback port with its own data directory.
class Server {
 public:
  Server() {
    static std::atomic<std::uint64_t> counter{0};
    root_ = std::filesystem::temp_directory_path() /
            ("lift_lab_phase2_int_" +
             std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()) + "_" +
             std::to_string(++counter));
    std::filesystem::create_directories(root_ / "dist");
    std::filesystem::create_directories(root_ / "data");
    write("dist/index.html", "<!doctype html><title>Lift Lab</title>");
    const nlohmann::json ui{
        {"schema_version", 1},
        {"app_name", "Lift Lab"},
        {"default_theme", "dark"},
        {"default_weight_unit", "kg"},
        {"offline_cache_version", "lift-lab-shell-v1"},
        {"api_base_path", "/api"},
        {"ws_path", "/ws"},
        {"history_window_x", 6},
        {"features",
         {{"offline_pwa", true}, {"live_ws_sync", false}, {"adaptive_micro_policy", false}}},
    };
    write("ui.json", ui.dump(2));
    const nlohmann::json app{
        {"bind_address", "127.0.0.1"},
        {"port", 0},
        {"static_dist_dir", (root_ / "dist").string()},
        {"auth_mode", "local_single_user"},
        {"max_payload_bytes", 1048576},
        {"ui_config_path", (root_ / "ui.json").string()},
    };
    write("app.json", app.dump(2));
    app_ = std::make_unique<lift_lab::App>(lift_lab::AppConfig{
        .config_path = (root_ / "app.json").string(),
        .port_override = static_cast<std::uint16_t>(0),
        .data_dir_override = (root_ / "data").string(),
        .apply_env_overrides = false,
    });
    REQUIRE(app_->start().has_value());
  }

  ~Server() {
    [[maybe_unused]] const auto stopped = app_->stop();
    std::error_code ec;
    std::filesystem::remove_all(root_, ec);
  }

  Server(const Server&) = delete;
  Server& operator=(const Server&) = delete;
  Server(Server&&) = delete;
  Server& operator=(Server&&) = delete;

  [[nodiscard]] std::uint16_t port() const { return app_->bound_port(); }

  // Runs SQL beside the server, for rows and faults the API cannot produce.
  [[nodiscard]] std::int64_t sql(const std::string& statement) const {
    sqlite3* db = nullptr;
    REQUIRE(sqlite3_open((root_ / "data" / "lift_lab.db").string().c_str(), &db) == SQLITE_OK);
    sqlite3_busy_timeout(db, 5000);
    std::int64_t first = 0;
    char* error = nullptr;
    const int rc = sqlite3_exec(
        db, statement.c_str(),
        [](void* out, int columns, char** values, char**) {
          if (columns > 0 && values[0] != nullptr) {
            *static_cast<std::int64_t*>(out) = std::stoll(values[0]);
          }
          return 0;
        },
        &first, &error);
    INFO((error != nullptr ? error : ""));
    sqlite3_free(error);
    sqlite3_close(db);
    REQUIRE(rc == SQLITE_OK);
    return first;
  }

  [[nodiscard]] std::int64_t count(const std::string& table) const {
    return sql("SELECT COUNT(*) FROM " + table + ";");
  }

 private:
  void write(const std::string& relative, const std::string& content) const {
    std::ofstream out(root_ / relative, std::ios::binary | std::ios::trunc);
    out << content;
  }

  std::filesystem::path root_;
  std::unique_ptr<lift_lab::App> app_;
};

using Response = http::response<http::string_body>;

[[nodiscard]] Response send(const Server& server, http::verb method, const std::string& target,
                            const std::string& body = {},
                            std::string_view content_type = kProtoMime,
                            std::string_view accept = kProtoMime) {
  asio::io_context ioc;
  beast::tcp_stream stream(ioc);
  stream.connect(tcp::endpoint(asio::ip::make_address("127.0.0.1"), server.port()));

  http::request<http::string_body> req{method, target, 11};
  req.set(http::field::host, "127.0.0.1");
  req.set(http::field::connection, "close");
  req.set(http::field::content_type, content_type);
  req.set(http::field::accept, accept);
  req.body() = body;
  req.prepare_payload();
  // The server may answer and close before an oversized body is written.
  beast::error_code ec;
  http::write(stream, req, ec);

  beast::flat_buffer buffer;
  Response res;
  http::read(stream, buffer, res, ec);
  return res;
}

[[nodiscard]] Response post(const Server& server, const std::string& target,
                            const google::protobuf::Message& msg) {
  std::string wire;
  REQUIRE(msg.SerializeToString(&wire));
  return send(server, http::verb::post, target, wire);
}

template <typename MsgT>
[[nodiscard]] MsgT decode(const Response& res) {
  MsgT msg;
  REQUIRE(msg.ParseFromString(res.body()));
  return msg;
}

[[nodiscard]] pb::IngestSessionBundleResponse upload(const Server& server,
                                                     const pb::IngestSessionBundleRequest& req) {
  const auto res = post(server, "/api/v1/sync/upload", req);
  INFO(res.body());
  REQUIRE(res.result() == http::status::ok);
  return decode<pb::IngestSessionBundleResponse>(res);
}

[[nodiscard]] pb::HydrationBundle hydrate(const Server& server,
                                          const std::string& program_id = {}) {
  pb::HydrationRequest req;
  if (!program_id.empty()) {
    req.set_program_id(program_id);
  }
  const auto res = post(server, "/api/v1/sync/hydrate", req);
  INFO(res.body());
  REQUIRE(res.result() == http::status::ok);
  return decode<pb::HydrationBundle>(res);
}

void expect_statuses(const google::protobuf::RepeatedPtrField<pb::IngestItemResult>& results,
                     std::initializer_list<pb::IngestItemStatus> expected) {
  std::vector<int> actual;
  for (const auto& result : results) {
    INFO(result.id() << " " << result.code() << " " << result.message());
    actual.push_back(result.status());
  }
  CHECK(actual == std::vector<int>(expected.begin(), expected.end()));
}

constexpr auto kStored = pb::INGEST_ITEM_STATUS_STORED;
constexpr auto kAlready = pb::INGEST_ITEM_STATUS_ALREADY_STORED;
constexpr auto kKept = pb::INGEST_ITEM_STATUS_KEPT_NEWER;
constexpr auto kRejected = pb::INGEST_ITEM_STATUS_REJECTED;

// An id of the length of a UUID, so that sizes are realistic.
[[nodiscard]] std::string long_id(const std::string& name) {
  return name + std::string(name.size() < 36 ? 36 - name.size() : 0, '-');
}

struct DaySpec {
  std::vector<std::string> exercises;
};

// Day d of `id` is "<id>-day-<d>", its mesocycle "<id>-meso".
void create_program(const Server& server, const std::string& id, const std::vector<DaySpec>& days,
                    int history_window_x = 6) {
  pb::CreateOrUpdateProgramRequest create;
  auto* prog = create.mutable_program();
  prog->set_id(id);
  prog->set_name("Program " + id);
  prog->set_goal("Hypertrophy");
  prog->set_status(pb::PROGRAM_STATUS_ACTIVE);
  prog->set_history_window_x(history_window_x);
  prog->mutable_created_at()->set_epoch_ms(now_ms() - (100 * kDay));
  prog->mutable_updated_at()->set_epoch_ms(now_ms() - (100 * kDay));
  for (std::size_t d = 0; d < days.size(); ++d) {
    auto* day = prog->add_split_days();
    day->set_id(id + "-day-" + std::to_string(d));
    day->set_program_id(id);
    day->set_day_index(static_cast<std::int32_t>(d));
    day->set_name("Day " + std::to_string(d));
    day->add_target_muscle_group_ids("chest");
    for (std::size_t s = 0; s < days[d].exercises.size(); ++s) {
      auto* slot = day->add_slots();
      slot->set_id(day->id() + "-slot-" + std::to_string(s));
      slot->set_split_day_id(day->id());
      slot->set_order_index(static_cast<std::int32_t>(s));
      slot->set_exercise_ref_id(days[d].exercises[s]);
      slot->set_structural_type(pb::EXERCISE_STRUCTURAL_TYPE_STANDARD);
      slot->set_target_sets(5);
      auto* range = slot->mutable_target_rep_spec()->mutable_rep_range();
      range->set_min_reps(6);
      range->set_max_reps(10);
      slot->set_weight_unit(pb::WEIGHT_UNIT_KG);
      slot->set_default_intensifier(pb::INTENSIFIER_TYPE_NONE);
      slot->set_program_comments("Control the eccentric");
    }
  }
  auto* meso = prog->mutable_active_mesocycle();
  meso->set_id(id + "-meso");
  meso->set_program_id(id);
  meso->set_cycle_number(1);
  meso->set_current_phase(pb::MESOCYCLE_PHASE_INITIAL);
  auto* weeks = meso->mutable_phase_week_plan();
  weeks->set_initial_weeks(2);
  weeks->set_intense_weeks(4);
  weeks->set_deload_weeks(1);
  weeks->set_benchmark_weeks(1);
  meso->mutable_start_date()->set_epoch_ms(now_ms() - (100 * kDay));
  meso->set_benchmark_discontinuous(true);
  const auto res = post(server, "/api/v1/programs", create);
  INFO(res.body());
  REQUIRE(res.result() == http::status::ok);
}

struct SessionSpec {
  std::string id;
  std::string program = "p";
  int day = 0;
  std::vector<std::string> exercises{std::string(kBench)};
  // Finish time; one hour before now when 0.
  std::int64_t finished = 0;
  int sets = 3;
};

[[nodiscard]] pb::WorkoutSession make_session(const SessionSpec& spec) {
  const std::int64_t finished = spec.finished != 0 ? spec.finished : now_ms() - kHour;
  pb::WorkoutSession session;
  session.set_id(spec.id);
  session.set_mesocycle_id(spec.program + "-meso");
  session.set_split_day_id(spec.program + "-day-" + std::to_string(spec.day));
  session.set_phase_tag(pb::MESOCYCLE_PHASE_INITIAL);
  session.mutable_started_at()->set_epoch_ms(finished - kHour);
  session.set_completed_at_epoch_ms(finished);
  session.set_device_id(long_id("phone"));
  session.set_sync_status(pb::SESSION_SYNC_STATUS_PENDING_SYNC);
  session.set_readiness_tag(pb::READINESS_TAG_NORMAL);
  int order = 0;
  for (const auto& ref : spec.exercises) {
    auto* exercise = session.add_exercises();
    exercise->set_id(long_id(spec.id + "-e" + std::to_string(order)));
    exercise->set_program_slot_id(long_id("slot" + std::to_string(order)));
    exercise->set_planned_exercise_ref_id(ref);
    exercise->set_actual_exercise_ref_id(ref);
    exercise->set_execution_order(order++);
    exercise->set_structural_type(pb::EXERCISE_STRUCTURAL_TYPE_STANDARD);
    auto* setup = exercise->mutable_equipment_profile_snapshot();
    setup->set_id(long_id("setup" + ref));
    setup->set_exercise_ref_id(ref);
    setup->set_profile_name("Default");
    setup->set_load_increment_kg(2.5);
    setup->mutable_attributes()->set_bench_angle_deg(30);
    for (int i = 0; i < spec.sets; ++i) {
      auto* set = exercise->add_sets();
      set->set_id(long_id(spec.id + "-e" + std::to_string(order) + "-s" + std::to_string(i)));
      set->set_set_index(i);
      set->set_set_kind(pb::SET_KIND_WORKING);
      set->set_rest_before_sec(120);
      set->set_set_duration_sec(40);
      auto* target = set->mutable_prescribed_target_snapshot();
      target->set_target_weight_kg(80);
      target->set_target_reps(8);
      target->set_target_rir(2);
      target->set_policy_version("program");
      auto* cluster = set->add_clusters();
      cluster->set_cluster_index(0);
      cluster->set_cluster_type(pb::SET_CLUSTER_TYPE_PRIMARY);
      cluster->set_weight_kg(80);
      cluster->set_weight_unit(pb::WEIGHT_UNIT_KG);
      cluster->set_reps_completed(8);
      cluster->set_rir(2);
    }
  }
  auto* note = session.add_notes();
  note->set_id(long_id(spec.id + "-n"));
  note->set_content("Felt strong, keep the same load next time.");
  note->mutable_created_at()->set_epoch_ms(finished);
  return session;
}

[[nodiscard]] pb::ScheduleAdjustment make_skip(
    const std::string& id, int day, std::int64_t created,
    pb::ScheduleResolutionMode mode = pb::SCHEDULE_RESOLUTION_MODE_SKIP_AND_CONTINUE,
    const std::string& program = "p") {
  pb::ScheduleAdjustment skip;
  skip.set_id(id);
  skip.set_mesocycle_id(program + "-meso");
  skip.set_planned_split_day_id(program + "-day-" + std::to_string(day));
  skip.set_occurred_date("2026-01-01");
  skip.set_kind(pb::SCHEDULE_ADJUSTMENT_KIND_SKIPPED_DAY);
  skip.set_resolution_mode(mode);
  skip.mutable_created_at()->set_epoch_ms(created);
  return skip;
}

[[nodiscard]] pb::PinnedNote make_note(const std::string& id, const std::string& content,
                                       std::int64_t version, std::int64_t updated) {
  pb::PinnedNote note;
  note.set_id(id);
  note.set_exercise_ref_id(std::string(kBench));
  note.set_content(content);
  note.set_status(pb::PINNED_NOTE_STATUS_ACTIVE);
  note.set_version(version);
  note.mutable_updated_at()->set_epoch_ms(updated);
  return note;
}

[[nodiscard]] pb::EquipmentSetupProfile make_setup(const std::string& id, const std::string& name,
                                                   std::int64_t version, std::int64_t updated) {
  pb::EquipmentSetupProfile setup;
  setup.set_id(id);
  setup.set_exercise_ref_id(std::string(kBench));
  setup.set_profile_name(name);
  setup.set_load_increment_kg(2.5);
  setup.set_version(version);
  setup.mutable_updated_at()->set_epoch_ms(updated);
  return setup;
}

[[nodiscard]] const pb::ExerciseHistory* history_of(const pb::HydrationBundle& bundle,
                                                    std::string_view exercise) {
  for (const auto& history : bundle.exercise_history()) {
    if (history.actual_exercise_ref_id() == exercise) {
      return &history;
    }
  }
  return nullptr;
}

[[nodiscard]] int history_size(const pb::HydrationBundle& bundle,
                               std::string_view exercise = kBench) {
  const auto* history = history_of(bundle, exercise);
  return history == nullptr ? -1 : history->entries_size();
}

[[nodiscard]] double chest_sets(const pb::HydrationBundle& bundle) {
  for (const auto& state : bundle.muscle_group_balance()) {
    if (state.muscle_group_id() == "chest") {
      return state.rolling_7d_effective_sets();
    }
  }
  return -1.0;
}

[[nodiscard]] bool has_note(const pb::HydrationBundle& bundle, std::string_view id,
                            std::string_view content) {
  for (const auto& note : bundle.pinned_notes()) {
    if (note.id() == id) {
      return note.content() == content;
    }
  }
  return false;
}

[[nodiscard]] std::vector<DaySpec> three_days() {
  return {{{std::string(kBench)}}, {{std::string(kRow)}}, {{"ex-barbell-back-squat"}}};
}

}  // namespace

// NOLINTNEXTLINE(readability-function-cognitive-complexity)
TEST_CASE("Phase 2 sync: a repeat after a lost response changes nothing", "[integration][phase2]") {
  const Server server;
  create_program(server, "p", three_days());

  pb::IngestSessionBundleRequest req;
  req.set_device_id("phone");
  *req.add_sessions() = make_session({.id = "s1"});
  *req.add_schedule_adjustments() = make_skip("k1", 1, now_ms() - (kHour / 2));
  *req.mutable_metadata_deltas()->add_pinned_notes() = make_note("n1", "brace", 1, 1000);
  *req.mutable_metadata_deltas()->add_equipment_profiles() = make_setup("e1", "Rack 2", 1, 1000);

  const auto first = upload(server, req);
  expect_statuses(first.session_results(), {kStored});
  expect_statuses(first.schedule_adjustment_results(), {kStored});
  expect_statuses(first.pinned_note_results(), {kStored});
  expect_statuses(first.equipment_profile_results(), {kStored});
  const auto before = hydrate(server);

  // The same upload again, as if the first answer never arrived. The phone's
  // sync_status is not part of the comparison.
  req.mutable_sessions(0)->set_sync_status(pb::SESSION_SYNC_STATUS_LOCAL_DRAFT);
  const auto again = upload(server, req);
  expect_statuses(again.session_results(), {kAlready});
  expect_statuses(again.schedule_adjustment_results(), {kAlready});
  // The upserts write an identical row again.
  expect_statuses(again.pinned_note_results(), {kStored});
  expect_statuses(again.equipment_profile_results(), {kStored});

  const auto after = hydrate(server);
  CHECK(server.count("workout_sessions") == 1);
  CHECK(server.count("performed_sets") == 3);
  CHECK(server.count("schedule_adjustments") == 1);
  CHECK(history_size(after) == 1);
  CHECK(chest_sets(after) == chest_sets(before));
  CHECK(after.next_split_day_id() == before.next_split_day_id());

  SECTION(
      "other content under a stored id is a conflict, and the first "
      "version stays") {
    pb::IngestSessionBundleRequest changed;
    *changed.add_sessions() = make_session({.id = "s1", .sets = 5});
    *changed.add_schedule_adjustments() = make_skip("k1", 2, now_ms());
    const auto result = upload(server, changed);
    for (const auto& item : {result.session_results(0), result.schedule_adjustment_results(0)}) {
      CHECK(item.status() == kRejected);
      CHECK(item.code() == "content_conflict");
      CHECK_FALSE(item.message().empty());
    }
    CHECK(server.count("performed_sets") == 3);
  }
}

// NOLINTNEXTLINE(readability-function-cognitive-complexity)
TEST_CASE("Phase 2 sync: a refusal names the field", "[integration][phase2]") {
  const Server server;
  create_program(server, "p", three_days());
  pb::IngestSessionBundleRequest req;
  *req.add_sessions() = make_session({.id = "bad-set"});
  req.mutable_sessions(0)
      ->mutable_exercises(0)
      ->mutable_sets(2)
      ->mutable_clusters(0)
      ->set_weight_kg(-1.0);
  for (const auto status :
       {pb::PINNED_NOTE_STATUS_UNSPECIFIED, static_cast<pb::PinnedNoteStatus>(257)}) {
    auto note = make_note("n" + std::to_string(status), "brace", 1, 1000);
    note.set_status(status);
    *req.mutable_metadata_deltas()->add_pinned_notes() = note;
  }

  const auto result = upload(server, req);
  expect_statuses(result.session_results(), {kRejected});
  CHECK(result.session_results(0).message().starts_with(
      "workout_session.exercises[0].sets[2].clusters[0].weight_kg: "));
  expect_statuses(result.pinned_note_results(), {kRejected, kRejected});
  for (const auto& item : result.pinned_note_results()) {
    CHECK(item.code() == "validation_failed");
    CHECK(item.message().starts_with("pinned_note.status: "));
  }
  CHECK(server.count("pinned_notes") == 0);
}

// NOLINTNEXTLINE(readability-function-cognitive-complexity)
TEST_CASE("Phase 2 sync: every ledger field survives the upload", "[integration][phase2]") {
  const Server server;
  create_program(server, "p", three_days());
  const std::int64_t finished = now_ms() - kHour;

  // Every field a distinct value that is not the default, so that a lost or
  // swapped mapping changes what is read back.
  pb::WorkoutSession session;
  session.set_id("round");
  session.set_mesocycle_id("p-meso");
  session.set_split_day_id("p-day-0");
  session.set_phase_tag(pb::MESOCYCLE_PHASE_INTENSE);
  session.mutable_started_at()->set_epoch_ms(finished - 5000);
  session.set_completed_at_epoch_ms(finished);
  session.set_device_id("tablet");
  session.set_readiness_tag(pb::READINESS_TAG_HIGH);
  session.add_context_tags("travel");
  session.add_context_tags("fasted");

  auto* exercise = session.add_exercises();
  exercise->set_id("round-ex");
  exercise->set_program_slot_id("slot-7");
  exercise->set_planned_exercise_ref_id(std::string(kRow));
  exercise->set_actual_exercise_ref_id(std::string(kBench));
  exercise->set_swap_reason("rack busy");
  exercise->set_superset_group_id("group-1");
  exercise->set_execution_order(3);
  exercise->set_structural_type(pb::EXERCISE_STRUCTURAL_TYPE_SUPERSET);
  exercise->set_rep_target_established(9);
  exercise->set_total_rep_pool_target(31);
  exercise->set_timer_enabled(true);
  exercise->set_joint_flag(pb::JOINT_FLAG_TIGHT);
  exercise->set_stimulus_rating(pb::STIMULUS_RATING_HIGH);

  auto* snapshot = exercise->mutable_equipment_profile_snapshot();
  snapshot->set_id("setup-1");
  snapshot->set_user_id("local_primary");
  snapshot->set_exercise_ref_id(std::string(kBench));
  snapshot->set_profile_name("Heavy day");
  snapshot->set_is_default(true);
  snapshot->set_load_increment_kg(1.25);
  snapshot->mutable_updated_at()->set_epoch_ms(4321);
  snapshot->set_version(6);
  auto* attributes = snapshot->mutable_attributes();
  attributes->set_bench_angle_deg(15.0);
  attributes->set_j_hook_height("12");
  attributes->set_safety_pin_slot("8");
  attributes->set_cable_pulley_height("3");
  attributes->set_seat_slot("4");
  attributes->set_attachment("rope");
  attributes->set_grip_width("wide");
  (*attributes->mutable_custom_kv())["pad"] = "thick";

  auto* set = exercise->add_sets();
  set->set_id("round-set");
  set->set_set_index(2);
  set->set_set_kind(pb::SET_KIND_WORKING);
  set->set_rest_before_sec(121);
  set->set_set_duration_sec(41);
  set->set_avg_rep_time_sec(2.5);
  auto* target = set->mutable_prescribed_target_snapshot();
  target->set_target_weight_kg(82.5);
  target->set_target_reps(7);
  target->set_target_rir(1.5);
  target->set_policy_version("program-3");
  auto* primary = set->add_clusters();
  primary->set_cluster_index(0);
  primary->set_cluster_type(pb::SET_CLUSTER_TYPE_PRIMARY);
  primary->set_weight_kg(81.0);
  primary->set_weight_unit(pb::WEIGHT_UNIT_LB);
  primary->set_reps_completed(6);
  primary->set_rir(0.5);
  primary->set_failure_rep_marker(11);
  primary->set_predicted_failure_rep(12);
  primary->set_intra_cluster_rest_sec(17);
  auto* follow = primary->mutable_followup_target();
  follow->set_next_cluster_type(pb::SET_CLUSTER_TYPE_DROPSET);
  follow->set_target_weight_kg(61.0);
  follow->set_target_reps(13);
  auto* drop = set->add_clusters();
  *drop = *primary;
  drop->set_cluster_index(1);
  drop->set_cluster_type(pb::SET_CLUSTER_TYPE_DROPSET);

  for (const std::string id : {"round-note-a", "round-note-b"}) {
    auto* note = session.add_notes();
    note->set_id(id);
    note->set_user_id("local_primary");
    note->set_content("text of " + id);
    note->mutable_created_at()->set_epoch_ms(finished - (id == "round-note-a" ? 2 : 1));
  }
  session.mutable_notes(1)->set_performed_exercise_id("round-ex");

  pb::ScheduleAdjustment adjustment;
  adjustment.set_id("round-adj");
  adjustment.set_user_id("local_primary");
  adjustment.set_mesocycle_id("p-meso");
  adjustment.set_planned_split_day_id("p-day-2");
  adjustment.set_occurred_date("2026-03-04");
  adjustment.set_kind(pb::SCHEDULE_ADJUSTMENT_KIND_MUSCLE_GROUP_OVERRIDE);
  adjustment.set_resolution_mode(pb::SCHEDULE_RESOLUTION_MODE_REPLACE_MUSCLE_GROUP);
  adjustment.set_replaced_muscle_group_id("chest");
  adjustment.set_substitute_muscle_group_id("lats");
  adjustment.set_reason("sore");
  adjustment.set_apply_to_future_proposal_flag(true);
  adjustment.mutable_created_at()->set_epoch_ms(finished - 3);

  pb::IngestSessionBundleRequest req;
  *req.add_sessions() = session;
  *req.add_schedule_adjustments() = adjustment;
  const auto result = upload(server, req);
  expect_statuses(result.session_results(), {kStored});
  expect_statuses(result.schedule_adjustment_results(), {kStored});

  // What hydration does not send back.
  const std::string done = std::to_string(finished);
  CHECK(server.sql("SELECT COUNT(*) FROM workout_sessions WHERE user_id = "
                   "'local_primary'"
                   " AND id = 'round' AND mesocycle_id = 'p-meso' AND "
                   "split_day_id = 'p-day-0'"
                   " AND phase_tag = 2 AND started_at_epoch_ms = " +
                   std::to_string(finished - 5000) + " AND completed_at_epoch_ms = " + done +
                   " AND device_id = 'tablet' AND readiness_tag = 3"
                   " AND context_tags_json = '[\"travel\",\"fasted\"]';") == 1);
  CHECK(server.sql("SELECT COUNT(*) FROM performed_sets WHERE id = 'round-set'"
                   " AND performed_exercise_id = 'round-ex';") == 1);
  CHECK(server.sql("SELECT COUNT(*) FROM schedule_adjustments WHERE user_id = "
                   "'local_primary'"
                   " AND id = 'round-adj' AND mesocycle_id = 'p-meso'"
                   " AND planned_split_day_id = 'p-day-2' AND occurred_date = "
                   "'2026-03-04'"
                   " AND kind = 2 AND resolution_mode = 4 AND replaced_muscle_group_id "
                   "= 'chest'"
                   " AND substitute_muscle_group_id = 'lats' AND reason = 'sore'"
                   " AND apply_to_future_proposal_flag = 1 AND created_at_epoch_ms = " +
                   std::to_string(finished - 3) + ";") == 1);

  const auto bundle = hydrate(server, "p");
  const auto* history = history_of(bundle, kBench);
  REQUIRE(history != nullptr);
  REQUIRE(history->entries_size() == 1);
  const auto& entry = history->entries(0);
  CHECK(entry.session_id() == "round");
  CHECK(entry.mesocycle_id() == "p-meso");
  CHECK(entry.split_day_id() == "p-day-0");
  CHECK(entry.phase_tag() == pb::MESOCYCLE_PHASE_INTENSE);
  CHECK(entry.started_at().epoch_ms() == finished - 5000);

  pb::PerformedExercise expected = session.exercises(0);
  expected.mutable_sets(0)->clear_id();
  INFO(entry.exercise().DebugString());
  CHECK(google::protobuf::util::MessageDifferencer::Equals(entry.exercise(), expected));

  REQUIRE(entry.notes_size() == 2);
  for (int i = 0; i < 2; ++i) {
    pb::SessionLogNote note = session.notes(i);
    note.set_session_id("round");
    INFO(entry.notes(i).DebugString());
    CHECK(google::protobuf::util::MessageDifferencer::Equals(entry.notes(i), note));
  }

  // Parent and owner ids are filled in by the server; one that names another is
  // refused, so none is dropped on the way in.
  pb::IngestSessionBundleRequest strays;
  for (const std::string id :
       {"parent-ex", "parent-set", "parent-note", "owner-note", "owner-setup"}) {
    *strays.add_sessions() = make_session({.id = id});
  }
  strays.mutable_sessions(0)->mutable_exercises(0)->set_session_id("elsewhere");
  strays.mutable_sessions(1)->mutable_exercises(0)->mutable_sets(0)->set_performed_exercise_id(
      "elsewhere");
  strays.mutable_sessions(2)->mutable_notes(0)->set_session_id("elsewhere");
  strays.mutable_sessions(3)->mutable_notes(0)->set_user_id("other");
  strays.mutable_sessions(4)
      ->mutable_exercises(0)
      ->mutable_equipment_profile_snapshot()
      ->set_user_id("other");
  adjustment.set_id("owner-adj");
  adjustment.set_user_id("other");
  *strays.add_schedule_adjustments() = adjustment;
  const auto refused = upload(server, strays);
  expect_statuses(refused.session_results(),
                  {kRejected, kRejected, kRejected, kRejected, kRejected});
  expect_statuses(refused.schedule_adjustment_results(), {kRejected});
}

// NOLINTNEXTLINE(readability-function-cognitive-complexity)
TEST_CASE("Phase 2 sync: the newest metadata row wins", "[integration][phase2]") {
  const Server server;
  create_program(server, "p", three_days());
  const auto send_rows = [&server](const std::string& text, std::int64_t version,
                                   std::int64_t updated, bool dismissed = false) {
    pb::IngestSessionBundleRequest req;
    auto note = make_note("n1", text, version, updated);
    if (dismissed) {
      note.set_status(pb::PINNED_NOTE_STATUS_DISMISSED);
    }
    *req.mutable_metadata_deltas()->add_pinned_notes() = note;
    *req.mutable_metadata_deltas()->add_equipment_profiles() =
        make_setup("e1", text, version, updated);
    return upload(server, req);
  };
  const auto setup_name = [&server]() -> std::string {
    const auto bundle = hydrate(server);
    for (const auto& profile : bundle.equipment_profiles()) {
      if (profile.id() == "e1") {
        return profile.profile_name();
      }
    }
    return {};
  };

  expect_statuses(send_rows("two", 2, 2000).pinned_note_results(), {kStored});

  // A lower version loses even when its clock is later.
  const auto older = send_rows("one", 1, 9000);
  expect_statuses(older.pinned_note_results(), {kKept});
  expect_statuses(older.equipment_profile_results(), {kKept});
  CHECK(has_note(hydrate(server), "n1", "two"));
  CHECK(setup_name() == "two");

  // The same version with a later time wins.
  expect_statuses(send_rows("two-b", 2, 3000).equipment_profile_results(), {kStored});
  CHECK(has_note(hydrate(server), "n1", "two-b"));
  CHECK(setup_name() == "two-b");

  expect_statuses(send_rows("gone", 3, 4000, true).pinned_note_results(), {kStored});
  CHECK_FALSE(has_note(hydrate(server), "n1", "gone"));
  CHECK_FALSE(has_note(hydrate(server), "n1", "two-b"));

  // A refusal by the upsert keeps its reason.
  pb::IngestSessionBundleRequest bad;
  auto moved = make_setup("e1", "moved", 9, 9000);
  moved.set_exercise_ref_id(std::string(kRow));
  *bad.mutable_metadata_deltas()->add_equipment_profiles() = moved;
  *bad.mutable_metadata_deltas()->add_pinned_notes() = make_note("n2", "", 1, 1);
  const auto result = upload(server, bad);
  for (const auto& item : {result.equipment_profile_results(0), result.pinned_note_results(0)}) {
    CHECK(item.status() == kRejected);
    CHECK(item.code() == "validation_failed");
    CHECK_FALSE(item.message().empty());
  }
}

// NOLINTNEXTLINE(readability-function-cognitive-complexity)
TEST_CASE("Phase 2 sync: the bundle carries the history and the catalog", "[integration][phase2]") {
  const Server server;
  create_program(server, "p", three_days());
  create_program(server, "q", {{{std::string(kBench)}}});

  // Every optional field of the history set, to prove that none is lost.
  const std::int64_t finished = now_ms() - kHour;
  auto full = make_session({.id = "full",
                            .exercises = {std::string(kBench), std::string(kRow)},
                            .finished = finished,
                            .sets = 2});
  full.add_context_tags("travel");
  auto* bench = full.mutable_exercises(0);
  bench->set_swap_reason("rack busy");
  bench->set_superset_group_id("g1");
  bench->set_rep_target_established(8);
  bench->set_total_rep_pool_target(30);
  bench->set_timer_enabled(true);
  bench->set_joint_flag(pb::JOINT_FLAG_TIGHT);
  bench->set_stimulus_rating(pb::STIMULUS_RATING_HIGH);
  bench->mutable_equipment_profile_snapshot()->mutable_attributes()->set_seat_slot("4");
  (*bench->mutable_equipment_profile_snapshot()->mutable_attributes()->mutable_custom_kv())["a"] =
      "b";
  auto* set = bench->mutable_sets(0);
  set->set_avg_rep_time_sec(2.5);
  auto* cluster = set->mutable_clusters(0);
  cluster->set_failure_rep_marker(9);
  cluster->set_predicted_failure_rep(10);
  cluster->set_intra_cluster_rest_sec(15);
  auto* follow = cluster->mutable_followup_target();
  follow->set_next_cluster_type(pb::SET_CLUSTER_TYPE_DROPSET);
  follow->set_target_weight_kg(60);
  follow->set_target_reps(8);
  for (int i = 0; i < 2; ++i) {
    auto* note = full.add_notes();
    note->set_id("on-exercise-" + std::to_string(i));
    note->set_performed_exercise_id(full.exercises(i).id());
    note->set_content("exercise note");
    note->mutable_created_at()->set_epoch_ms(finished);
  }

  pb::IngestSessionBundleRequest req;
  *req.add_sessions() = full;
  *req.add_sessions() =
      make_session({.id = "older", .program = "q", .finished = finished - (3 * kDay)});
  auto skip = make_skip("k1", 1, finished - kDay);
  skip.set_reason("ill");
  *req.add_schedule_adjustments() = skip;
  *req.mutable_metadata_deltas()->add_equipment_profiles() = make_setup("e1", "Rack 2", 1, 1000);
  *req.mutable_metadata_deltas()->add_pinned_notes() = make_note("n1", "brace", 1, 1000);
  expect_statuses(upload(server, req).session_results(), {kStored, kStored});
  CHECK(server.sql("SELECT COUNT(*) FROM schedule_adjustments WHERE reason = 'ill';") == 1);

  pb::UpsertUserExerciseOverlayRequest archive;
  auto* overlay = archive.mutable_overlay();
  overlay->set_exercise_ref_id(std::string(kRow));
  overlay->set_master_exercise_id(std::string(kRow));
  overlay->set_is_archived(true);
  overlay->set_version(1);
  std::string wire;
  REQUIRE(archive.SerializeToString(&wire));
  const auto archived = send(server, http::verb::put, "/api/v1/registry/exercises/overlay", wire);
  INFO(archived.body());
  REQUIRE(archived.result() == http::status::ok);

  const auto bundle = hydrate(server, "p");
  CHECK(bundle.hydration_epoch().epoch_ms() >= finished);
  CHECK(bundle.active_programs_size() == 2);
  CHECK(bundle.program().split_days_size() == 3);
  CHECK(bundle.program().active_mesocycle().id() == "p-meso");
  CHECK(bundle.master_exercises_size() == 32);
  CHECK(bundle.muscle_groups_size() == 14);
  REQUIRE(bundle.equipment_profiles_size() == 1);
  CHECK(bundle.equipment_profiles(0).id() == "e1");
  CHECK(has_note(bundle, "n1", "brace"));
  REQUIRE(bundle.overlays_size() == 1);
  CHECK(bundle.overlays(0).is_archived());
  CHECK_FALSE(bundle.has_micro_policy());
  // The archived row is in the program, so its history still comes.
  CHECK(history_size(bundle, kRow) == 1);

  // Both programs, newest first.
  const auto* history = history_of(bundle, kBench);
  REQUIRE(history != nullptr);
  REQUIRE(history->entries_size() == 2);
  CHECK(history->entries(1).session_id() == "older");
  CHECK(history->entries(1).mesocycle_id() == "q-meso");
  const auto& entry = history->entries(0);
  CHECK(entry.session_id() == "full");
  CHECK(entry.mesocycle_id() == "p-meso");
  CHECK(entry.split_day_id() == "p-day-0");
  CHECK(entry.phase_tag() == pb::MESOCYCLE_PHASE_INITIAL);
  CHECK(entry.started_at().epoch_ms() == full.started_at().epoch_ms());

  pb::PerformedExercise expected = full.exercises(0);
  auto* snapshot = expected.mutable_equipment_profile_snapshot();
  snapshot->set_user_id("local_primary");
  snapshot->mutable_updated_at()->set_epoch_ms(0);
  for (auto& performed : *expected.mutable_sets()) {
    performed.clear_id();
  }
  INFO(entry.exercise().DebugString());
  INFO(expected.DebugString());
  CHECK(google::protobuf::util::MessageDifferencer::Equals(entry.exercise(), expected));

  // The note on the whole session and the one on this exercise, not the
  // other's.
  std::vector<std::string> notes;
  for (const auto& note : entry.notes()) {
    notes.push_back(note.id());
  }
  std::ranges::sort(notes);
  CHECK(notes == std::vector<std::string>{long_id("full-n"), "on-exercise-0"});
}

TEST_CASE("Phase 2 sync: a missed lift is kept but adds no sets", "[integration][phase2]") {
  const Server server;
  create_program(server, "p", three_days());
  const std::int64_t base = now_ms() - (10 * kHour);
  pb::IngestSessionBundleRequest req;
  *req.add_sessions() = make_session({.id = "s1", .day = 0, .finished = base});
  expect_statuses(upload(server, req).session_results(), {kStored});
  const auto before = hydrate(server);

  pb::IngestSessionBundleRequest missed;
  *missed.add_sessions() = make_session({.id = "s2", .day = 1, .finished = base + kHour});
  for (auto& set : *missed.mutable_sessions(0)->mutable_exercises(0)->mutable_sets()) {
    set.mutable_clusters(0)->set_reps_completed(0);
  }
  expect_statuses(upload(server, missed).session_results(), {kStored});
  const auto after = hydrate(server);
  CHECK(history_size(after) == history_size(before) + 1);
  CHECK(chest_sets(after) == chest_sets(before));
  CHECK(after.next_split_day_id() == "p-day-2");

  // Reps left out are not a missed lift.
  pb::IngestSessionBundleRequest unknown;
  *unknown.add_sessions() = make_session({.id = "s3", .day = 2, .finished = base + (2 * kHour)});
  unknown.mutable_sessions(0)
      ->mutable_exercises(0)
      ->mutable_sets(0)
      ->mutable_clusters(0)
      ->clear_reps_completed();
  const auto refused = upload(server, unknown);
  expect_statuses(refused.session_results(), {kRejected});
  CHECK(refused.session_results(0).message().starts_with(
      "workout_session.exercises[0].sets[0].clusters[0].reps_completed: "));
}

// NOLINTNEXTLINE(readability-function-cognitive-complexity)
TEST_CASE("Phase 2 sync: next day and skipped days", "[integration][phase2]") {
  const Server server;
  create_program(server, "p", three_days());
  const std::int64_t base = now_ms() - (10 * kHour);
  CHECK(hydrate(server).next_split_day_id() == "p-day-0");

  pb::IngestSessionBundleRequest req;
  *req.add_sessions() = make_session({.id = "s1", .day = 0, .finished = base});
  expect_statuses(upload(server, req).session_results(), {kStored});
  const auto trained = hydrate(server);
  CHECK(trained.next_split_day_id() == "p-day-1");

  const auto skip = [&server](const std::string& id, int day, std::int64_t created,
                              pb::ScheduleResolutionMode mode) {
    pb::IngestSessionBundleRequest one;
    *one.add_schedule_adjustments() = make_skip(id, day, created, mode);
    expect_statuses(upload(server, one).schedule_adjustment_results(), {kStored});
    return hydrate(server);
  };
  const auto skipped = skip("k1", 1, base + kHour, pb::SCHEDULE_RESOLUTION_MODE_SKIP_AND_CONTINUE);
  CHECK(skipped.next_split_day_id() == "p-day-2");
  // A skipped day adds no session, no history and no sets.
  CHECK(server.count("workout_sessions") == 1);
  CHECK(history_size(skipped) == 1);
  CHECK(history_size(skipped, kRow) == 0);
  CHECK(chest_sets(skipped) == chest_sets(trained));

  CHECK(skip("k2", 2, base + (2 * kHour), pb::SCHEDULE_RESOLUTION_MODE_SHIFT_SCHEDULE)
            .next_split_day_id() == "p-day-2");

  pb::IngestSessionBundleRequest override_req;
  auto swapped =
      make_skip("k3", 0, base + (3 * kHour), pb::SCHEDULE_RESOLUTION_MODE_REPLACE_MUSCLE_GROUP);
  swapped.set_kind(pb::SCHEDULE_ADJUSTMENT_KIND_MUSCLE_GROUP_OVERRIDE);
  swapped.set_replaced_muscle_group_id("chest");
  swapped.set_substitute_muscle_group_id("lats");
  *override_req.add_schedule_adjustments() = swapped;
  expect_statuses(upload(server, override_req).schedule_adjustment_results(), {kStored});
  CHECK(hydrate(server).next_split_day_id() == "p-day-2");

  pb::IngestSessionBundleRequest last;
  *last.add_sessions() = make_session({.id = "s2", .day = 2, .finished = base + (6 * kHour)});
  expect_statuses(upload(server, last).session_results(), {kStored});
  CHECK(hydrate(server).next_split_day_id() == "p-day-0");
}

TEST_CASE("Phase 2 sync: the bundle lists the recent workouts", "[integration][phase2]") {
  const Server server;
  create_program(server, "p", three_days());
  create_program(server, "q", {{{std::string(kBench)}}});
  CHECK(hydrate(server).recent_sessions_size() == 0);

  const std::int64_t finished = now_ms() - kHour;
  pb::IngestSessionBundleRequest req;
  auto two = make_session(
      {.id = "new", .exercises = {std::string(kBench), std::string(kRow)}, .finished = finished});
  two.mutable_exercises(1)->mutable_sets(0)->set_set_kind(pb::SET_KIND_WARMUP);
  *req.add_sessions() = two;
  *req.add_sessions() =
      make_session({.id = "other", .program = "q", .finished = finished - kDay, .sets = 2});
  *req.add_sessions() = make_session({.id = "old", .finished = finished - (9 * kDay)});
  expect_statuses(upload(server, req).session_results(), {kStored, kStored, kStored});

  // Two active programs and no choice: the list is there all the same.
  const auto bundle = hydrate(server);
  CHECK_FALSE(bundle.has_program());
  REQUIRE(bundle.recent_sessions_size() == 2);
  const auto& recent = bundle.recent_sessions(0);
  CHECK(recent.session_id() == "new");
  CHECK(recent.mesocycle_id() == "p-meso");
  CHECK(recent.split_day_id() == "p-day-0");
  CHECK(recent.split_day_name() == "Day 0");
  CHECK(recent.program_name() == "Program p");
  CHECK(recent.started_at().epoch_ms() == finished - kHour);
  CHECK(recent.completed_at().epoch_ms() == finished);
  CHECK(recent.exercise_count() == 2);
  CHECK(recent.working_set_count() == 5);
  CHECK(bundle.recent_sessions(1).program_name() == "Program q");
  CHECK(bundle.recent_sessions(1).working_set_count() == 2);

  // An archived program still names its workouts.
  (void)server.sql("UPDATE programs SET status = " +
                   std::to_string(static_cast<int>(pb::PROGRAM_STATUS_ARCHIVED)) +
                   " WHERE id = 'q';");
  const auto archived = hydrate(server);
  CHECK(archived.active_programs_size() == 1);
  REQUIRE(archived.recent_sessions_size() == 2);
  CHECK(archived.recent_sessions(1).program_name() == "Program q");
  CHECK(archived.recent_sessions(1).split_day_name() == "Day 0");

  const auto json =
      send(server, http::verb::post, "/api/v1/sync/hydrate", "{}", kJsonMime, kJsonMime);
  CHECK(nlohmann::json::parse(json.body()).at("recentSessions").size() == 2);
}

TEST_CASE("Phase 2 sync: a wrong phone clock holds nothing back", "[integration][phase2]") {
  const Server server;
  create_program(server, "p", three_days());

  pb::IngestSessionBundleRequest future;
  *future.add_sessions() =
      make_session({.id = "far", .day = 1, .finished = now_ms() + (30 * kDay)});
  *future.add_schedule_adjustments() = make_skip("k-far", 2, now_ms() + (30 * kDay));
  expect_statuses(upload(server, future).session_results(), {kStored});
  auto bundle = hydrate(server);
  CHECK(bundle.next_split_day_id() == "p-day-0");
  CHECK(chest_sets(bundle) == 0.0);

  pb::IngestSessionBundleRequest near;
  *near.add_sessions() =
      make_session({.id = "near", .day = 0, .finished = now_ms() + (20 * kHour)});
  expect_statuses(upload(server, near).session_results(), {kStored});
  bundle = hydrate(server);
  CHECK(bundle.next_split_day_id() == "p-day-1");
  CHECK(chest_sets(bundle) == 3.0);
}

// NOLINTNEXTLINE(readability-function-cognitive-complexity)
TEST_CASE("Phase 2 sync: other users stay invisible", "[integration][phase2]") {
  const Server server;
  create_program(server, "p", three_days());
  // Rows of another user, written beside the server.
  (void)server.sql(
      "INSERT INTO programs SELECT 'other', 'theirs', name, goal, "
      "status, history_window_x,"
      " 'theirs-meso', created_at_epoch_ms, updated_at_epoch_ms, "
      "version FROM programs;"
      "INSERT INTO mesocycles SELECT 'other', 'theirs-meso', "
      "'theirs', cycle_number, current_phase,"
      " initial_weeks, intense_weeks, deload_weeks, "
      "benchmark_weeks, start_date_epoch_ms,"
      " end_date_epoch_ms, benchmark_discontinuous, "
      "updated_at_epoch_ms FROM mesocycles;"
      "INSERT INTO pinned_notes VALUES('other', 'secret', "
      "'ex-barbell-bench-press', NULL, 'x', 1,"
      " 1, 1);");

  const auto bundle = hydrate(server, "theirs");
  CHECK(bundle.program().id() == "p");
  CHECK(bundle.active_programs_size() == 1);
  CHECK(bundle.pinned_notes_size() == 0);

  pb::HydrationRequest spoofed_hydrate;
  spoofed_hydrate.set_user_id("other");
  pb::IngestSessionBundleRequest spoofed_upload;
  spoofed_upload.set_user_id("other");
  *spoofed_upload.add_sessions() = make_session({.id = "s1"});
  for (const auto& res : {post(server, "/api/v1/sync/hydrate", spoofed_hydrate),
                          post(server, "/api/v1/sync/upload", spoofed_upload)}) {
    CHECK(res.result() == http::status::forbidden);
    CHECK(decode<pb::CatalogApiErrorResponse>(res).error().code() ==
          pb::ERROR_CODE_PERMISSION_DENIED);
  }
  CHECK(server.count("workout_sessions") == 0);

  pb::IngestSessionBundleRequest req;
  req.set_user_id("local_primary");
  auto foreign = make_session({.id = "s2"});
  foreign.set_user_id("other");
  *req.add_sessions() = foreign;
  *req.add_sessions() = make_session({.id = "s3", .program = "theirs"});
  const auto result = upload(server, req);
  expect_statuses(result.session_results(), {kRejected, kRejected});
  CHECK(result.session_results(0).code() == "validation_failed");
  CHECK(result.session_results(1).code() == "mesocycle_not_found");
  CHECK(server.count("workout_sessions") == 0);
}

TEST_CASE("Phase 2 sync: a session with an unknown exercise is refused", "[integration][phase2]") {
  const Server server;
  create_program(server, "p", three_days());
  pb::IngestSessionBundleRequest req;
  *req.add_sessions() = make_session({.id = "bad", .exercises = {"ex-made-up"}});
  *req.add_sessions() = make_session({.id = "good"});
  const auto result = upload(server, req);
  expect_statuses(result.session_results(), {kRejected, kStored});
  CHECK(result.session_results(0).code() == "validation_failed");
  CHECK(server.count("workout_sessions") == 1);
  const auto bundle = hydrate(server);
  CHECK(history_size(bundle) == 1);
  CHECK(chest_sets(bundle) == 3.0);

  // An enum value this server does not know is refused, not stored as something
  // else.
  pb::IngestSessionBundleRequest newer;
  auto odd = make_session({.id = "odd"});
  odd.set_phase_tag(static_cast<pb::MesocyclePhase>(257));
  *newer.add_sessions() = odd;
  CHECK(upload(server, newer).session_results(0).code() == "validation_failed");
}

// NOLINTNEXTLINE(readability-function-cognitive-complexity)
TEST_CASE("Phase 2 sync: a late upload for a deleted program", "[integration][phase2]") {
  const Server server;
  create_program(server, "p", three_days());
  create_program(server, "gone", three_days());
  pb::DeleteProgramRequest del;
  del.set_version(1);
  REQUIRE(post(server, "/api/v1/programs/gone/delete", del).result() == http::status::ok);

  pb::IngestSessionBundleRequest req;
  *req.add_sessions() = make_session({.id = "late", .program = "gone"});
  *req.add_sessions() = make_session({.id = "live"});
  *req.add_schedule_adjustments() =
      make_skip("late-skip", 0, now_ms(), pb::SCHEDULE_RESOLUTION_MODE_SKIP_AND_CONTINUE, "gone");
  *req.mutable_metadata_deltas()->add_pinned_notes() = make_note("n1", "kept", 1, 1);
  for (int attempt = 0; attempt < 2; ++attempt) {
    const auto result = upload(server, req);
    CHECK(result.session_results(0).status() == kRejected);
    CHECK(result.session_results(0).code() == "mesocycle_not_found");
    CHECK(result.session_results(1).status() == (attempt == 0 ? kStored : kAlready));
    CHECK(result.schedule_adjustment_results(0).code() == "mesocycle_not_found");
    expect_statuses(result.pinned_note_results(), {kStored});
  }
  CHECK(server.count("workout_sessions") == 1);
  CHECK(server.count("schedule_adjustments") == 0);
}

TEST_CASE("Phase 2 sync: a temporary fault is 5xx and never a rejection", "[integration][phase2]") {
  const Server server;
  create_program(server, "p", three_days());
  (void)server.sql(
      "CREATE TRIGGER fail_one BEFORE INSERT ON workout_sessions "
      "WHEN NEW.id = 'second' "
      "BEGIN SELECT RAISE(ABORT, 'disk on fire'); END;");
  pb::IngestSessionBundleRequest req;
  *req.add_sessions() = make_session({.id = "first"});
  *req.add_sessions() = make_session({.id = "second"});

  const auto res = post(server, "/api/v1/sync/upload", req);
  REQUIRE(res.result() == http::status::internal_server_error);
  const auto error = decode<pb::CatalogApiErrorResponse>(res).error();
  CHECK(error.code() == pb::ERROR_CODE_INTERNAL);
  CHECK(error.message() == "internal server error");
  CHECK(res.body().find("disk on fire") == std::string::npos);

  (void)server.sql("DROP TRIGGER fail_one;");
  expect_statuses(upload(server, req).session_results(), {kAlready, kStored});
}

// NOLINTNEXTLINE(readability-function-cognitive-complexity)
TEST_CASE("Phase 2 sync: routes, limits and formats", "[integration][phase2]") {
  const Server server;
  create_program(server, "p", three_days());

  const auto health = send(server, http::verb::get, "/health", {}, kJsonMime, kJsonMime);
  CHECK(nlohmann::json::parse(health.body()).at("healthy_systems") == 5);

  for (const auto* target : {"/api/v1/sync/hydrate", "/api/v1/sync/upload"}) {
    INFO(target);
    for (const auto method : {http::verb::get, http::verb::put, http::verb::delete_}) {
      const auto res = send(server, method, target);
      CHECK(res.result() == http::status::method_not_allowed);
      CHECK(res[http::field::allow] == "POST");
    }
    CHECK(send(server, http::verb::post, target, "\xff\xff").result() == http::status::bad_request);
    CHECK(send(server, http::verb::post, target, std::string(2'000'000, ' '), kJsonMime).result() ==
          http::status::payload_too_large);
  }
  CHECK(send(server, http::verb::post, "/api/v1/sync/other").result() == http::status::not_found);
  CHECK(send(server, http::verb::post, "/api/v1/sync").result() == http::status::not_found);

  const auto too_many = [&server](const pb::IngestSessionBundleRequest& req,
                                  std::string_view field) {
    const auto res = post(server, "/api/v1/sync/upload", req);
    CHECK(res.result() == http::status::bad_request);
    const auto error = decode<pb::CatalogApiErrorResponse>(res);
    REQUIRE(error.field_errors_size() == 1);
    CHECK(error.field_errors(0).field_path() == field);
  };
  pb::IngestSessionBundleRequest sessions;
  for (int i = 0; i < 21; ++i) {
    *sessions.add_sessions() = make_session({.id = "s" + std::to_string(i), .sets = 1});
  }
  too_many(sessions, "sessions");
  pb::IngestSessionBundleRequest adjustments;
  for (int i = 0; i < 101; ++i) {
    *adjustments.add_schedule_adjustments() = make_skip("k" + std::to_string(i), 0, now_ms());
  }
  too_many(adjustments, "schedule_adjustments");
  pb::IngestSessionBundleRequest deltas;
  for (int i = 0; i < 101; ++i) {
    const std::string n = std::to_string(i);
    if (i < 50) {
      *deltas.mutable_metadata_deltas()->add_pinned_notes() = make_note("n" + n, "x", 1, 1);
    } else {
      *deltas.mutable_metadata_deltas()->add_equipment_profiles() = make_setup("e" + n, "x", 1, 1);
    }
  }
  too_many(deltas, "metadata_deltas");
  CHECK(server.count("workout_sessions") == 0);
  CHECK(server.count("schedule_adjustments") == 0);
  CHECK(server.count("pinned_notes") == 0);

  // At the limits everything is taken.
  sessions.mutable_sessions()->DeleteSubrange(20, 1);
  adjustments.mutable_schedule_adjustments()->DeleteSubrange(100, 1);
  deltas.mutable_metadata_deltas()->mutable_equipment_profiles()->DeleteSubrange(50, 1);
  CHECK(upload(server, sessions).session_results_size() == 20);
  CHECK(upload(server, adjustments).schedule_adjustment_results_size() == 100);
  CHECK(upload(server, deltas).equipment_profile_results_size() == 50);

  // The /api/v1 header rules hold here too.
  CHECK(send(server, http::verb::post, "/api/v1/sync/upload", "{}", "text/plain").result() ==
        http::status::unsupported_media_type);

  // ProtoJSON in and out.
  const auto json = send(server, http::verb::post, "/api/v1/sync/hydrate",
                         R"({"userId":"local_primary","programId":"p"})", kJsonMime, kJsonMime);
  REQUIRE(json.result() == http::status::ok);
  const auto body = nlohmann::json::parse(json.body());
  CHECK(body.at("program").at("id") == "p");
  CHECK(body.contains("nextSplitDayId"));
  CHECK_FALSE(body.contains("microPolicy"));
}

// NOLINTNEXTLINE(readability-function-cognitive-complexity)
TEST_CASE("Phase 2 sync: bundle size and latency", "[integration][phase2][budget]") {
  const Server server;

  // 5 days of 7 different exercises: the 32 seeded ones and three more.
  auto seeded = decode<pb::ListExercisesResponse>(
      send(server, http::verb::get, "/api/v1/registry/exercises"));
  std::vector<std::string> exercises;
  for (const auto& exercise : seeded.master_exercises()) {
    exercises.push_back(exercise.id());
  }
  for (int i = 0; i < 3; ++i) {
    pb::AppendMasterExerciseRequest append;
    *append.mutable_exercise() = seeded.master_exercises(0);
    append.mutable_exercise()->set_id("ex-extra-" + std::to_string(i));
    append.mutable_exercise()->set_canonical_name("Extra press " + std::to_string(i));
    REQUIRE(post(server, "/api/v1/registry/exercises/master", append).result() ==
            http::status::created);
    exercises.push_back(append.exercise().id());
  }
  REQUIRE(exercises.size() == 35);
  std::vector<DaySpec> days(5);
  for (std::size_t i = 0; i < exercises.size(); ++i) {
    days[i / 7].exercises.push_back(exercises[i]);
  }
  create_program(server, "p", days, 6);

  const auto timed = [](const auto& call) {
    const auto start = std::chrono::steady_clock::now();
    auto result = call();
    const auto elapsed =
        std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - start);
    return std::pair{std::move(result), elapsed.count()};
  };

  // 20 weeks: every day 20 times, in uploads of 20 sessions.
  double slowest_upload = 0.0;
  std::size_t upload_bytes = 0;
  const std::int64_t first = now_ms() - (141 * kDay);
  for (int batch = 0; batch < 5; ++batch) {
    pb::IngestSessionBundleRequest req;
    for (int i = 0; i < 20; ++i) {
      const int n = (batch * 20) + i;
      *req.add_sessions() =
          make_session({.id = long_id("s" + std::to_string(n)),
                        .day = n % 5,
                        .exercises = days[static_cast<std::size_t>(n % 5)].exercises,
                        .finished = first + ((n * std::int64_t{7} * kDay) / 5),
                        .sets = 5});
    }
    upload_bytes = req.ByteSizeLong();
    const auto [response, ms] = timed([&] { return upload(server, req); });
    CHECK(response.session_results_size() == 20);
    for (const auto& result : response.session_results()) {
      REQUIRE(result.status() == kStored);
    }
    slowest_upload = std::max(slowest_upload, ms);
  }

  const auto [typical, typical_ms] = timed([&] { return hydrate(server); });
  REQUIRE(typical.exercise_history_size() == 35);
  for (const auto& history : typical.exercise_history()) {
    CHECK(history.entries_size() == 6);
  }
  CHECK_FALSE(typical.history_truncated());
  CHECK(typical.recent_sessions_size() > 0);
  CHECK(typical.ByteSizeLong() < std::size_t{250} * 1024);
  CHECK(typical_ms < 1000.0);

  // The same data with X = 20 does not fit.
  auto current =
      decode<pb::GetProgramResponse>(send(server, http::verb::get, "/api/v1/programs/p"));
  pb::CreateOrUpdateProgramRequest wider;
  *wider.mutable_program() = current.program();
  wider.mutable_program()->set_history_window_x(20);
  REQUIRE(post(server, "/api/v1/programs", wider).result() == http::status::ok);

  const auto [full, full_ms] = timed([&] { return hydrate(server); });
  CHECK(full.history_truncated());
  CHECK(full.ByteSizeLong() <= std::size_t{512} * 1024);
  CHECK(full.ByteSizeLong() > std::size_t{500} * 1024);
  CHECK(full_ms < 1000.0);
  int entries = 0;
  REQUIRE(full.exercise_history_size() == 35);
  for (const auto& history : full.exercise_history()) {
    CHECK(history.entries_size() > 6);
    entries += history.entries_size();
  }
  CHECK(full.master_exercises_size() == 35);
  CHECK(full.muscle_group_balance_size() == typical.muscle_group_balance_size());

  // The largest upload allowed, in one request: every limit reached at once.
  pb::IngestSessionBundleRequest largest;
  for (int i = 0; i < 20; ++i) {
    *largest.add_sessions() =
        make_session({.id = long_id("max" + std::to_string(i)),
                      .day = i % 5,
                      .exercises = days[static_cast<std::size_t>(i % 5)].exercises,
                      .sets = 5});
  }
  for (int i = 0; i < 100; ++i) {
    *largest.add_schedule_adjustments() = make_skip("max-skip" + std::to_string(i), 0, now_ms());
  }
  for (int i = 0; i < 100; ++i) {
    *largest.mutable_metadata_deltas()->add_pinned_notes() =
        make_note("max-note" + std::to_string(i), "x", 1, 1);
  }
  const auto [largest_result, largest_ms] = timed([&] { return upload(server, largest); });
  CHECK(largest_result.pinned_note_results_size() == 100);
  CHECK(largest_ms < 2000.0);

  std::cout << "[measure] upload at every limit: " << largest.ByteSizeLong() << " bytes, "
            << largest_ms << " ms\n"
            << "[measure] upload of 20 full sessions: " << upload_bytes << " bytes, slowest of 5 "
            << slowest_upload << " ms\n"
            << "[measure] hydrate X=6: " << typical.ByteSizeLong() << " bytes, " << typical_ms
            << " ms\n"
            << "[measure] hydrate X=20: " << full.ByteSizeLong() << " bytes, " << full_ms << " ms, "
            << entries << " of 700 entries\n";

  // The largest list the bundle can carry: the 20 sessions above and more of them.
  for (int batch = 0; batch < 2; ++batch) {
    pb::IngestSessionBundleRequest more;
    for (int i = 0; i < 20; ++i) {
      *more.add_sessions() =
          make_session({.id = long_id("more" + std::to_string((batch * 20) + i)),
                        .day = i % 5,
                        .exercises = days[static_cast<std::size_t>(i % 5)].exercises,
                        .sets = 5});
    }
    CHECK(upload(server, more).session_results_size() == 20);
  }
  const auto [crowded, crowded_ms] = timed([&] { return hydrate(server); });
  CHECK(crowded.recent_sessions_size() == 50);
  CHECK(crowded.ByteSizeLong() <= std::size_t{512} * 1024);
  CHECK(crowded_ms < 1000.0);
  std::size_t recent_bytes = 0;
  for (const auto& recent : crowded.recent_sessions()) {
    recent_bytes += recent.ByteSizeLong() + 2;
  }
  std::cout << "[measure] hydrate with 50 recent sessions: " << crowded.ByteSizeLong() << " bytes, "
            << crowded_ms << " ms, " << recent_bytes << " bytes of them the list\n";
}
