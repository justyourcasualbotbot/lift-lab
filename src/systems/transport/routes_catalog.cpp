#include "systems/transport/routes_catalog.hpp"

#include <algorithm>
#include <cctype>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <lift_core/core_types.hpp>
#include <optional>
#include <string>
#include <string_view>
#include <unordered_map>
#include <utility>
#include <vector>

#include "catalog_api.pb.h"
#include "domain.pb.h"
#include "systems/catalog_program/catalog_program_types.hpp"
#include "systems/transport/api_response.hpp"
#include "systems/transport/proto_mapping.hpp"

namespace lift_lab::transport {

namespace {

namespace http = boost::beast::http;
namespace pb = liftlab::v1;
namespace cat = lift_lab::catalog_program;

[[nodiscard]] core::TimestampMs now_epoch_ms() noexcept {
  return std::chrono::duration_cast<std::chrono::milliseconds>(
             std::chrono::system_clock::now().time_since_epoch())
      .count();
}

[[nodiscard]] int hex_digit_value(char ch) noexcept {
  if (ch >= '0' && ch <= '9') {
    return ch - '0';
  }
  if (ch >= 'a' && ch <= 'f') {
    return 10 + (ch - 'a');
  }
  if (ch >= 'A' && ch <= 'F') {
    return 10 + (ch - 'A');
  }
  return -1;
}

[[nodiscard]] std::optional<std::string> decode_query_component(std::string_view raw) {
  std::string out;
  out.reserve(raw.size());
  for (std::size_t i = 0; i < raw.size(); ++i) {
    const char ch = raw[i];
    if (ch == '\0') {
      return std::nullopt;
    }
    if (ch == '+') {
      out.push_back(' ');
      continue;
    }
    if (ch != '%') {
      out.push_back(ch);
      continue;
    }
    if (i + 2 >= raw.size()) {
      return std::nullopt;
    }
    const int hi = hex_digit_value(raw[i + 1]);
    const int lo = hex_digit_value(raw[i + 2]);
    if (hi < 0 || lo < 0) {
      return std::nullopt;
    }
    const auto decoded = static_cast<char>((hi << 4) | lo);
    if (decoded == '\0') {
      return std::nullopt;
    }
    out.push_back(decoded);
    i += 2;
  }
  return out;
}

using QueryParams = std::unordered_map<std::string, std::string>;

[[nodiscard]] std::optional<QueryParams> parse_query_params(std::string_view raw_query) {
  QueryParams params;
  if (raw_query.empty()) {
    return params;
  }
  std::size_t pos = 0;
  while (pos <= raw_query.size()) {
    const std::size_t amp = raw_query.find('&', pos);
    const std::string_view pair =
        (amp == std::string_view::npos) ? raw_query.substr(pos) : raw_query.substr(pos, amp - pos);
    if (!pair.empty()) {
      const std::size_t eq = pair.find('=');
      const std::string_view raw_k = (eq == std::string_view::npos) ? pair : pair.substr(0, eq);
      const std::string_view raw_v =
          (eq == std::string_view::npos) ? std::string_view{} : pair.substr(eq + 1);
      auto key = decode_query_component(raw_k);
      auto val = decode_query_component(raw_v);
      if (!key.has_value() || !val.has_value()) {
        return std::nullopt;
      }
      if (!key->empty()) {
        params.insert_or_assign(std::move(*key), std::move(*val));
      }
    }
    if (amp == std::string_view::npos) {
      break;
    }
    pos = amp + 1;
  }
  return params;
}

[[nodiscard]] std::optional<bool> parse_bool_query(const QueryParams& params,
                                                   const std::string& key, bool default_val) {
  const auto it = params.find(key);
  if (it == params.end() || it->second.empty()) {
    return default_val;
  }
  const std::string lowered = to_lower_ascii(it->second);
  if (lowered == "true" || lowered == "1" || lowered == "yes") {
    return true;
  }
  if (lowered == "false" || lowered == "0" || lowered == "no") {
    return false;
  }
  return std::nullopt;
}

[[nodiscard]] std::optional<std::string> optional_query_string(const QueryParams& params,
                                                               const std::string& key) {
  const auto it = params.find(key);
  if (it == params.end() || it->second.empty()) {
    return std::nullopt;
  }
  return it->second;
}

struct MappedCatalogError {
  http::status http_status;
  pb::ErrorCode proto_code;
};

[[nodiscard]] MappedCatalogError map_catalog_error(cat::CatalogErrorCode code) noexcept {
  switch (code) {
    case cat::CatalogErrorCode::kInvalidArgument:
      return {.http_status = http::status::bad_request,
              .proto_code = pb::ERROR_CODE_INVALID_ARGUMENT};
    case cat::CatalogErrorCode::kValidationFailed:
      return {.http_status = http::status::unprocessable_entity,
              .proto_code = pb::ERROR_CODE_INVALID_ARGUMENT};
    case cat::CatalogErrorCode::kBenchmarkEligibilityViolation:
      return {.http_status = http::status::unprocessable_entity,
              .proto_code = pb::ERROR_CODE_PRECONDITION_FAILED};
    case cat::CatalogErrorCode::kImmutableViolation:
    case cat::CatalogErrorCode::kVersionConflict:
    case cat::CatalogErrorCode::kProgramHasHistory:
      return {.http_status = http::status::conflict, .proto_code = pb::ERROR_CODE_CONFLICT};
    case cat::CatalogErrorCode::kAlreadyExists:
      return {.http_status = http::status::conflict, .proto_code = pb::ERROR_CODE_ALREADY_EXISTS};
    case cat::CatalogErrorCode::kNotFound:
      return {.http_status = http::status::not_found, .proto_code = pb::ERROR_CODE_NOT_FOUND};
    case cat::CatalogErrorCode::kNotRunning:
      return {.http_status = http::status::service_unavailable,
              .proto_code = pb::ERROR_CODE_UNAVAILABLE};
    case cat::CatalogErrorCode::kPersistenceError:
    case cat::CatalogErrorCode::kNone:
      return {.http_status = http::status::internal_server_error,
              .proto_code = pb::ERROR_CODE_INTERNAL};
  }
  return {.http_status = http::status::internal_server_error,
          .proto_code = pb::ERROR_CODE_INTERNAL};
}

template <typename ReplyT>
[[nodiscard]] http::response<http::string_body> make_catalog_reply_error(const ReplyT& reply,
                                                                         const ResponseMeta& meta) {
  const auto mapped = map_catalog_error(reply.error_code);
  const std::string msg = reply.error_message.empty()
                              ? std::string(cat::to_string(reply.error_code))
                              : reply.error_message;
  return make_api_error(mapped.http_status, mapped.proto_code, msg, meta, reply.field_errors,
                        {{"catalog_error_code", std::string(cat::to_string(reply.error_code))}});
}

template <typename ReplyT, typename RequestT>
[[nodiscard]] ws::BusResult<ReplyT> send_catalog_bus_request(const CatalogRouteContext& ctx,
                                                             RequestT&& req) {
  if (ctx.bus == nullptr) {
    return ws::unexpected_error(ws::BusErrorCode::BusStopped, "bus unavailable", "transport");
  }
  return ctx.bus->send_request<ReplyT>(std::forward<RequestT>(req),
                                       ws::CommandOptions{
                                           .correlation_id = ctx.bus_correlation_id,
                                           .source = "transport",
                                       },
                                       std::chrono::milliseconds(ctx.bus_request_timeout_ms));
}

// =============================================================================
// Route Handlers (12 `/api/v1/*` Catalog & Program Endpoints)
// =============================================================================

[[nodiscard]] http::response<http::string_body> handle_list_muscle_groups(
    const CatalogRouteContext& ctx, const ResponseMeta& meta) {
  auto reply =
      send_catalog_bus_request<cat::ListMuscleGroupsReply>(ctx, cat::ListMuscleGroupsRequest{});
  if (!reply.has_value()) {
    return make_bus_error(reply.error(), meta);
  }
  if (!reply->ok) {
    return make_catalog_reply_error(*reply, meta);
  }
  pb::ListMuscleGroupsResponse out;
  for (const auto& mg : reply->muscle_groups) {
    to_proto(mg, out.add_muscle_groups());
  }
  return serialize_proto_response(http::status::ok, out, meta);
}

[[nodiscard]] http::response<http::string_body> handle_list_exercises(
    std::string_view raw_query, const CatalogRouteContext& ctx, const ResponseMeta& meta) {
  auto params = parse_query_params(raw_query);
  if (!params.has_value()) {
    return make_api_error(http::status::bad_request, pb::ERROR_CODE_INVALID_ARGUMENT,
                          "malformed query string", meta);
  }
  if (auto supplied_uid = optional_query_string(*params, "user_id"); supplied_uid.has_value()) {
    if (auto denied = enforce_tenant_user_id(*supplied_uid, "user_id", ctx.auth.user_id, meta)) {
      return *denied;
    }
  }
  auto include_archived = parse_bool_query(*params, "include_archived", false);
  if (!include_archived.has_value()) {
    return make_api_error(http::status::bad_request, pb::ERROR_CODE_INVALID_ARGUMENT,
                          "include_archived query parameter must be a boolean", meta,
                          {cat::FieldValidationIssue{
                              .field_path = "include_archived",
                              .code = "invalid_argument",
                              .message = "expected true/false/1/0",
                          }});
  }

  cat::ListExercisesRequest bus_req{
      .user_id = ctx.auth.user_id,
      .muscle_group_id = optional_query_string(*params, "muscle_group_id"),
      .include_archived = *include_archived,
      .search_query = optional_query_string(*params, "search_query"),
  };
  auto reply = send_catalog_bus_request<cat::ListExercisesReply>(ctx, std::move(bus_req));
  if (!reply.has_value()) {
    return make_bus_error(reply.error(), meta);
  }
  if (!reply->ok) {
    return make_catalog_reply_error(*reply, meta);
  }

  pb::ListExercisesResponse out;
  for (const auto& ex : reply->master_exercises) {
    to_proto(ex, out.add_master_exercises());
  }
  for (const auto& ov : reply->overlays) {
    to_proto(ov, out.add_overlays());
  }
  for (const auto& prof : reply->equipment_profiles) {
    to_proto(prof, out.add_equipment_profiles());
  }
  for (const auto& note : reply->pinned_notes) {
    to_proto(note, out.add_pinned_notes());
  }
  return serialize_proto_response(http::status::ok, out, meta);
}

[[nodiscard]] http::response<http::string_body> handle_append_master_exercise(
    const http::request<http::string_body>& req, const CatalogRouteContext& ctx,
    const ResponseMeta& meta) {
  pb::AppendMasterExerciseRequest pb_req;
  if (auto err = decode_request_body(req, pb_req, meta)) {
    return *err;
  }
  if (!pb_req.has_exercise()) {
    return make_api_error(http::status::bad_request, pb::ERROR_CODE_INVALID_ARGUMENT,
                          "exercise payload is required", meta,
                          {cat::FieldValidationIssue{
                              .field_path = "exercise",
                              .code = "required",
                              .message = "exercise must be provided",
                          }});
  }

  cat::AppendMasterExerciseRequest bus_req{.exercise = from_proto(pb_req.exercise())};
  auto reply = send_catalog_bus_request<cat::AppendMasterExerciseReply>(ctx, std::move(bus_req));
  if (!reply.has_value()) {
    return make_bus_error(reply.error(), meta);
  }
  if (!reply->ok) {
    return make_catalog_reply_error(*reply, meta);
  }

  pb::AppendMasterExerciseResponse out;
  if (reply->exercise.has_value()) {
    to_proto(*reply->exercise, out.mutable_exercise());
  }
  return serialize_proto_response(http::status::created, out, meta);
}

[[nodiscard]] http::response<http::string_body> handle_upsert_overlay(
    const http::request<http::string_body>& req, const CatalogRouteContext& ctx,
    const ResponseMeta& meta) {
  pb::UpsertUserExerciseOverlayRequest pb_req;
  if (auto err = decode_request_body(req, pb_req, meta)) {
    return *err;
  }
  if (!pb_req.has_overlay()) {
    return make_api_error(http::status::bad_request, pb::ERROR_CODE_INVALID_ARGUMENT,
                          "overlay payload is required", meta,
                          {cat::FieldValidationIssue{
                              .field_path = "overlay",
                              .code = "required",
                              .message = "overlay must be provided",
                          }});
  }

  core::UserExerciseOverlay overlay = from_proto(pb_req.overlay());
  if (auto denied =
          enforce_tenant_user_id(overlay.user_id, "overlay.user_id", ctx.auth.user_id, meta)) {
    return *denied;
  }
  overlay.user_id = ctx.auth.user_id;

  auto reply = send_catalog_bus_request<cat::UpsertUserExerciseOverlayReply>(
      ctx, cat::UpsertUserExerciseOverlayRequest{.overlay = std::move(overlay)});
  if (!reply.has_value()) {
    return make_bus_error(reply.error(), meta);
  }
  if (!reply->ok) {
    return make_catalog_reply_error(*reply, meta);
  }

  pb::UpsertUserExerciseOverlayResponse out;
  if (reply->overlay.has_value()) {
    to_proto(*reply->overlay, out.mutable_overlay());
  }
  out.set_kept_newer(reply->kept_newer);
  return serialize_proto_response(http::status::ok, out, meta);
}

[[nodiscard]] http::response<http::string_body> handle_save_equipment_profile(
    const http::request<http::string_body>& req, const CatalogRouteContext& ctx,
    const ResponseMeta& meta) {
  pb::SaveEquipmentSetupProfileRequest pb_req;
  if (auto err = decode_request_body(req, pb_req, meta)) {
    return *err;
  }
  if (!pb_req.has_profile()) {
    return make_api_error(http::status::bad_request, pb::ERROR_CODE_INVALID_ARGUMENT,
                          "profile payload is required", meta,
                          {cat::FieldValidationIssue{
                              .field_path = "profile",
                              .code = "required",
                              .message = "profile must be provided",
                          }});
  }

  core::EquipmentSetupProfile profile = from_proto(pb_req.profile());
  if (auto denied =
          enforce_tenant_user_id(profile.user_id, "profile.user_id", ctx.auth.user_id, meta)) {
    return *denied;
  }
  profile.user_id = ctx.auth.user_id;

  auto reply = send_catalog_bus_request<cat::SaveEquipmentSetupProfileReply>(
      ctx, cat::SaveEquipmentSetupProfileRequest{.profile = std::move(profile)});
  if (!reply.has_value()) {
    return make_bus_error(reply.error(), meta);
  }
  if (!reply->ok) {
    return make_catalog_reply_error(*reply, meta);
  }

  pb::SaveEquipmentSetupProfileResponse out;
  if (reply->profile.has_value()) {
    to_proto(*reply->profile, out.mutable_profile());
  }
  out.set_kept_newer(reply->kept_newer);
  return serialize_proto_response(http::status::ok, out, meta);
}

[[nodiscard]] http::response<http::string_body> handle_upsert_pinned_note(
    const http::request<http::string_body>& req, const CatalogRouteContext& ctx,
    const ResponseMeta& meta) {
  pb::UpsertPinnedNoteRequest pb_req;
  if (auto err = decode_request_body(req, pb_req, meta)) {
    return *err;
  }
  if (!pb_req.has_note()) {
    return make_api_error(http::status::bad_request, pb::ERROR_CODE_INVALID_ARGUMENT,
                          "note payload is required", meta,
                          {cat::FieldValidationIssue{
                              .field_path = "note",
                              .code = "required",
                              .message = "note must be provided",
                          }});
  }

  core::PinnedNote note = from_proto(pb_req.note());
  if (auto denied = enforce_tenant_user_id(note.user_id, "note.user_id", ctx.auth.user_id, meta)) {
    return *denied;
  }
  note.user_id = ctx.auth.user_id;

  auto reply = send_catalog_bus_request<cat::UpsertPinnedNoteReply>(
      ctx, cat::UpsertPinnedNoteRequest{.note = std::move(note)});
  if (!reply.has_value()) {
    return make_bus_error(reply.error(), meta);
  }
  if (!reply->ok) {
    return make_catalog_reply_error(*reply, meta);
  }

  pb::UpsertPinnedNoteResponse out;
  if (reply->note.has_value()) {
    to_proto(*reply->note, out.mutable_note());
  }
  out.set_kept_newer(reply->kept_newer);
  return serialize_proto_response(http::status::ok, out, meta);
}

[[nodiscard]] http::response<http::string_body> handle_dismiss_pinned_note(
    const http::request<http::string_body>& req, std::string_view note_id,
    std::string_view raw_query, const CatalogRouteContext& ctx, const ResponseMeta& meta) {
  auto params = parse_query_params(raw_query);
  if (!params.has_value()) {
    return make_api_error(http::status::bad_request, pb::ERROR_CODE_INVALID_ARGUMENT,
                          "malformed query string", meta);
  }
  if (auto supplied_uid = optional_query_string(*params, "user_id"); supplied_uid.has_value()) {
    if (auto denied = enforce_tenant_user_id(*supplied_uid, "user_id", ctx.auth.user_id, meta)) {
      return *denied;
    }
  }
  if (!req.body().empty()) {
    pb::DismissPinnedNoteRequest pb_req;
    if (auto err = decode_request_body(req, pb_req, meta)) {
      return *err;
    }
    if (auto denied = enforce_tenant_user_id(pb_req.user_id(), "user_id", ctx.auth.user_id, meta)) {
      return *denied;
    }
    if (!pb_req.note_id().empty() && pb_req.note_id() != note_id) {
      return make_api_error(http::status::bad_request, pb::ERROR_CODE_INVALID_ARGUMENT,
                            "body note_id does not match URL path note_id", meta,
                            {cat::FieldValidationIssue{
                                .field_path = "note_id",
                                .code = "path_mismatch",
                                .message = "body note_id must match URL path parameter",
                            }});
    }
  }

  cat::DismissPinnedNoteRequest bus_req{
      .user_id = ctx.auth.user_id,
      .note_id = std::string(note_id),
      .updated_at_epoch_ms = now_epoch_ms(),
  };
  auto reply = send_catalog_bus_request<cat::DismissPinnedNoteReply>(ctx, std::move(bus_req));
  if (!reply.has_value()) {
    return make_bus_error(reply.error(), meta);
  }
  if (!reply->ok) {
    return make_catalog_reply_error(*reply, meta);
  }

  pb::DismissPinnedNoteResponse out;
  if (reply->note.has_value()) {
    to_proto(*reply->note, out.mutable_note());
  }
  return serialize_proto_response(http::status::ok, out, meta);
}

[[nodiscard]] http::response<http::string_body> handle_list_programs(std::string_view raw_query,
                                                                     const CatalogRouteContext& ctx,
                                                                     const ResponseMeta& meta) {
  auto params = parse_query_params(raw_query);
  if (!params.has_value()) {
    return make_api_error(http::status::bad_request, pb::ERROR_CODE_INVALID_ARGUMENT,
                          "malformed query string", meta);
  }
  if (auto supplied_uid = optional_query_string(*params, "user_id"); supplied_uid.has_value()) {
    if (auto denied = enforce_tenant_user_id(*supplied_uid, "user_id", ctx.auth.user_id, meta)) {
      return *denied;
    }
  }
  auto include_archived = parse_bool_query(*params, "include_archived", false);
  if (!include_archived.has_value()) {
    return make_api_error(http::status::bad_request, pb::ERROR_CODE_INVALID_ARGUMENT,
                          "include_archived query parameter must be a boolean", meta,
                          {cat::FieldValidationIssue{
                              .field_path = "include_archived",
                              .code = "invalid_argument",
                              .message = "expected true/false/1/0",
                          }});
  }

  auto reply = send_catalog_bus_request<cat::ListProgramsReply>(
      ctx, cat::ListProgramsRequest{
               .user_id = ctx.auth.user_id,
               .include_archived = *include_archived,
           });
  if (!reply.has_value()) {
    return make_bus_error(reply.error(), meta);
  }
  if (!reply->ok) {
    return make_catalog_reply_error(*reply, meta);
  }

  pb::ListProgramsResponse out;
  for (const auto& prog : reply->programs) {
    to_proto(prog, out.add_programs());
  }
  return serialize_proto_response(http::status::ok, out, meta);
}

[[nodiscard]] http::response<http::string_body> handle_get_program(std::string_view program_id,
                                                                   std::string_view raw_query,
                                                                   const CatalogRouteContext& ctx,
                                                                   const ResponseMeta& meta) {
  auto params = parse_query_params(raw_query);
  if (!params.has_value()) {
    return make_api_error(http::status::bad_request, pb::ERROR_CODE_INVALID_ARGUMENT,
                          "malformed query string", meta);
  }
  if (auto supplied_uid = optional_query_string(*params, "user_id"); supplied_uid.has_value()) {
    if (auto denied = enforce_tenant_user_id(*supplied_uid, "user_id", ctx.auth.user_id, meta)) {
      return *denied;
    }
  }

  auto reply =
      send_catalog_bus_request<cat::GetProgramReply>(ctx, cat::GetProgramRequest{
                                                              .user_id = ctx.auth.user_id,
                                                              .program_id = std::string(program_id),
                                                          });
  if (!reply.has_value()) {
    return make_bus_error(reply.error(), meta);
  }
  if (!reply->ok) {
    return make_catalog_reply_error(*reply, meta);
  }

  pb::GetProgramResponse out;
  if (reply->program.has_value()) {
    to_proto(*reply->program, out.mutable_program());
  }
  for (const auto& bal : reply->planned_balance) {
    to_proto(bal, out.add_planned_balance());
  }
  for (const auto& meso : reply->mesocycles) {
    to_proto(meso, out.add_mesocycles());
  }
  return serialize_proto_response(http::status::ok, out, meta);
}

[[nodiscard]] std::optional<http::response<http::string_body>> validate_and_bind_program_tenant(
    core::Program& program, const CatalogRouteContext& ctx, const ResponseMeta& meta) {
  if (auto denied =
          enforce_tenant_user_id(program.user_id, "program.user_id", ctx.auth.user_id, meta)) {
    return denied;
  }
  program.user_id = ctx.auth.user_id;
  if (program.active_mesocycle.has_value()) {
    if (auto denied =
            enforce_tenant_user_id(program.active_mesocycle->user_id,
                                   "program.active_mesocycle.user_id", ctx.auth.user_id, meta)) {
      return denied;
    }
    program.active_mesocycle->user_id = ctx.auth.user_id;
  }
  return std::nullopt;
}

[[nodiscard]] http::response<http::string_body> handle_create_or_update_program(
    const http::request<http::string_body>& req, const CatalogRouteContext& ctx,
    const ResponseMeta& meta) {
  pb::CreateOrUpdateProgramRequest pb_req;
  if (auto err = decode_request_body(req, pb_req, meta)) {
    return *err;
  }
  if (!pb_req.has_program()) {
    return make_api_error(http::status::bad_request, pb::ERROR_CODE_INVALID_ARGUMENT,
                          "program payload is required", meta,
                          {cat::FieldValidationIssue{
                              .field_path = "program",
                              .code = "required",
                              .message = "program must be provided",
                          }});
  }

  core::Program program = from_proto(pb_req.program());
  if (auto denied = validate_and_bind_program_tenant(program, ctx, meta)) {
    return *denied;
  }

  auto reply = send_catalog_bus_request<cat::CreateOrUpdateProgramReply>(
      ctx, cat::CreateOrUpdateProgramRequest{.program = std::move(program)});
  if (!reply.has_value()) {
    return make_bus_error(reply.error(), meta);
  }
  if (!reply->ok) {
    return make_catalog_reply_error(*reply, meta);
  }

  pb::CreateOrUpdateProgramResponse out;
  if (reply->program.has_value()) {
    to_proto(*reply->program, out.mutable_program());
  }
  for (const auto& bal : reply->planned_balance) {
    to_proto(bal, out.add_planned_balance());
  }
  for (const auto& meso : reply->mesocycles) {
    to_proto(meso, out.add_mesocycles());
  }
  return serialize_proto_response(http::status::ok, out, meta);
}

[[nodiscard]] http::response<http::string_body> handle_delete_program(
    const http::request<http::string_body>& req, std::string_view program_id,
    const CatalogRouteContext& ctx, const ResponseMeta& meta) {
  pb::DeleteProgramRequest pb_req;
  if (auto err = decode_request_body(req, pb_req, meta)) {
    return *err;
  }
  if (auto denied = enforce_tenant_user_id(pb_req.user_id(), "user_id", ctx.auth.user_id, meta)) {
    return *denied;
  }
  if (!pb_req.program_id().empty() && pb_req.program_id() != program_id) {
    return make_api_error(http::status::bad_request, pb::ERROR_CODE_INVALID_ARGUMENT,
                          "body program_id does not match URL path program_id", meta,
                          {cat::FieldValidationIssue{
                              .field_path = "program_id",
                              .code = "path_mismatch",
                              .message = "body program_id must match URL path parameter",
                          }});
  }

  cat::DeleteProgramRequest bus_req{
      .user_id = ctx.auth.user_id,
      .program_id = std::string(program_id),
      .version = pb_req.version(),
  };
  auto reply = send_catalog_bus_request<cat::DeleteProgramReply>(ctx, std::move(bus_req));
  if (!reply.has_value()) {
    return make_bus_error(reply.error(), meta);
  }
  if (!reply->ok) {
    return make_catalog_reply_error(*reply, meta);
  }

  pb::DeleteProgramResponse out;
  out.set_program_id(reply->program_id);
  return serialize_proto_response(http::status::ok, out, meta);
}

[[nodiscard]] http::response<http::string_body> handle_advance_mesocycle_phase(
    const http::request<http::string_body>& req, std::string_view program_id,
    std::string_view mesocycle_id, const CatalogRouteContext& ctx, const ResponseMeta& meta) {
  pb::AdvanceMesocyclePhaseRequest pb_req;
  if (auto err = decode_request_body(req, pb_req, meta)) {
    return *err;
  }
  if (auto denied = enforce_tenant_user_id(pb_req.user_id(), "user_id", ctx.auth.user_id, meta)) {
    return *denied;
  }
  if (!pb_req.program_id().empty() && pb_req.program_id() != program_id) {
    return make_api_error(http::status::bad_request, pb::ERROR_CODE_INVALID_ARGUMENT,
                          "body program_id does not match URL path program_id", meta,
                          {cat::FieldValidationIssue{
                              .field_path = "program_id",
                              .code = "path_mismatch",
                              .message = "body program_id must match URL path parameter",
                          }});
  }
  if (!pb_req.mesocycle_id().empty() && pb_req.mesocycle_id() != mesocycle_id) {
    return make_api_error(http::status::bad_request, pb::ERROR_CODE_INVALID_ARGUMENT,
                          "body mesocycle_id does not match URL path mesocycle_id", meta,
                          {cat::FieldValidationIssue{
                              .field_path = "mesocycle_id",
                              .code = "path_mismatch",
                              .message = "body mesocycle_id must match URL path parameter",
                          }});
  }

  cat::AdvanceMesocyclePhaseRequest bus_req{
      .user_id = ctx.auth.user_id,
      .program_id = std::string(program_id),
      .mesocycle_id = std::string(mesocycle_id),
      .next_phase = from_proto(pb_req.next_phase()),
      .updated_at_epoch_ms = now_epoch_ms(),
  };
  auto reply = send_catalog_bus_request<cat::AdvanceMesocyclePhaseReply>(ctx, std::move(bus_req));
  if (!reply.has_value()) {
    return make_bus_error(reply.error(), meta);
  }
  if (!reply->ok) {
    return make_catalog_reply_error(*reply, meta);
  }

  pb::AdvanceMesocyclePhaseResponse out;
  if (reply->mesocycle.has_value()) {
    to_proto(*reply->mesocycle, out.mutable_mesocycle());
  }
  out.set_program_version(reply->program_version);
  return serialize_proto_response(http::status::ok, out, meta);
}

[[nodiscard]] http::response<http::string_body> handle_preview_program_balance(
    const http::request<http::string_body>& req, const CatalogRouteContext& ctx,
    const ResponseMeta& meta) {
  pb::PreviewProgramBalanceRequest pb_req;
  if (auto err = decode_request_body(req, pb_req, meta)) {
    return *err;
  }
  if (!pb_req.has_program()) {
    return make_api_error(http::status::bad_request, pb::ERROR_CODE_INVALID_ARGUMENT,
                          "program payload is required", meta,
                          {cat::FieldValidationIssue{
                              .field_path = "program",
                              .code = "required",
                              .message = "program must be provided",
                          }});
  }

  core::Program program = from_proto(pb_req.program());
  if (auto denied = validate_and_bind_program_tenant(program, ctx, meta)) {
    return *denied;
  }

  auto reply = send_catalog_bus_request<cat::PreviewProgramBalanceReply>(
      ctx, cat::PreviewProgramBalanceRequest{.program = std::move(program)});
  if (!reply.has_value()) {
    return make_bus_error(reply.error(), meta);
  }
  if (!reply->ok) {
    return make_catalog_reply_error(*reply, meta);
  }

  pb::PreviewProgramBalanceResponse out;
  for (const auto& bal : reply->planned_balance) {
    to_proto(bal, out.add_planned_balance());
  }
  return serialize_proto_response(http::status::ok, out, meta);
}

[[nodiscard]] http::response<http::string_body> dispatch_registry_route(
    const http::request<http::string_body>& req, const std::vector<std::string>& segs,
    std::string_view raw_query, const CatalogRouteContext& ctx, const ResponseMeta& meta) {
  const auto method = req.method();
  if (segs.size() == 4 && segs[3] == "muscle-groups") {
    if (method == http::verb::get || method == http::verb::head) {
      return handle_list_muscle_groups(ctx, meta);
    }
    return method_not_allowed("GET, HEAD", meta);
  }
  if (segs.size() == 4 && segs[3] == "exercises") {
    if (method == http::verb::get || method == http::verb::head) {
      return handle_list_exercises(raw_query, ctx, meta);
    }
    return method_not_allowed("GET, HEAD", meta);
  }
  if (segs.size() == 5 && segs[3] == "exercises" && segs[4] == "master") {
    if (method == http::verb::post) {
      return handle_append_master_exercise(req, ctx, meta);
    }
    return method_not_allowed("POST", meta);
  }
  if (segs.size() == 5 && segs[3] == "exercises" && segs[4] == "overlay") {
    if (method == http::verb::put) {
      return handle_upsert_overlay(req, ctx, meta);
    }
    return method_not_allowed("PUT", meta);
  }
  return make_api_error(http::status::not_found, pb::ERROR_CODE_NOT_FOUND,
                        "catalog registry route not found", meta);
}

[[nodiscard]] http::response<http::string_body> dispatch_programs_route(
    const http::request<http::string_body>& req, const std::vector<std::string>& segs,
    std::string_view raw_query, const CatalogRouteContext& ctx, const ResponseMeta& meta) {
  const auto method = req.method();
  if (segs.size() == 3) {
    if (method == http::verb::get || method == http::verb::head) {
      return handle_list_programs(raw_query, ctx, meta);
    }
    if (method == http::verb::post || method == http::verb::put) {
      return handle_create_or_update_program(req, ctx, meta);
    }
    return method_not_allowed("GET, HEAD, POST, PUT", meta);
  }
  if (segs.size() == 4 && segs[3] == "preview-balance") {
    if (method == http::verb::post) {
      return handle_preview_program_balance(req, ctx, meta);
    }
    return method_not_allowed("POST", meta);
  }
  if (segs.size() == 4 && !segs[3].empty()) {
    if (method == http::verb::get || method == http::verb::head) {
      return handle_get_program(segs[3], raw_query, ctx, meta);
    }
    return method_not_allowed("GET, HEAD", meta);
  }
  if (segs.size() == 5 && !segs[3].empty() && segs[4] == "delete") {
    if (method == http::verb::post) {
      return handle_delete_program(req, segs[3], ctx, meta);
    }
    return method_not_allowed("POST", meta);
  }
  if (segs.size() == 7 && !segs[3].empty() && segs[4] == "mesocycles" && !segs[5].empty() &&
      segs[6] == "advance") {
    if (method == http::verb::post) {
      return handle_advance_mesocycle_phase(req, segs[3], segs[5], ctx, meta);
    }
    return method_not_allowed("POST", meta);
  }
  return make_api_error(http::status::not_found, pb::ERROR_CODE_NOT_FOUND,
                        "program route not found", meta);
}

}  // namespace

http::response<http::string_body> make_catalog_rejection(
    const http::request<http::string_body>& req, std::string_view correlation_id,
    http::status status, std::string_view message) {
  const ResponseMeta meta = make_response_meta(req, correlation_id);
  pb::ErrorCode code = pb::ERROR_CODE_INTERNAL;
  if (status == http::status::forbidden || status == http::status::misdirected_request) {
    code = pb::ERROR_CODE_PERMISSION_DENIED;
  } else if (status == http::status::service_unavailable) {
    code = pb::ERROR_CODE_UNAVAILABLE;
  } else if (http::to_status_class(status) == http::status_class::client_error) {
    code = pb::ERROR_CODE_INVALID_ARGUMENT;
  }
  return make_api_error(status, code, message, meta);
}

bool is_supported_request_content_type(std::string_view content_type) {
  const std::string ct = to_lower_ascii(media_type_only(content_type));
  return ct == "application/json" || ct == "application/x-protobuf" ||
         ct == "application/protobuf" || ct == "application/octet-stream";
}

http::response<http::string_body> handle_catalog_v1_request(
    const http::request<http::string_body>& req, const std::vector<std::string>& segments,
    std::string_view raw_query, const CatalogRouteContext& ctx) {
  const ResponseMeta meta = make_response_meta(req, ctx.correlation_id_header);
  if (segments.size() < 3 || segments[0] != "api" || segments[1] != "v1") {
    return make_api_error(http::status::not_found, pb::ERROR_CODE_NOT_FOUND, "API route not found",
                          meta);
  }

  const auto method = req.method();
  if (segments[2] == "registry") {
    return dispatch_registry_route(req, segments, raw_query, ctx, meta);
  }
  if (segments[2] == "profiles" && segments.size() == 4 && segments[3] == "equipment") {
    if (method == http::verb::post || method == http::verb::put) {
      return handle_save_equipment_profile(req, ctx, meta);
    }
    return method_not_allowed("POST, PUT", meta);
  }
  if (segments[2] == "notes" && segments.size() == 4 && segments[3] == "pinned") {
    if (method == http::verb::post || method == http::verb::put) {
      return handle_upsert_pinned_note(req, ctx, meta);
    }
    return method_not_allowed("POST, PUT", meta);
  }
  if (segments[2] == "notes" && segments.size() == 6 && segments[3] == "pinned" &&
      !segments[4].empty() && segments[5] == "dismiss") {
    if (method == http::verb::post) {
      return handle_dismiss_pinned_note(req, segments[4], raw_query, ctx, meta);
    }
    return method_not_allowed("POST", meta);
  }
  if (segments[2] == "programs") {
    return dispatch_programs_route(req, segments, raw_query, ctx, meta);
  }

  return make_api_error(http::status::not_found, pb::ERROR_CODE_NOT_FOUND, "API route not found",
                        meta);
}

}  // namespace lift_lab::transport
