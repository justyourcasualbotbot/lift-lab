#include <google/protobuf/message.h>
#include <google/protobuf/stubs/stringpiece.h>
#include <google/protobuf/util/json_util.h>
#include <sqlite3.h>
#include <user/user_api.h>

#include <atomic>
#include <boost/asio/io_context.hpp>
#include <boost/asio/ip/tcp.hpp>
#include <boost/beast/core.hpp>
#include <boost/beast/http.hpp>
#include <catch2/catch_test_macros.hpp>
#include <chrono>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <nlohmann/json.hpp>
#include <optional>
#include <string>
#include <string_view>

#include "catalog_api.pb.h"
#include "common.pb.h"
#include "domain.pb.h"

#ifdef __has_include
#if __has_include("systems/persistence/persistence_system.hpp")
#error "integration test must use public user_api.h, not internal persistence_system.hpp"
#endif
#if __has_include("systems/catalog_program/catalog_program_system.hpp")
#error "integration test must use public user_api.h, not internal catalog_program_system.hpp"
#endif
#endif

namespace {

namespace asio = boost::asio;
namespace beast = boost::beast;
namespace http = beast::http;
namespace pb = liftlab::v1;
using tcp = asio::ip::tcp;

constexpr std::string_view kProtoMime = "application/x-protobuf";
constexpr std::string_view kJsonMime = "application/json";

class TempAppDir {
 public:
  TempAppDir() {
    static std::atomic<std::uint64_t> counter{0};
    const auto suffix =
        std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()) + "_" +
        std::to_string(++counter);
    root_ = std::filesystem::temp_directory_path() / ("lift_lab_phase1_int_" + suffix);
    std::filesystem::create_directories(root_ / "dist");
    std::filesystem::create_directories(root_ / "data");
  }

  ~TempAppDir() {
    std::error_code ec;
    std::filesystem::remove_all(root_, ec);
  }

  TempAppDir(const TempAppDir&) = delete;
  TempAppDir& operator=(const TempAppDir&) = delete;

  [[nodiscard]] const std::filesystem::path& root() const noexcept { return root_; }
  [[nodiscard]] std::filesystem::path data_dir() const { return root_ / "data"; }

  [[nodiscard]] std::filesystem::path write_file(const std::string& rel,
                                                 const std::string& content) const {
    const auto full = root_ / rel;
    std::filesystem::create_directories(full.parent_path());
    std::ofstream out(full, std::ios::out | std::ios::binary | std::ios::trunc);
    out << content;
    out.flush();
    return full;
  }

  [[nodiscard]] lift_lab::AppConfig make_app_config(
      std::uint64_t max_payload_bytes = 1048576) const {
    const nlohmann::json ui_json{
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
    const auto ui_path = write_file("ui.json", ui_json.dump(2));
    [[maybe_unused]] const auto idx =
        write_file("dist/index.html", "<!doctype html><title>Lift Lab</title>");
    const nlohmann::json app_json{
        {"bind_address", "127.0.0.1"},
        {"port", 0},
        {"static_dist_dir", (root_ / "dist").string()},
        {"auth_mode", "local_single_user"},
        {"max_payload_bytes", max_payload_bytes},
        {"ui_config_path", ui_path.string()},
    };
    const auto app_path = write_file("app.json", app_json.dump(2));
    return lift_lab::AppConfig{
        .config_path = app_path.string(),
        .port_override = static_cast<std::uint16_t>(0),
        .data_dir_override = data_dir().string(),
        .apply_env_overrides = false,
    };
  }

 private:
  std::filesystem::path root_;
};

struct HttpRequestSpec {
  http::verb method = http::verb::get;
  std::string target;
  std::optional<std::string> body = std::nullopt;
  std::optional<std::string> content_type = std::nullopt;
  std::optional<std::string> accept = std::nullopt;
  std::optional<std::string> correlation_id = std::nullopt;
};

[[nodiscard]] http::response<http::string_body> send_http(std::uint16_t port,
                                                          const HttpRequestSpec& spec) {
  asio::io_context ioc;
  tcp::resolver resolver(ioc);
  beast::tcp_stream stream(ioc);
  stream.connect(resolver.resolve("127.0.0.1", std::to_string(port)));

  http::request<http::string_body> req{spec.method, spec.target, 11};
  req.set(http::field::host, "127.0.0.1");
  req.set(http::field::connection, "close");
  if (spec.content_type.has_value() && !spec.content_type->empty()) {
    req.set(http::field::content_type, *spec.content_type);
  }
  if (spec.accept.has_value() && !spec.accept->empty()) {
    req.set(http::field::accept, *spec.accept);
  }
  if (spec.correlation_id.has_value() && !spec.correlation_id->empty()) {
    req.set("X-Correlation-Id", *spec.correlation_id);
  }
  if (spec.body.has_value() && !spec.body->empty()) {
    req.body() = *spec.body;
    req.prepare_payload();
  }
  http::write(stream, req);

  beast::flat_buffer buffer;
  http::response<http::string_body> res;
  http::read(stream, buffer, res);

  beast::error_code ec;
  [[maybe_unused]] const auto shutdown_ec =
      stream.socket().shutdown(tcp::socket::shutdown_both, ec);
  return res;
}

[[nodiscard]] std::string encode_proto(const google::protobuf::Message& msg) {
  std::string wire;
  REQUIRE(msg.SerializeToString(&wire));
  return wire;
}

[[nodiscard]] std::string encode_json(const google::protobuf::Message& msg) {
  std::string out;
  const auto status = google::protobuf::util::MessageToJsonString(msg, &out);
  REQUIRE(status.ok());
  return out;
}

template <typename MsgT>
[[nodiscard]] MsgT decode_proto(const http::response<http::string_body>& res) {
  MsgT msg;
  REQUIRE(msg.ParseFromString(res.body()));
  return msg;
}

template <typename MsgT>
[[nodiscard]] MsgT decode_json(const http::response<http::string_body>& res) {
  MsgT msg;
  const auto status = google::protobuf::util::JsonStringToMessage(
      google::protobuf::StringPiece(res.body().data(), res.body().size()), &msg);
  REQUIRE(status.ok());
  return msg;
}

[[nodiscard]] pb::Program build_valid_program(const std::string& prog_id,
                                              const std::string& meso_id,
                                              const std::string& exercise_ref_id,
                                              bool is_benchmark) {
  pb::Program prog;
  prog.set_id(prog_id);
  prog.set_name("Upper Hypertrophy");
  prog.set_goal("Hypertrophy + strength");
  prog.set_status(pb::PROGRAM_STATUS_ACTIVE);
  prog.set_history_window_x(6);
  prog.mutable_created_at()->set_epoch_ms(1700000000000LL);
  prog.mutable_updated_at()->set_epoch_ms(1700000000000LL);

  auto* day = prog.add_split_days();
  day->set_id(prog_id + "-day-1");
  day->set_program_id(prog_id);
  day->set_day_index(0);
  day->set_name("Upper A");
  day->add_target_muscle_group_ids("chest");

  auto* slot = day->add_slots();
  slot->set_id(prog_id + "-slot-1");
  slot->set_split_day_id(day->id());
  slot->set_order_index(0);
  slot->set_exercise_ref_id(exercise_ref_id);
  // Intentionally omit equipment_profile_id and starting_weight_kg to verify auto-populate + null.
  slot->set_structural_type(pb::EXERCISE_STRUCTURAL_TYPE_STANDARD);
  slot->set_is_benchmark(is_benchmark);
  slot->set_target_sets(4);
  auto* rr = slot->mutable_target_rep_spec()->mutable_rep_range();
  rr->set_min_reps(6);
  rr->set_max_reps(10);
  slot->set_weight_unit(pb::WEIGHT_UNIT_KG);
  slot->set_default_intensifier(pb::INTENSIFIER_TYPE_NONE);
  slot->set_program_comments("Control eccentric");

  auto* meso = prog.mutable_active_mesocycle();
  meso->set_id(meso_id);
  meso->set_program_id(prog_id);
  meso->set_cycle_number(1);
  meso->set_current_phase(pb::MESOCYCLE_PHASE_INITIAL);
  meso->mutable_phase_week_plan()->set_initial_weeks(2);
  meso->mutable_phase_week_plan()->set_intense_weeks(4);
  meso->mutable_phase_week_plan()->set_deload_weeks(1);
  meso->mutable_phase_week_plan()->set_benchmark_weeks(1);
  meso->mutable_start_date()->set_epoch_ms(1700000000000LL);
  meso->set_benchmark_discontinuous(true);
  return prog;
}

}  // namespace

TEST_CASE("Phase 1 full-app health, seeded registry, master append, overlays, profiles, and notes",
          "[integration][phase1]") {
  const TempAppDir dir;
  lift_lab::App app(dir.make_app_config());
  REQUIRE(app.start().has_value());
  const std::uint16_t port = app.bound_port();
  REQUIRE(port != 0);

  // 1. GET /health reports 4 healthy systems.
  {
    const auto res = send_http(
        port,
        {.method = http::verb::get, .target = "/health", .correlation_id = "corr-health-001"});
    REQUIRE(res.result() == http::status::ok);
    CHECK(res["X-Correlation-Id"] == "corr-health-001");
    const auto json = nlohmann::json::parse(res.body());
    CHECK(json.at("status") == "ok");
    CHECK(json.at("healthy_systems") == 5);
    CHECK(json.at("degraded_systems") == 0);
  }

  // 2. Seeded muscle groups (14) and master exercises (32) in Protobuf and JSON.
  {
    const auto pb_res = send_http(port, {.method = http::verb::get,
                                         .target = "/api/v1/registry/muscle-groups",
                                         .accept = std::string(kProtoMime),
                                         .correlation_id = "corr-mg-proto"});
    REQUIRE(pb_res.result() == http::status::ok);
    CHECK(pb_res[http::field::content_type] == kProtoMime);
    CHECK(pb_res["X-Correlation-Id"] == "corr-mg-proto");
    const auto decoded = decode_proto<pb::ListMuscleGroupsResponse>(pb_res);
    CHECK(decoded.muscle_groups_size() == 14);

    const auto json_res = send_http(port, {.method = http::verb::get,
                                           .target = "/api/v1/registry/muscle-groups",
                                           .accept = std::string(kJsonMime)});
    REQUIRE(json_res.result() == http::status::ok);
    CHECK(json_res[http::field::content_type].find("application/json") != std::string::npos);
    CHECK(!json_res["X-Correlation-Id"].empty());
    const auto json_decoded = decode_json<pb::ListMuscleGroupsResponse>(json_res);
    CHECK(json_decoded.muscle_groups_size() == 14);
  }

  {
    const auto all_res = send_http(port, {.method = http::verb::get,
                                          .target = "/api/v1/registry/exercises",
                                          .accept = std::string(kProtoMime)});
    REQUIRE(all_res.result() == http::status::ok);
    const auto all = decode_proto<pb::ListExercisesResponse>(all_res);
    CHECK(all.master_exercises_size() == 32);

    const auto filtered_res = send_http(
        port, {.method = http::verb::get,
               .target = "/api/v1/registry/exercises?muscle_group_id=chest&search_query=bench",
               .accept = std::string(kProtoMime)});
    REQUIRE(filtered_res.result() == http::status::ok);
    const auto filtered = decode_proto<pb::ListExercisesResponse>(filtered_res);
    REQUIRE(filtered.master_exercises_size() >= 1);
    CHECK(filtered.master_exercises(0).primary_muscle_group_id() == "chest");
  }

  // 3. POST /api/v1/registry/exercises/master -> 201 Created; duplicate/mutation -> 409 Conflict.
  {
    pb::AppendMasterExerciseRequest req_msg;
    auto* ex = req_msg.mutable_exercise();
    ex->set_id("ex-custom-pendulum-squat");
    ex->set_canonical_name("Pendulum Squat");
    ex->set_movement_pattern(pb::MOVEMENT_PATTERN_SQUAT);
    ex->set_equipment_category(pb::EQUIPMENT_CATEGORY_MACHINE);
    ex->set_primary_muscle_group_id("quads");
    auto* sec = ex->add_secondary_muscles();
    sec->set_muscle_group_id("glutes");
    sec->set_volume_weight(0.5);
    ex->set_is_benchmark_eligible(true);
    ex->set_biomechanical_profile("Deep knee flexion machine squat");
    ex->mutable_created_at()->set_epoch_ms(1700000100000LL);

    const auto created = send_http(port, {.method = http::verb::post,
                                          .target = "/api/v1/registry/exercises/master",
                                          .body = encode_proto(req_msg),
                                          .content_type = std::string(kProtoMime),
                                          .accept = std::string(kProtoMime)});
    REQUIRE(created.result() == http::status::created);
    const auto created_pb = decode_proto<pb::AppendMasterExerciseResponse>(created);
    CHECK(created_pb.exercise().id() == "ex-custom-pendulum-squat");

    // Duplicate exact insert -> 409 Conflict.
    const auto dup = send_http(port, {.method = http::verb::post,
                                      .target = "/api/v1/registry/exercises/master",
                                      .body = encode_proto(req_msg),
                                      .content_type = std::string(kProtoMime),
                                      .accept = std::string(kProtoMime),
                                      .correlation_id = "corr-dup-master"});
    REQUIRE(dup.result() == http::status::conflict);
    CHECK(dup["X-Correlation-Id"] == "corr-dup-master");
    const auto dup_err = decode_proto<pb::CatalogApiErrorResponse>(dup);
    CHECK(dup_err.error().code() == pb::ERROR_CODE_ALREADY_EXISTS);
    CHECK(dup_err.error().request_id() == "corr-dup-master");

    // Attempted mutation of existing master exercise -> 409 Conflict.
    req_msg.mutable_exercise()->set_canonical_name("Mutated Pendulum Squat");
    const auto mutated = send_http(port, {.method = http::verb::post,
                                          .target = "/api/v1/registry/exercises/master",
                                          .body = encode_proto(req_msg),
                                          .content_type = std::string(kProtoMime),
                                          .accept = std::string(kProtoMime)});
    REQUIRE(mutated.result() == http::status::conflict);
    const auto mut_err = decode_proto<pb::CatalogApiErrorResponse>(mutated);
    CHECK(mut_err.error().code() == pb::ERROR_CODE_CONFLICT);
  }

  // 4. PUT /api/v1/registry/exercises/overlay customizes and archives an exercise.
  {
    pb::UpsertUserExerciseOverlayRequest req_msg;
    auto* ov = req_msg.mutable_overlay();
    ov->set_exercise_ref_id("ex-cable-chest-fly");
    ov->set_master_exercise_id("ex-cable-chest-fly");
    ov->set_is_custom(false);
    ov->set_custom_name("Seated Cable Fly");
    ov->set_is_archived(true);
    ov->mutable_updated_at()->set_epoch_ms(1700000200000LL);
    ov->set_version(1);

    const auto put_res = send_http(port, {.method = http::verb::put,
                                          .target = "/api/v1/registry/exercises/overlay",
                                          .body = encode_proto(req_msg),
                                          .content_type = std::string(kProtoMime),
                                          .accept = std::string(kProtoMime)});
    REQUIRE(put_res.result() == http::status::ok);
    const auto put_pb = decode_proto<pb::UpsertUserExerciseOverlayResponse>(put_res);
    CHECK(put_pb.overlay().user_id() == "local_primary");
    CHECK(put_pb.overlay().is_archived());

    const auto excl_res = send_http(port, {.method = http::verb::get,
                                           .target = "/api/v1/registry/exercises",
                                           .accept = std::string(kProtoMime)});
    REQUIRE(excl_res.result() == http::status::ok);
    CHECK(decode_proto<pb::ListExercisesResponse>(excl_res).overlays_size() == 0);

    const auto incl_res =
        send_http(port, {.method = http::verb::get,
                         .target = "/api/v1/registry/exercises?include_archived=true",
                         .accept = std::string(kProtoMime)});
    REQUIRE(incl_res.result() == http::status::ok);
    const auto incl = decode_proto<pb::ListExercisesResponse>(incl_res);
    REQUIRE(incl.overlays_size() == 1);
    CHECK(incl.overlays(0).custom_name() == "Seated Cable Fly");
  }

  // 5. POST /api/v1/profiles/equipment saves default EquipmentSetupProfile.
  {
    pb::SaveEquipmentSetupProfileRequest req_msg;
    auto* prof = req_msg.mutable_profile();
    prof->set_id("prof-bench-default");
    prof->set_exercise_ref_id("ex-barbell-bench-press");
    prof->set_profile_name("Competition Rack #2");
    prof->set_is_default(true);
    prof->mutable_attributes()->set_bench_angle_deg(0.0);
    prof->mutable_attributes()->set_j_hook_height("11");
    prof->set_load_increment_kg(2.5);
    prof->mutable_updated_at()->set_epoch_ms(1700000300000LL);
    prof->set_version(1);

    const auto res = send_http(port, {.method = http::verb::post,
                                      .target = "/api/v1/profiles/equipment",
                                      .body = encode_proto(req_msg),
                                      .content_type = std::string(kProtoMime),
                                      .accept = std::string(kProtoMime)});
    REQUIRE(res.result() == http::status::ok);
    const auto saved = decode_proto<pb::SaveEquipmentSetupProfileResponse>(res);
    CHECK(saved.profile().id() == "prof-bench-default");
    CHECK(saved.profile().is_default());
    CHECK(saved.profile().user_id() == "local_primary");
  }

  // 6. PUT /api/v1/notes/pinned + POST /api/v1/notes/pinned/{id}/dismiss.
  {
    pb::UpsertPinnedNoteRequest req_msg;
    auto* note = req_msg.mutable_note();
    note->set_id("note-bench-arch");
    note->set_exercise_ref_id("ex-barbell-bench-press");
    note->set_content("Retract scapulae before unrack");
    note->set_status(pb::PINNED_NOTE_STATUS_UNSPECIFIED);
    note->mutable_updated_at()->set_epoch_ms(1700000400000LL);
    note->set_version(1);

    const auto upsert_res = send_http(port, {.method = http::verb::put,
                                             .target = "/api/v1/notes/pinned",
                                             .body = encode_json(req_msg),
                                             .content_type = std::string(kJsonMime),
                                             .accept = std::string(kJsonMime)});
    REQUIRE(upsert_res.result() == http::status::ok);
    const auto upserted = decode_json<pb::UpsertPinnedNoteResponse>(upsert_res);
    CHECK(upserted.note().status() == pb::PINNED_NOTE_STATUS_ACTIVE);

    const auto dismiss_res =
        send_http(port, {.method = http::verb::post,
                         .target = "/api/v1/notes/pinned/note-bench-arch/dismiss",
                         .content_type = std::string(kProtoMime),
                         .accept = std::string(kProtoMime)});
    REQUIRE(dismiss_res.result() == http::status::ok);
    const auto dismissed = decode_proto<pb::DismissPinnedNoteResponse>(dismiss_res);
    CHECK(dismissed.note().status() == pb::PINNED_NOTE_STATUS_DISMISSED);
  }

  REQUIRE(app.stop().has_value());
}

TEST_CASE(
    "Phase 1 full-app program persistence across restart, auto-profile, validation, advance, and "
    "security",
    "[integration][phase1]") {
  const TempAppDir dir;
  const lift_lab::AppConfig app_cfg = dir.make_app_config(/*max_payload_bytes=*/65536);

  {
    lift_lab::App app(app_cfg);
    REQUIRE(app.start().has_value());
    const std::uint16_t port = app.bound_port();

    // Save default equipment profile for ex-barbell-bench-press.
    pb::SaveEquipmentSetupProfileRequest prof_req;
    auto* prof = prof_req.mutable_profile();
    prof->set_id("prof-bench-auto");
    prof->set_exercise_ref_id("ex-barbell-bench-press");
    prof->set_profile_name("Primary Bench");
    prof->set_is_default(true);
    prof->set_load_increment_kg(2.5);
    prof->mutable_updated_at()->set_epoch_ms(1700000500000LL);
    prof->set_version(1);
    REQUIRE(send_http(port, {.method = http::verb::post,
                             .target = "/api/v1/profiles/equipment",
                             .body = encode_proto(prof_req),
                             .content_type = std::string(kProtoMime),
                             .accept = std::string(kProtoMime)})
                .result() == http::status::ok);

    // 7. POST /api/v1/programs auto-populates default EquipmentSetupProfile & omits
    // starting_weight_kg.
    pb::CreateOrUpdateProgramRequest create_req;
    *create_req.mutable_program() =
        build_valid_program("prog-main-1", "meso-main-1", "ex-barbell-bench-press", true);
    const auto save_res = send_http(port, {.method = http::verb::post,
                                           .target = "/api/v1/programs",
                                           .body = encode_proto(create_req),
                                           .content_type = std::string(kProtoMime),
                                           .accept = std::string(kProtoMime)});
    REQUIRE(save_res.result() == http::status::ok);
    const auto saved = decode_proto<pb::CreateOrUpdateProgramResponse>(save_res);
    REQUIRE(saved.program().split_days_size() == 1);
    REQUIRE(saved.program().split_days(0).slots_size() == 1);
    const auto& saved_slot = saved.program().split_days(0).slots(0);
    CHECK(saved_slot.has_equipment_profile_id());
    CHECK(saved_slot.equipment_profile_id() == "prof-bench-auto");
    CHECK(!saved_slot.has_starting_weight_kg());
    CHECK(saved.planned_balance_size() > 0);

    // GET /api/v1/programs/{id} and GET /api/v1/programs match persisted program.
    const auto get_res = send_http(port, {.method = http::verb::get,
                                          .target = "/api/v1/programs/prog-main-1",
                                          .accept = std::string(kJsonMime)});
    REQUIRE(get_res.result() == http::status::ok);
    const auto got = decode_json<pb::GetProgramResponse>(get_res);
    CHECK(got.program().id() == "prog-main-1");
    CHECK(got.program().split_days(0).slots(0).equipment_profile_id() == "prof-bench-auto");
    CHECK(!got.program().split_days(0).slots(0).has_starting_weight_kg());
    CHECK(got.planned_balance_size() > 0);

    const auto list_res = send_http(port, {.method = http::verb::get,
                                           .target = "/api/v1/programs",
                                           .accept = std::string(kProtoMime)});
    REQUIRE(list_res.result() == http::status::ok);
    CHECK(decode_proto<pb::ListProgramsResponse>(list_res).programs_size() == 1);

    // 8. Invalid benchmark combinations -> 422 with structured field_errors.
    {
      pb::CreateOrUpdateProgramRequest bad_ineligible;
      *bad_ineligible.mutable_program() =
          build_valid_program("prog-bad-1", "meso-bad-1", "ex-cable-chest-fly", true);
      const auto res = send_http(port, {.method = http::verb::post,
                                        .target = "/api/v1/programs",
                                        .body = encode_proto(bad_ineligible),
                                        .content_type = std::string(kProtoMime),
                                        .accept = std::string(kProtoMime)});
      REQUIRE(res.result() == http::status::unprocessable_entity);
      const auto err = decode_proto<pb::CatalogApiErrorResponse>(res);
      CHECK(err.error().code() == pb::ERROR_CODE_PRECONDITION_FAILED);
      CHECK(err.field_errors_size() >= 1);
    }
    {
      pb::CreateOrUpdateProgramRequest bad_struct;
      *bad_struct.mutable_program() =
          build_valid_program("prog-bad-2", "meso-bad-2", "ex-barbell-bench-press", true);
      bad_struct.mutable_program()->mutable_split_days(0)->mutable_slots(0)->set_structural_type(
          pb::EXERCISE_STRUCTURAL_TYPE_GIANT_SET);
      const auto res = send_http(port, {.method = http::verb::post,
                                        .target = "/api/v1/programs",
                                        .body = encode_proto(bad_struct),
                                        .content_type = std::string(kProtoMime),
                                        .accept = std::string(kProtoMime)});
      REQUIRE(res.result() == http::status::unprocessable_entity);
      CHECK(decode_proto<pb::CatalogApiErrorResponse>(res).field_errors_size() >= 1);
    }
    {
      pb::CreateOrUpdateProgramRequest bad_intensifier;
      *bad_intensifier.mutable_program() =
          build_valid_program("prog-bad-3", "meso-bad-3", "ex-barbell-bench-press", true);
      bad_intensifier.mutable_program()
          ->mutable_split_days(0)
          ->mutable_slots(0)
          ->set_default_intensifier(pb::INTENSIFIER_TYPE_DROPSET);
      const auto res = send_http(port, {.method = http::verb::post,
                                        .target = "/api/v1/programs",
                                        .body = encode_proto(bad_intensifier),
                                        .content_type = std::string(kProtoMime),
                                        .accept = std::string(kProtoMime)});
      REQUIRE(res.result() == http::status::unprocessable_entity);
      CHECK(decode_proto<pb::CatalogApiErrorResponse>(res).field_errors_size() >= 1);
    }

    // 9. Advance mesocycle INITIAL -> INTENSE (200), invalid INTENSE -> BENCHMARK (422),
    // preview-balance.
    {
      pb::AdvanceMesocyclePhaseRequest adv_ok;
      adv_ok.set_next_phase(pb::MESOCYCLE_PHASE_INTENSE);
      const auto ok_res =
          send_http(port, {.method = http::verb::post,
                           .target = "/api/v1/programs/prog-main-1/mesocycles/meso-main-1/advance",
                           .body = encode_proto(adv_ok),
                           .content_type = std::string(kProtoMime),
                           .accept = std::string(kProtoMime)});
      REQUIRE(ok_res.result() == http::status::ok);
      CHECK(decode_proto<pb::AdvanceMesocyclePhaseResponse>(ok_res).mesocycle().current_phase() ==
            pb::MESOCYCLE_PHASE_INTENSE);

      pb::AdvanceMesocyclePhaseRequest adv_bad;
      adv_bad.set_next_phase(pb::MESOCYCLE_PHASE_BENCHMARK);
      const auto bad_res =
          send_http(port, {.method = http::verb::post,
                           .target = "/api/v1/programs/prog-main-1/mesocycles/meso-main-1/advance",
                           .body = encode_proto(adv_bad),
                           .content_type = std::string(kProtoMime),
                           .accept = std::string(kProtoMime)});
      REQUIRE(bad_res.result() == http::status::unprocessable_entity);
      CHECK(decode_proto<pb::CatalogApiErrorResponse>(bad_res).field_errors_size() >= 1);
    }

    {
      pb::PreviewProgramBalanceRequest prev_req;
      *prev_req.mutable_program() =
          build_valid_program("prog-preview-only", "meso-preview", "ex-barbell-bench-press", false);
      const auto prev_res = send_http(port, {.method = http::verb::post,
                                             .target = "/api/v1/programs/preview-balance",
                                             .body = encode_proto(prev_req),
                                             .content_type = std::string(kProtoMime),
                                             .accept = std::string(kProtoMime)});
      REQUIRE(prev_res.result() == http::status::ok);
      CHECK(decode_proto<pb::PreviewProgramBalanceResponse>(prev_res).planned_balance_size() > 0);

      // Draft preview must NOT have been persisted.
      const auto check_absent = send_http(port, {.method = http::verb::get,
                                                 .target = "/api/v1/programs/prog-preview-only",
                                                 .accept = std::string(kProtoMime)});
      CHECK(check_absent.result() == http::status::not_found);
    }

    // 10. Cross-tenant user_id mismatch -> 403 Forbidden; correlation echo; 413 payload limit.
    {
      const auto q_denied = send_http(port, {.method = http::verb::get,
                                             .target = "/api/v1/programs?user_id=spoofed_user",
                                             .accept = std::string(kProtoMime),
                                             .correlation_id = "corr-tenant-q"});
      REQUIRE(q_denied.result() == http::status::forbidden);
      CHECK(q_denied["X-Correlation-Id"] == "corr-tenant-q");
      const auto q_err = decode_proto<pb::CatalogApiErrorResponse>(q_denied);
      CHECK(q_err.error().code() == pb::ERROR_CODE_PERMISSION_DENIED);
      CHECK(q_err.error().request_id() == "corr-tenant-q");

      pb::CreateOrUpdateProgramRequest spoofed_prog;
      *spoofed_prog.mutable_program() =
          build_valid_program("prog-spoof", "meso-spoof", "ex-barbell-bench-press", false);
      spoofed_prog.mutable_program()->set_user_id("other_tenant");
      const auto b_denied = send_http(port, {.method = http::verb::post,
                                             .target = "/api/v1/programs",
                                             .body = encode_proto(spoofed_prog),
                                             .content_type = std::string(kProtoMime),
                                             .accept = std::string(kProtoMime)});
      REQUIRE(b_denied.result() == http::status::forbidden);
      CHECK(decode_proto<pb::CatalogApiErrorResponse>(b_denied).error().code() ==
            pb::ERROR_CODE_PERMISSION_DENIED);

      const auto too_large = send_http(port, {.method = http::verb::post,
                                              .target = "/api/v1/programs",
                                              .body = std::string(70000, 'x'),
                                              .content_type = std::string(kProtoMime),
                                              .correlation_id = "corr-413"});
      CHECK(too_large.result() == http::status::payload_too_large);
      CHECK(!too_large["X-Correlation-Id"].empty());
    }

    REQUIRE(app.stop().has_value());
  }

  // Full App stop -> restart on the same SQLite DB verifies durable persistence.
  {
    lift_lab::App restarted(app_cfg);
    REQUIRE(restarted.start().has_value());
    const std::uint16_t port = restarted.bound_port();

    const auto get_res = send_http(port, {.method = http::verb::get,
                                          .target = "/api/v1/programs/prog-main-1",
                                          .accept = std::string(kProtoMime)});
    REQUIRE(get_res.result() == http::status::ok);
    const auto got = decode_proto<pb::GetProgramResponse>(get_res);
    CHECK(got.program().id() == "prog-main-1");
    CHECK(got.program().active_mesocycle().current_phase() == pb::MESOCYCLE_PHASE_INTENSE);
    CHECK(got.program().split_days(0).slots(0).equipment_profile_id() == "prof-bench-auto");
    CHECK(!got.program().split_days(0).slots(0).has_starting_weight_kg());

    // Master catalog remains idempotent across restarts (32 seeded + 0 added here).
    const auto ex_res = send_http(port, {.method = http::verb::get,
                                         .target = "/api/v1/registry/exercises",
                                         .accept = std::string(kProtoMime)});
    REQUIRE(ex_res.result() == http::status::ok);
    const auto ex_pb = decode_proto<pb::ListExercisesResponse>(ex_res);
    CHECK(ex_pb.master_exercises_size() == 32);
    CHECK(ex_pb.equipment_profiles_size() == 1);

    REQUIRE(restarted.stop().has_value());
  }
}

namespace {

[[nodiscard]] auto post_proto(std::uint16_t port, const std::string& target,
                              const google::protobuf::Message& msg) {
  return send_http(port, {.method = http::verb::post,
                          .target = target,
                          .body = encode_proto(msg),
                          .content_type = std::string(kProtoMime),
                          .accept = std::string(kProtoMime)});
}

// Advances prog-v from initial all the way back to initial; returns the new cycle's id.
[[nodiscard]] std::string run_full_cycle(std::uint16_t port) {
  std::int64_t version = 1;
  std::string active_id;
  for (const auto next : {pb::MESOCYCLE_PHASE_INTENSE, pb::MESOCYCLE_PHASE_DELOAD,
                          pb::MESOCYCLE_PHASE_BENCHMARK, pb::MESOCYCLE_PHASE_INITIAL}) {
    pb::AdvanceMesocyclePhaseRequest advance;
    advance.set_next_phase(next);
    const auto res = post_proto(port, "/api/v1/programs/prog-v/mesocycles/meso-v/advance", advance);
    REQUIRE(res.result() == http::status::ok);
    const auto advanced = decode_proto<pb::AdvanceMesocyclePhaseResponse>(res);
    CHECK(advanced.program_version() == ++version);
    active_id = advanced.mesocycle().id();
  }
  return active_id;
}

}  // namespace

TEST_CASE("Phase 1 HTTP contract: version conflict, new cycle, mesocycle history, and kept_newer",
          "[integration][phase1][integrity]") {
  const TempAppDir dir;
  lift_lab::App app(dir.make_app_config());
  REQUIRE(app.start().has_value());
  const std::uint16_t port = app.bound_port();
  pb::CreateOrUpdateProgramRequest create;
  *create.mutable_program() =
      build_valid_program("prog-v", "meso-v", "ex-barbell-bench-press", false);
  const auto created_res = post_proto(port, "/api/v1/programs", create);
  REQUIRE(created_res.result() == http::status::ok);
  const auto created = decode_proto<pb::CreateOrUpdateProgramResponse>(created_res);
  CHECK(created.program().version() == 1);
  REQUIRE(created.mesocycles_size() == 1);

  create.mutable_program()->set_name("Stale edit");
  const auto conflict = post_proto(port, "/api/v1/programs", create);
  REQUIRE(conflict.result() == http::status::conflict);
  const auto error = decode_proto<pb::CatalogApiErrorResponse>(conflict);
  CHECK(error.error().code() == pb::ERROR_CODE_CONFLICT);
  CHECK(error.error().details().at("catalog_error_code") == "version_conflict");

  const std::string active_id = run_full_cycle(port);
  CHECK(active_id != "meso-v");
  constexpr std::int64_t kVersionAfterFourAdvances = 5;

  const auto got_res = send_http(port, {.method = http::verb::get,
                                        .target = "/api/v1/programs/prog-v",
                                        .accept = std::string(kProtoMime)});
  REQUIRE(got_res.result() == http::status::ok);
  const auto got = decode_proto<pb::GetProgramResponse>(got_res);
  CHECK(got.program().version() == kVersionAfterFourAdvances);
  REQUIRE(got.mesocycles_size() == 2);
  CHECK(got.mesocycles(0).id() == "meso-v");
  CHECK(got.mesocycles(1).cycle_number() == 2);

  pb::SaveEquipmentSetupProfileRequest profile;
  auto* prof = profile.mutable_profile();
  prof->set_id("prof-lww");
  prof->set_exercise_ref_id("ex-barbell-bench-press");
  prof->set_profile_name("Newest");
  prof->set_load_increment_kg(2.5);
  prof->set_version(9);
  REQUIRE(post_proto(port, "/api/v1/profiles/equipment", profile).result() == http::status::ok);
  prof->set_profile_name("Older");
  prof->set_version(2);
  const auto older = post_proto(port, "/api/v1/profiles/equipment", profile);
  REQUIRE(older.result() == http::status::ok);
  const auto kept = decode_proto<pb::SaveEquipmentSetupProfileResponse>(older);
  CHECK(kept.kept_newer());
  CHECK(kept.profile().profile_name() == "Newest");

  REQUIRE(app.stop().has_value());
}

// NOLINTNEXTLINE(readability-function-cognitive-complexity)
TEST_CASE("Phase 1 HTTP contract: permanent program deletion", "[integration][phase1][delete]") {
  const TempAppDir dir;
  lift_lab::App app(dir.make_app_config());
  REQUIRE(app.start().has_value());
  const std::uint16_t port = app.bound_port();

  const auto create_program = [port](const std::string& prog_id, const std::string& meso_id) {
    pb::CreateOrUpdateProgramRequest create;
    *create.mutable_program() =
        build_valid_program(prog_id, meso_id, "ex-barbell-bench-press", false);
    REQUIRE(post_proto(port, "/api/v1/programs", create).result() == http::status::ok);
  };
  create_program("prog-del", "meso-del");
  create_program("prog-json", "meso-json");
  create_program("prog-hist", "meso-hist");

  const auto error_of = [](const http::response<http::string_body>& res) {
    return decode_proto<pb::CatalogApiErrorResponse>(res);
  };
  const auto status_of = [port](const std::string& prog_id) {
    return send_http(port, {.method = http::verb::get,
                            .target = "/api/v1/programs/" + prog_id,
                            .accept = std::string(kProtoMime)})
        .result();
  };

  pb::DeleteProgramRequest del;
  del.set_program_id("prog-del");
  del.set_version(1);
  const std::string target = "/api/v1/programs/prog-del/delete";

  {
    pb::DeleteProgramRequest stale = del;
    stale.set_version(5);
    const auto res = post_proto(port, target, stale);
    REQUIRE(res.result() == http::status::conflict);
    CHECK(error_of(res).error().code() == pb::ERROR_CODE_CONFLICT);
    CHECK(error_of(res).error().details().at("catalog_error_code") == "version_conflict");
  }
  {
    pb::DeleteProgramRequest no_version;
    const auto res = post_proto(port, target, no_version);
    REQUIRE(res.result() == http::status::unprocessable_entity);
    REQUIRE(error_of(res).field_errors_size() == 1);
    CHECK(error_of(res).field_errors(0).field_path() == "version");
  }
  {
    pb::DeleteProgramRequest other = del;
    other.set_program_id("prog-json");
    const auto res = post_proto(port, target, other);
    REQUIRE(res.result() == http::status::bad_request);
    REQUIRE(error_of(res).field_errors_size() == 1);
    CHECK(error_of(res).field_errors(0).code() == "path_mismatch");
  }
  {
    pb::DeleteProgramRequest spoofed = del;
    spoofed.set_user_id("other_tenant");
    CHECK(post_proto(port, target, spoofed).result() == http::status::forbidden);
  }
  {
    pb::DeleteProgramRequest unknown;
    unknown.set_version(1);
    const auto res = post_proto(port, "/api/v1/programs/prog-nope/delete", unknown);
    REQUIRE(res.result() == http::status::not_found);
    CHECK(error_of(res).error().details().at("catalog_error_code") == "not_found");
  }
  for (const auto method : {http::verb::get, http::verb::put, http::verb::delete_}) {
    const auto res = send_http(port, {.method = method,
                                      .target = target,
                                      .content_type = std::string(kProtoMime),
                                      .accept = std::string(kProtoMime)});
    CHECK(res.result() == http::status::method_not_allowed);
    CHECK(res[http::field::allow] == "POST");
  }

  // Cross-site and foreign-Origin requests never reach the handler.
  for (const auto& [name, value] :
       {std::pair<std::string, std::string>{"Sec-Fetch-Site", "cross-site"},
        std::pair<std::string, std::string>{"Origin", "http://evil.example"}}) {
    asio::io_context ioc;
    beast::tcp_stream stream(ioc);
    stream.connect(tcp::endpoint(asio::ip::make_address("127.0.0.1"), port));
    http::request<http::string_body> req{http::verb::post, target, 11};
    req.set(http::field::host, "127.0.0.1");
    req.set(http::field::connection, "close");
    req.set(http::field::content_type, kProtoMime);
    req.set(name, value);
    req.body() = encode_proto(del);
    req.prepare_payload();
    http::write(stream, req);
    beast::flat_buffer buffer;
    http::response<http::string_body> res;
    http::read(stream, buffer, res);
    CHECK(res.result() == http::status::forbidden);
  }
  CHECK(status_of("prog-del") == http::status::ok);

  {
    const auto res = post_proto(port, target, del);
    REQUIRE(res.result() == http::status::ok);
    CHECK(decode_proto<pb::DeleteProgramResponse>(res).program_id() == "prog-del");
    CHECK(status_of("prog-del") == http::status::not_found);
    const auto listed_res = send_http(port, {.method = http::verb::get,
                                             .target = "/api/v1/programs?include_archived=true",
                                             .accept = std::string(kProtoMime)});
    REQUIRE(listed_res.result() == http::status::ok);
    const auto listed = decode_proto<pb::ListProgramsResponse>(listed_res);
    CHECK(listed.programs_size() == 2);
    for (const auto& program : listed.programs()) {
      CHECK(program.id() != "prog-del");
    }
    CHECK(post_proto(port, target, del).result() == http::status::not_found);
  }
  {
    const auto res = send_http(port, {.method = http::verb::post,
                                      .target = "/api/v1/programs/prog-json/delete",
                                      .body = R"({"version": "1"})",
                                      .content_type = std::string(kJsonMime),
                                      .accept = std::string(kJsonMime)});
    REQUIRE(res.result() == http::status::ok);
    CHECK(decode_json<pb::DeleteProgramResponse>(res).program_id() == "prog-json");
  }
  {
    // No route logs workouts yet, so the history row goes straight into the database.
    sqlite3* db = nullptr;
    const auto db_path = dir.data_dir() / "lift_lab.db";
    REQUIRE(sqlite3_open_v2(db_path.c_str(), &db, SQLITE_OPEN_READWRITE, nullptr) == SQLITE_OK);
    sqlite3_busy_timeout(db, 5000);
    const int rc = sqlite3_exec(
        db,
        "INSERT INTO workout_sessions(user_id, id, mesocycle_id, split_day_id, phase_tag,"
        " started_at_epoch_ms, sync_status)"
        " SELECT user_id, 'sess-1', id, 'day', 1, 1, 1 FROM mesocycles WHERE id = 'meso-hist';",
        nullptr, nullptr, nullptr);
    const int inserted = sqlite3_changes(db);
    sqlite3_close_v2(db);
    REQUIRE(rc == SQLITE_OK);
    REQUIRE(inserted == 1);

    pb::DeleteProgramRequest hist;
    hist.set_version(1);
    const auto res = post_proto(port, "/api/v1/programs/prog-hist/delete", hist);
    REQUIRE(res.result() == http::status::conflict);
    CHECK(error_of(res).error().code() == pb::ERROR_CODE_CONFLICT);
    CHECK(error_of(res).error().details().at("catalog_error_code") == "program_has_history");
    CHECK(error_of(res).error().message() ==
          "This program has logged workouts, so it cannot be deleted. Archive it instead.");
    CHECK(status_of("prog-hist") == http::status::ok);
  }

  REQUIRE(app.stop().has_value());
}
