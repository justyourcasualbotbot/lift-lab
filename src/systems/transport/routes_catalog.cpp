#include "systems/transport/routes_catalog.hpp"

#include <google/protobuf/message.h>
#include <google/protobuf/stubs/stringpiece.h>
#include <google/protobuf/util/json_util.h>

#include <algorithm>
#include <cctype>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <iostream>
#include <lift_core/core_types.hpp>
#include <optional>
#include <string>
#include <string_view>
#include <unordered_map>
#include <utility>
#include <vector>

#include "catalog_api.pb.h"
#include "common.pb.h"
#include "domain.pb.h"
#include "systems/catalog_program/catalog_program_types.hpp"

namespace lift_lab::transport {

namespace {

namespace http = boost::beast::http;
namespace pb = liftlab::v1;
namespace cat = lift_lab::catalog_program;

constexpr std::string_view kProtobufContentType = "application/x-protobuf";
constexpr std::string_view kJsonContentType = "application/json; charset=utf-8";
constexpr std::string_view kCacheNoStore = "no-store";
constexpr std::string_view kCorrelationHeader = "X-Correlation-Id";

enum class WireFormat : std::uint8_t {
  kProtobuf,
  kJson,
};

[[nodiscard]] core::TimestampMs now_epoch_ms() noexcept {
  return std::chrono::duration_cast<std::chrono::milliseconds>(
             std::chrono::system_clock::now().time_since_epoch())
      .count();
}

[[nodiscard]] std::string to_lower_ascii(std::string_view input) {
  std::string out(input);
  std::ranges::transform(out, out.begin(),
                         [](unsigned char ch) { return static_cast<char>(std::tolower(ch)); });
  return out;
}

[[nodiscard]] std::string_view header_view(const http::request<http::string_body>& req,
                                           http::field field) noexcept {
  if (const auto it = req.find(field); it != req.end()) {
    return {it->value().data(), it->value().size()};
  }
  return {};
}

[[nodiscard]] std::string_view media_type_only(std::string_view raw) noexcept {
  const std::size_t semi = raw.find(';');
  std::string_view base = (semi == std::string_view::npos) ? raw : raw.substr(0, semi);
  while (!base.empty() && (base.front() == ' ' || base.front() == '\t')) {
    base.remove_prefix(1);
  }
  while (!base.empty() && (base.back() == ' ' || base.back() == '\t')) {
    base.remove_suffix(1);
  }
  return base;
}

[[nodiscard]] WireFormat select_response_format(const http::request<http::string_body>& req) {
  const std::string accept = to_lower_ascii(header_view(req, http::field::accept));
  const bool accept_proto = accept.find("application/x-protobuf") != std::string::npos ||
                            accept.find("application/protobuf") != std::string::npos;
  const bool accept_json = accept.find("application/json") != std::string::npos;
  if (accept_proto) {
    return WireFormat::kProtobuf;
  }
  if (accept_json) {
    return WireFormat::kJson;
  }
  const std::string content_type = to_lower_ascii(header_view(req, http::field::content_type));
  if (content_type.find("application/json") != std::string::npos) {
    return WireFormat::kJson;
  }
  return WireFormat::kProtobuf;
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

// =============================================================================
// Protobuf Serialization & Error Envelope Helpers
// =============================================================================

struct ResponseMeta {
  unsigned version = 11;
  bool keep_alive = false;
  bool head_only = false;
  WireFormat format = WireFormat::kProtobuf;
  std::string correlation_id;
};

[[nodiscard]] ResponseMeta make_response_meta(const http::request<http::string_body>& req,
                                              const CatalogRouteContext& ctx) {
  return ResponseMeta{
      .version = req.version(),
      .keep_alive = req.keep_alive(),
      .head_only = (req.method() == http::verb::head),
      .format = select_response_format(req),
      .correlation_id = ctx.correlation_id_header,
  };
}

[[nodiscard]] http::response<http::string_body> serialize_proto_response(
    http::status status, const google::protobuf::Message& msg, const ResponseMeta& meta,
    std::optional<std::string_view> allow_header = std::nullopt) {
  std::string wire;
  std::string_view content_type = kProtobufContentType;
  if (meta.format == WireFormat::kJson) {
    content_type = kJsonContentType;
    google::protobuf::util::JsonPrintOptions opts;
    const auto st = google::protobuf::util::MessageToJsonString(msg, &wire, opts);
    if (!st.ok()) {
      wire = R"({"error":{"code":"ERROR_CODE_INTERNAL","message":"failed to encode response"}})";
      status = http::status::internal_server_error;
    }
  } else {
    if (!msg.SerializeToString(&wire)) {
      wire.clear();
      status = http::status::internal_server_error;
    }
  }

  http::response<http::string_body> res{status, meta.version};
  res.set(http::field::content_type, content_type);
  res.set(http::field::cache_control, kCacheNoStore);
  if (!meta.correlation_id.empty()) {
    res.set(kCorrelationHeader, meta.correlation_id);
  }
  if (allow_header.has_value()) {
    res.set(http::field::allow, *allow_header);
  }
  res.keep_alive(meta.keep_alive);
  if (meta.head_only) {
    res.content_length(wire.size());
  } else {
    res.body() = std::move(wire);
    res.prepare_payload();
  }
  return res;
}

[[nodiscard]] std::string_view server_fault_message(http::status status) noexcept {
  if (status == http::status::service_unavailable) {
    return "service temporarily unavailable";
  }
  if (status == http::status::gateway_timeout) {
    return "request timed out";
  }
  return "internal server error";
}

[[nodiscard]] http::response<http::string_body> make_api_error(
    http::status http_status, pb::ErrorCode proto_code, std::string_view message,
    const ResponseMeta& meta, const std::vector<cat::FieldValidationIssue>& field_errors = {},
    const std::vector<std::pair<std::string, std::string>>& details = {},
    std::optional<std::string_view> allow_header = std::nullopt) {
  // A server fault may carry SQLite text, paths or bus endpoint names: those go to
  // stderr under the request ID, and the client gets a generic message.
  const bool server_fault = http::to_status_class(http_status) == http::status_class::server_error;
  std::string_view public_message = message;
  if (server_fault) {
    std::cerr << "transport: request " + meta.correlation_id + " failed with " +
                     std::to_string(static_cast<unsigned>(http_status)) + ": " +
                     std::string(message) + '\n';
    public_message = server_fault_message(http_status);
  }

  pb::CatalogApiErrorResponse env;
  auto* err = env.mutable_error();
  err->set_code(proto_code);
  err->set_message(std::string(public_message));
  err->set_request_id(meta.correlation_id);
  for (const auto& [key, val] : details) {
    (*err->mutable_details())[key] = val;
  }
  for (const auto& issue : server_fault ? std::vector<cat::FieldValidationIssue>{} : field_errors) {
    auto* fe = env.add_field_errors();
    fe->set_field_path(issue.field_path);
    fe->set_code(issue.code);
    fe->set_message(issue.message);
  }
  return serialize_proto_response(http_status, env, meta, allow_header);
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

[[nodiscard]] http::response<http::string_body> make_bus_error(const ws::BusError& err,
                                                               const ResponseMeta& meta) {
  http::status status = http::status::internal_server_error;
  pb::ErrorCode code = pb::ERROR_CODE_INTERNAL;
  switch (err.code) {
    case ws::BusErrorCode::Timeout:
      status = http::status::gateway_timeout;
      code = pb::ERROR_CODE_UNAVAILABLE;
      break;
    case ws::BusErrorCode::NoCommandHandler:
    case ws::BusErrorCode::BusStopped:
    case ws::BusErrorCode::QueueFull:
      status = http::status::service_unavailable;
      code = pb::ERROR_CODE_UNAVAILABLE;
      break;
    case ws::BusErrorCode::InvalidArgument:
      status = http::status::bad_request;
      code = pb::ERROR_CODE_INVALID_ARGUMENT;
      break;
    case ws::BusErrorCode::DuplicateCommandHandler:
    case ws::BusErrorCode::HandlerThrew:
      status = http::status::internal_server_error;
      code = pb::ERROR_CODE_INTERNAL;
      break;
  }
  return make_api_error(status, code, ws::format_bus_error(err), meta, {},
                        {{"bus_error_code", std::string(ws::to_string(err.code))}});
}

template <typename ProtoMsg>
[[nodiscard]] std::optional<http::response<http::string_body>> decode_request_body(
    const http::request<http::string_body>& req, ProtoMsg& out, const ResponseMeta& meta) {
  const std::string ct =
      to_lower_ascii(media_type_only(header_view(req, http::field::content_type)));
  const std::string& body = req.body();

  if (ct == "application/json") {
    google::protobuf::util::JsonParseOptions opts;
    opts.ignore_unknown_fields = false;
    const auto status = google::protobuf::util::JsonStringToMessage(
        google::protobuf::StringPiece(body.data(), body.size()), &out, opts);
    if (!status.ok()) {
      const std::string err_msg(status.message().data(), status.message().size());
      return make_api_error(http::status::bad_request, pb::ERROR_CODE_INVALID_ARGUMENT,
                            "invalid JSON request body: " + err_msg, meta);
    }
    return std::nullopt;
  }

  if (ct.empty() || ct == "application/x-protobuf" || ct == "application/protobuf" ||
      ct == "application/octet-stream") {
    if (!out.ParseFromString(body)) {
      return make_api_error(http::status::bad_request, pb::ERROR_CODE_INVALID_ARGUMENT,
                            "invalid Protobuf request body", meta);
    }
    return std::nullopt;
  }

  return make_api_error(
      http::status::unsupported_media_type, pb::ERROR_CODE_INVALID_ARGUMENT,
      "unsupported Content-Type '" + ct + "'; expected application/x-protobuf or application/json",
      meta);
}

[[nodiscard]] std::optional<http::response<http::string_body>> enforce_tenant_user_id(
    std::string_view supplied_user_id, std::string_view field_path, const CatalogRouteContext& ctx,
    const ResponseMeta& meta) {
  if (!supplied_user_id.empty() && supplied_user_id != ctx.auth.user_id) {
    return make_api_error(
        http::status::forbidden, pb::ERROR_CODE_PERMISSION_DENIED,
        "cross-tenant user_id mismatch: authenticated user does not match requested user_id", meta,
        {cat::FieldValidationIssue{
            .field_path = std::string(field_path),
            .code = "permission_denied",
            .message = "user_id does not match authenticated user",
        }});
  }
  return std::nullopt;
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
// Enum Conversions (lift_lab::core <-> liftlab::v1)
// =============================================================================

[[nodiscard]] core::WeightUnit from_proto(pb::WeightUnit val) noexcept {
  switch (val) {
    case pb::WEIGHT_UNIT_KG:
      return core::WeightUnit::kKg;
    case pb::WEIGHT_UNIT_LB:
      return core::WeightUnit::kLb;
    case pb::WEIGHT_UNIT_UNSPECIFIED:
    default:
      return core::WeightUnit::kUnspecified;
  }
}

[[nodiscard]] pb::WeightUnit to_proto(core::WeightUnit val) noexcept {
  switch (val) {
    case core::WeightUnit::kUnspecified:
      return pb::WEIGHT_UNIT_UNSPECIFIED;
    case core::WeightUnit::kKg:
      return pb::WEIGHT_UNIT_KG;
    case core::WeightUnit::kLb:
      return pb::WEIGHT_UNIT_LB;
  }
  return pb::WEIGHT_UNIT_UNSPECIFIED;
}

[[nodiscard]] pb::MuscleRegion to_proto(core::MuscleRegion val) noexcept {
  switch (val) {
    case core::MuscleRegion::kUnspecified:
      return pb::MUSCLE_REGION_UNSPECIFIED;
    case core::MuscleRegion::kUpperPush:
      return pb::MUSCLE_REGION_UPPER_PUSH;
    case core::MuscleRegion::kUpperPull:
      return pb::MUSCLE_REGION_UPPER_PULL;
    case core::MuscleRegion::kLowerQuad:
      return pb::MUSCLE_REGION_LOWER_QUAD;
    case core::MuscleRegion::kLowerHinge:
      return pb::MUSCLE_REGION_LOWER_HINGE;
    case core::MuscleRegion::kCore:
      return pb::MUSCLE_REGION_CORE;
    case core::MuscleRegion::kArms:
      return pb::MUSCLE_REGION_ARMS;
    case core::MuscleRegion::kCalvesForearms:
      return pb::MUSCLE_REGION_CALVES_FOREARMS;
    case core::MuscleRegion::kFullBody:
      return pb::MUSCLE_REGION_FULL_BODY;
  }
  return pb::MUSCLE_REGION_UNSPECIFIED;
}

[[nodiscard]] core::MovementPattern from_proto(pb::MovementPattern val) noexcept {
  switch (val) {
    case pb::MOVEMENT_PATTERN_HORIZONTAL_PUSH:
      return core::MovementPattern::kHorizontalPush;
    case pb::MOVEMENT_PATTERN_VERTICAL_PUSH:
      return core::MovementPattern::kVerticalPush;
    case pb::MOVEMENT_PATTERN_HORIZONTAL_PULL:
      return core::MovementPattern::kHorizontalPull;
    case pb::MOVEMENT_PATTERN_VERTICAL_PULL:
      return core::MovementPattern::kVerticalPull;
    case pb::MOVEMENT_PATTERN_SQUAT:
      return core::MovementPattern::kSquat;
    case pb::MOVEMENT_PATTERN_HINGE:
      return core::MovementPattern::kHinge;
    case pb::MOVEMENT_PATTERN_LUNGE:
      return core::MovementPattern::kLunge;
    case pb::MOVEMENT_PATTERN_ISOLATION:
      return core::MovementPattern::kIsolation;
    case pb::MOVEMENT_PATTERN_CARRY:
      return core::MovementPattern::kCarry;
    case pb::MOVEMENT_PATTERN_CORE:
      return core::MovementPattern::kCore;
    case pb::MOVEMENT_PATTERN_UNSPECIFIED:
    default:
      return core::MovementPattern::kUnspecified;
  }
}

[[nodiscard]] pb::MovementPattern to_proto(core::MovementPattern val) noexcept {
  switch (val) {
    case core::MovementPattern::kUnspecified:
      return pb::MOVEMENT_PATTERN_UNSPECIFIED;
    case core::MovementPattern::kHorizontalPush:
      return pb::MOVEMENT_PATTERN_HORIZONTAL_PUSH;
    case core::MovementPattern::kVerticalPush:
      return pb::MOVEMENT_PATTERN_VERTICAL_PUSH;
    case core::MovementPattern::kHorizontalPull:
      return pb::MOVEMENT_PATTERN_HORIZONTAL_PULL;
    case core::MovementPattern::kVerticalPull:
      return pb::MOVEMENT_PATTERN_VERTICAL_PULL;
    case core::MovementPattern::kSquat:
      return pb::MOVEMENT_PATTERN_SQUAT;
    case core::MovementPattern::kHinge:
      return pb::MOVEMENT_PATTERN_HINGE;
    case core::MovementPattern::kLunge:
      return pb::MOVEMENT_PATTERN_LUNGE;
    case core::MovementPattern::kIsolation:
      return pb::MOVEMENT_PATTERN_ISOLATION;
    case core::MovementPattern::kCarry:
      return pb::MOVEMENT_PATTERN_CARRY;
    case core::MovementPattern::kCore:
      return pb::MOVEMENT_PATTERN_CORE;
  }
  return pb::MOVEMENT_PATTERN_UNSPECIFIED;
}

[[nodiscard]] core::EquipmentCategory from_proto(pb::EquipmentCategory val) noexcept {
  switch (val) {
    case pb::EQUIPMENT_CATEGORY_BARBELL:
      return core::EquipmentCategory::kBarbell;
    case pb::EQUIPMENT_CATEGORY_DUMBBELL:
      return core::EquipmentCategory::kDumbbell;
    case pb::EQUIPMENT_CATEGORY_CABLE:
      return core::EquipmentCategory::kCable;
    case pb::EQUIPMENT_CATEGORY_MACHINE:
      return core::EquipmentCategory::kMachine;
    case pb::EQUIPMENT_CATEGORY_BODYWEIGHT:
      return core::EquipmentCategory::kBodyweight;
    case pb::EQUIPMENT_CATEGORY_SMITH_MACHINE:
      return core::EquipmentCategory::kSmithMachine;
    case pb::EQUIPMENT_CATEGORY_KETTLEBELL:
      return core::EquipmentCategory::kKettlebell;
    case pb::EQUIPMENT_CATEGORY_BAND:
      return core::EquipmentCategory::kBand;
    case pb::EQUIPMENT_CATEGORY_SPECIALTY:
      return core::EquipmentCategory::kSpecialty;
    case pb::EQUIPMENT_CATEGORY_UNSPECIFIED:
    default:
      return core::EquipmentCategory::kUnspecified;
  }
}

[[nodiscard]] pb::EquipmentCategory to_proto(core::EquipmentCategory val) noexcept {
  switch (val) {
    case core::EquipmentCategory::kUnspecified:
      return pb::EQUIPMENT_CATEGORY_UNSPECIFIED;
    case core::EquipmentCategory::kBarbell:
      return pb::EQUIPMENT_CATEGORY_BARBELL;
    case core::EquipmentCategory::kDumbbell:
      return pb::EQUIPMENT_CATEGORY_DUMBBELL;
    case core::EquipmentCategory::kCable:
      return pb::EQUIPMENT_CATEGORY_CABLE;
    case core::EquipmentCategory::kMachine:
      return pb::EQUIPMENT_CATEGORY_MACHINE;
    case core::EquipmentCategory::kBodyweight:
      return pb::EQUIPMENT_CATEGORY_BODYWEIGHT;
    case core::EquipmentCategory::kSmithMachine:
      return pb::EQUIPMENT_CATEGORY_SMITH_MACHINE;
    case core::EquipmentCategory::kKettlebell:
      return pb::EQUIPMENT_CATEGORY_KETTLEBELL;
    case core::EquipmentCategory::kBand:
      return pb::EQUIPMENT_CATEGORY_BAND;
    case core::EquipmentCategory::kSpecialty:
      return pb::EQUIPMENT_CATEGORY_SPECIALTY;
  }
  return pb::EQUIPMENT_CATEGORY_UNSPECIFIED;
}

[[nodiscard]] core::ProgramStatus from_proto(pb::ProgramStatus val) noexcept {
  switch (val) {
    case pb::PROGRAM_STATUS_DRAFT:
      return core::ProgramStatus::kDraft;
    case pb::PROGRAM_STATUS_ACTIVE:
      return core::ProgramStatus::kActive;
    case pb::PROGRAM_STATUS_COMPLETED:
      return core::ProgramStatus::kCompleted;
    case pb::PROGRAM_STATUS_ARCHIVED:
      return core::ProgramStatus::kArchived;
    case pb::PROGRAM_STATUS_UNSPECIFIED:
    default:
      return core::ProgramStatus::kUnspecified;
  }
}

[[nodiscard]] pb::ProgramStatus to_proto(core::ProgramStatus val) noexcept {
  switch (val) {
    case core::ProgramStatus::kUnspecified:
      return pb::PROGRAM_STATUS_UNSPECIFIED;
    case core::ProgramStatus::kDraft:
      return pb::PROGRAM_STATUS_DRAFT;
    case core::ProgramStatus::kActive:
      return pb::PROGRAM_STATUS_ACTIVE;
    case core::ProgramStatus::kCompleted:
      return pb::PROGRAM_STATUS_COMPLETED;
    case core::ProgramStatus::kArchived:
      return pb::PROGRAM_STATUS_ARCHIVED;
  }
  return pb::PROGRAM_STATUS_UNSPECIFIED;
}

[[nodiscard]] core::MesocyclePhase from_proto(pb::MesocyclePhase val) noexcept {
  switch (val) {
    case pb::MESOCYCLE_PHASE_INITIAL:
      return core::MesocyclePhase::kInitial;
    case pb::MESOCYCLE_PHASE_INTENSE:
      return core::MesocyclePhase::kIntense;
    case pb::MESOCYCLE_PHASE_DELOAD:
      return core::MesocyclePhase::kDeload;
    case pb::MESOCYCLE_PHASE_BENCHMARK:
      return core::MesocyclePhase::kBenchmark;
    case pb::MESOCYCLE_PHASE_UNSPECIFIED:
    default:
      return core::MesocyclePhase::kUnspecified;
  }
}

[[nodiscard]] pb::MesocyclePhase to_proto(core::MesocyclePhase val) noexcept {
  switch (val) {
    case core::MesocyclePhase::kUnspecified:
      return pb::MESOCYCLE_PHASE_UNSPECIFIED;
    case core::MesocyclePhase::kInitial:
      return pb::MESOCYCLE_PHASE_INITIAL;
    case core::MesocyclePhase::kIntense:
      return pb::MESOCYCLE_PHASE_INTENSE;
    case core::MesocyclePhase::kDeload:
      return pb::MESOCYCLE_PHASE_DELOAD;
    case core::MesocyclePhase::kBenchmark:
      return pb::MESOCYCLE_PHASE_BENCHMARK;
  }
  return pb::MESOCYCLE_PHASE_UNSPECIFIED;
}

[[nodiscard]] core::ExerciseStructuralType from_proto(pb::ExerciseStructuralType val) noexcept {
  switch (val) {
    case pb::EXERCISE_STRUCTURAL_TYPE_STANDARD:
      return core::ExerciseStructuralType::kStandard;
    case pb::EXERCISE_STRUCTURAL_TYPE_GIANT_SET:
      return core::ExerciseStructuralType::kGiantSet;
    case pb::EXERCISE_STRUCTURAL_TYPE_MYOREP_MATCH:
      return core::ExerciseStructuralType::kMyorepMatch;
    case pb::EXERCISE_STRUCTURAL_TYPE_SUPERSET:
      return core::ExerciseStructuralType::kSuperset;
    case pb::EXERCISE_STRUCTURAL_TYPE_UNSPECIFIED:
    default:
      return core::ExerciseStructuralType::kUnspecified;
  }
}

[[nodiscard]] pb::ExerciseStructuralType to_proto(core::ExerciseStructuralType val) noexcept {
  switch (val) {
    case core::ExerciseStructuralType::kUnspecified:
      return pb::EXERCISE_STRUCTURAL_TYPE_UNSPECIFIED;
    case core::ExerciseStructuralType::kStandard:
      return pb::EXERCISE_STRUCTURAL_TYPE_STANDARD;
    case core::ExerciseStructuralType::kGiantSet:
      return pb::EXERCISE_STRUCTURAL_TYPE_GIANT_SET;
    case core::ExerciseStructuralType::kMyorepMatch:
      return pb::EXERCISE_STRUCTURAL_TYPE_MYOREP_MATCH;
    case core::ExerciseStructuralType::kSuperset:
      return pb::EXERCISE_STRUCTURAL_TYPE_SUPERSET;
  }
  return pb::EXERCISE_STRUCTURAL_TYPE_UNSPECIFIED;
}

[[nodiscard]] core::IntensifierType from_proto(pb::IntensifierType val) noexcept {
  switch (val) {
    case pb::INTENSIFIER_TYPE_NONE:
      return core::IntensifierType::kNone;
    case pb::INTENSIFIER_TYPE_DROPSET:
      return core::IntensifierType::kDropset;
    case pb::INTENSIFIER_TYPE_MYOREP:
      return core::IntensifierType::kMyorep;
    case pb::INTENSIFIER_TYPE_LONG_LENGTH_PARTIALS:
      return core::IntensifierType::kLongLengthPartials;
    case pb::INTENSIFIER_TYPE_UNSPECIFIED:
    default:
      return core::IntensifierType::kUnspecified;
  }
}

[[nodiscard]] pb::IntensifierType to_proto(core::IntensifierType val) noexcept {
  switch (val) {
    case core::IntensifierType::kUnspecified:
      return pb::INTENSIFIER_TYPE_UNSPECIFIED;
    case core::IntensifierType::kNone:
      return pb::INTENSIFIER_TYPE_NONE;
    case core::IntensifierType::kDropset:
      return pb::INTENSIFIER_TYPE_DROPSET;
    case core::IntensifierType::kMyorep:
      return pb::INTENSIFIER_TYPE_MYOREP;
    case core::IntensifierType::kLongLengthPartials:
      return pb::INTENSIFIER_TYPE_LONG_LENGTH_PARTIALS;
  }
  return pb::INTENSIFIER_TYPE_UNSPECIFIED;
}

[[nodiscard]] core::PinnedNoteStatus from_proto(pb::PinnedNoteStatus val) noexcept {
  switch (val) {
    case pb::PINNED_NOTE_STATUS_ACTIVE:
      return core::PinnedNoteStatus::kActive;
    case pb::PINNED_NOTE_STATUS_DISMISSED:
      return core::PinnedNoteStatus::kDismissed;
    case pb::PINNED_NOTE_STATUS_UNSPECIFIED:
    default:
      return core::PinnedNoteStatus::kUnspecified;
  }
}

[[nodiscard]] pb::PinnedNoteStatus to_proto(core::PinnedNoteStatus val) noexcept {
  switch (val) {
    case core::PinnedNoteStatus::kUnspecified:
      return pb::PINNED_NOTE_STATUS_UNSPECIFIED;
    case core::PinnedNoteStatus::kActive:
      return pb::PINNED_NOTE_STATUS_ACTIVE;
    case core::PinnedNoteStatus::kDismissed:
      return pb::PINNED_NOTE_STATUS_DISMISSED;
  }
  return pb::PINNED_NOTE_STATUS_UNSPECIFIED;
}

[[nodiscard]] pb::MuscleGuardrailStatus to_proto(core::MuscleGuardrailStatus val) noexcept {
  switch (val) {
    case core::MuscleGuardrailStatus::kUnspecified:
      return pb::MUSCLE_GUARDRAIL_STATUS_UNSPECIFIED;
    case core::MuscleGuardrailStatus::kUnderTrained:
      return pb::MUSCLE_GUARDRAIL_STATUS_UNDER_TRAINED;
    case core::MuscleGuardrailStatus::kOptimal:
      return pb::MUSCLE_GUARDRAIL_STATUS_OPTIMAL;
    case core::MuscleGuardrailStatus::kApproachingLimit:
      return pb::MUSCLE_GUARDRAIL_STATUS_APPROACHING_LIMIT;
    case core::MuscleGuardrailStatus::kOverTrained:
      return pb::MUSCLE_GUARDRAIL_STATUS_OVER_TRAINED;
  }
  return pb::MUSCLE_GUARDRAIL_STATUS_UNSPECIFIED;
}

// =============================================================================
// Domain Entity Conversions (lift_lab::core <-> liftlab::v1)
// =============================================================================

void to_proto(const core::MuscleGroup& src, pb::MuscleGroup* dst) {
  dst->set_id(src.id);
  dst->set_name(src.name);
  dst->set_region(to_proto(src.region));
  dst->set_default_recovery_hours(src.default_recovery_hours);
  dst->set_default_min_freq_per_week(src.default_min_freq_per_week);
  dst->set_default_max_freq_per_week(src.default_max_freq_per_week);
}

[[nodiscard]] core::SecondaryMuscleWeight from_proto(const pb::SecondaryMuscleWeight& src) {
  return core::SecondaryMuscleWeight{
      .muscle_group_id = src.muscle_group_id(),
      .volume_weight = src.volume_weight(),
  };
}

void to_proto(const core::SecondaryMuscleWeight& src, pb::SecondaryMuscleWeight* dst) {
  dst->set_muscle_group_id(src.muscle_group_id);
  dst->set_volume_weight(src.volume_weight);
}

[[nodiscard]] core::MasterExercise from_proto(const pb::MasterExercise& src) {
  core::MasterExercise out;
  out.id = src.id();
  out.canonical_name = src.canonical_name();
  out.movement_pattern = from_proto(src.movement_pattern());
  out.equipment_category = from_proto(src.equipment_category());
  out.primary_muscle_group_id = src.primary_muscle_group_id();
  out.secondary_muscles.reserve(static_cast<std::size_t>(src.secondary_muscles_size()));
  for (const auto& sm : src.secondary_muscles()) {
    out.secondary_muscles.push_back(from_proto(sm));
  }
  out.is_benchmark_eligible = src.is_benchmark_eligible();
  out.biomechanical_profile = src.biomechanical_profile();
  if (src.has_created_at()) {
    out.created_at_epoch_ms = src.created_at().epoch_ms();
  }
  return out;
}

void to_proto(const core::MasterExercise& src, pb::MasterExercise* dst) {
  dst->set_id(src.id);
  dst->set_canonical_name(src.canonical_name);
  dst->set_movement_pattern(to_proto(src.movement_pattern));
  dst->set_equipment_category(to_proto(src.equipment_category));
  dst->set_primary_muscle_group_id(src.primary_muscle_group_id);
  for (const auto& sm : src.secondary_muscles) {
    to_proto(sm, dst->add_secondary_muscles());
  }
  dst->set_is_benchmark_eligible(src.is_benchmark_eligible);
  dst->set_biomechanical_profile(src.biomechanical_profile);
  dst->mutable_created_at()->set_epoch_ms(src.created_at_epoch_ms);
}

[[nodiscard]] core::UserExerciseOverlay from_proto(const pb::UserExerciseOverlay& src) {
  core::UserExerciseOverlay out;
  out.exercise_ref_id = src.exercise_ref_id();
  out.user_id = src.user_id();
  if (src.has_master_exercise_id()) {
    out.master_exercise_id = src.master_exercise_id();
  }
  out.is_custom = src.is_custom();
  if (src.has_custom_name()) {
    out.custom_name = src.custom_name();
  }
  if (src.has_custom_primary_muscle_id()) {
    out.custom_primary_muscle_id = src.custom_primary_muscle_id();
  }
  out.custom_secondary_muscles.reserve(
      static_cast<std::size_t>(src.custom_secondary_muscles_size()));
  for (const auto& sm : src.custom_secondary_muscles()) {
    out.custom_secondary_muscles.push_back(from_proto(sm));
  }
  if (src.has_is_benchmark_eligible_override()) {
    out.is_benchmark_eligible_override = src.is_benchmark_eligible_override();
  }
  out.is_archived = src.is_archived();
  if (src.has_updated_at()) {
    out.updated_at_epoch_ms = src.updated_at().epoch_ms();
  }
  out.version = src.version();
  return out;
}

void to_proto(const core::UserExerciseOverlay& src, pb::UserExerciseOverlay* dst) {
  dst->set_exercise_ref_id(src.exercise_ref_id);
  dst->set_user_id(src.user_id);
  if (src.master_exercise_id.has_value()) {
    dst->set_master_exercise_id(*src.master_exercise_id);
  }
  dst->set_is_custom(src.is_custom);
  if (src.custom_name.has_value()) {
    dst->set_custom_name(*src.custom_name);
  }
  if (src.custom_primary_muscle_id.has_value()) {
    dst->set_custom_primary_muscle_id(*src.custom_primary_muscle_id);
  }
  for (const auto& sm : src.custom_secondary_muscles) {
    to_proto(sm, dst->add_custom_secondary_muscles());
  }
  if (src.is_benchmark_eligible_override.has_value()) {
    dst->set_is_benchmark_eligible_override(*src.is_benchmark_eligible_override);
  }
  dst->set_is_archived(src.is_archived);
  dst->mutable_updated_at()->set_epoch_ms(src.updated_at_epoch_ms);
  dst->set_version(src.version);
}

[[nodiscard]] core::EquipmentSetupAttributes from_proto(const pb::EquipmentSetupAttributes& src) {
  core::EquipmentSetupAttributes out;
  if (src.has_bench_angle_deg()) {
    out.bench_angle_deg = src.bench_angle_deg();
  }
  if (src.has_j_hook_height()) {
    out.j_hook_height = src.j_hook_height();
  }
  if (src.has_safety_pin_slot()) {
    out.safety_pin_slot = src.safety_pin_slot();
  }
  if (src.has_cable_pulley_height()) {
    out.cable_pulley_height = src.cable_pulley_height();
  }
  if (src.has_seat_slot()) {
    out.seat_slot = src.seat_slot();
  }
  if (src.has_attachment()) {
    out.attachment = src.attachment();
  }
  if (src.has_grip_width()) {
    out.grip_width = src.grip_width();
  }
  for (const auto& [k, v] : src.custom_kv()) {
    out.custom_kv.emplace(k, v);
  }
  return out;
}

void to_proto(const core::EquipmentSetupAttributes& src, pb::EquipmentSetupAttributes* dst) {
  if (src.bench_angle_deg.has_value()) {
    dst->set_bench_angle_deg(*src.bench_angle_deg);
  }
  if (src.j_hook_height.has_value()) {
    dst->set_j_hook_height(*src.j_hook_height);
  }
  if (src.safety_pin_slot.has_value()) {
    dst->set_safety_pin_slot(*src.safety_pin_slot);
  }
  if (src.cable_pulley_height.has_value()) {
    dst->set_cable_pulley_height(*src.cable_pulley_height);
  }
  if (src.seat_slot.has_value()) {
    dst->set_seat_slot(*src.seat_slot);
  }
  if (src.attachment.has_value()) {
    dst->set_attachment(*src.attachment);
  }
  if (src.grip_width.has_value()) {
    dst->set_grip_width(*src.grip_width);
  }
  for (const auto& [k, v] : src.custom_kv) {
    (*dst->mutable_custom_kv())[k] = v;
  }
}

[[nodiscard]] core::EquipmentSetupProfile from_proto(const pb::EquipmentSetupProfile& src) {
  core::EquipmentSetupProfile out;
  out.id = src.id();
  out.user_id = src.user_id();
  out.exercise_ref_id = src.exercise_ref_id();
  out.profile_name = src.profile_name();
  out.is_default = src.is_default();
  if (src.has_attributes()) {
    out.attributes = from_proto(src.attributes());
  }
  out.load_increment_kg = src.load_increment_kg();
  if (src.has_updated_at()) {
    out.updated_at_epoch_ms = src.updated_at().epoch_ms();
  }
  out.version = src.version();
  return out;
}

void to_proto(const core::EquipmentSetupProfile& src, pb::EquipmentSetupProfile* dst) {
  dst->set_id(src.id);
  dst->set_user_id(src.user_id);
  dst->set_exercise_ref_id(src.exercise_ref_id);
  dst->set_profile_name(src.profile_name);
  dst->set_is_default(src.is_default);
  to_proto(src.attributes, dst->mutable_attributes());
  dst->set_load_increment_kg(src.load_increment_kg);
  dst->mutable_updated_at()->set_epoch_ms(src.updated_at_epoch_ms);
  dst->set_version(src.version);
}

[[nodiscard]] core::PinnedNote from_proto(const pb::PinnedNote& src) {
  core::PinnedNote out;
  out.id = src.id();
  out.user_id = src.user_id();
  out.exercise_ref_id = src.exercise_ref_id();
  if (src.has_program_id()) {
    out.program_id = src.program_id();
  }
  out.content = src.content();
  out.status = from_proto(src.status());
  if (src.has_updated_at()) {
    out.updated_at_epoch_ms = src.updated_at().epoch_ms();
  }
  out.version = src.version();
  return out;
}

void to_proto(const core::PinnedNote& src, pb::PinnedNote* dst) {
  dst->set_id(src.id);
  dst->set_user_id(src.user_id);
  dst->set_exercise_ref_id(src.exercise_ref_id);
  if (src.program_id.has_value()) {
    dst->set_program_id(*src.program_id);
  }
  dst->set_content(src.content);
  dst->set_status(to_proto(src.status));
  dst->mutable_updated_at()->set_epoch_ms(src.updated_at_epoch_ms);
  dst->set_version(src.version);
}

[[nodiscard]] core::PhaseWeekPlan from_proto(const pb::PhaseWeekPlan& src) noexcept {
  return core::PhaseWeekPlan{
      .initial_weeks = src.initial_weeks(),
      .intense_weeks = src.intense_weeks(),
      .deload_weeks = src.deload_weeks(),
      .benchmark_weeks = src.benchmark_weeks(),
  };
}

void to_proto(const core::PhaseWeekPlan& src, pb::PhaseWeekPlan* dst) {
  dst->set_initial_weeks(src.initial_weeks);
  dst->set_intense_weeks(src.intense_weeks);
  dst->set_deload_weeks(src.deload_weeks);
  dst->set_benchmark_weeks(src.benchmark_weeks);
}

[[nodiscard]] core::PlannedWarmupSet from_proto(const pb::PlannedWarmupSet& src) noexcept {
  core::PlannedWarmupSet out;
  out.sets = src.sets();
  out.reps = src.reps();
  if (src.has_weight_kg()) {
    out.weight_kg = src.weight_kg();
  }
  out.weight_unit = from_proto(src.weight_unit());
  return out;
}

void to_proto(const core::PlannedWarmupSet& src, pb::PlannedWarmupSet* dst) {
  dst->set_sets(src.sets);
  dst->set_reps(src.reps);
  if (src.weight_kg.has_value()) {
    dst->set_weight_kg(*src.weight_kg);
  }
  dst->set_weight_unit(to_proto(src.weight_unit));
}

[[nodiscard]] core::TargetRepSpec from_proto(const pb::TargetRepSpec& src) noexcept {
  switch (src.spec_case()) {
    case pb::TargetRepSpec::kRepRange:
      return core::TargetRepSpec::from_rep_range(src.rep_range().min_reps(),
                                                 src.rep_range().max_reps());
    case pb::TargetRepSpec::kTotalRepPool:
      return core::TargetRepSpec::from_total_rep_pool(src.total_rep_pool());
    case pb::TargetRepSpec::SPEC_NOT_SET:
      return core::TargetRepSpec{};
  }
  return core::TargetRepSpec{};
}

void to_proto(const core::TargetRepSpec& src, pb::TargetRepSpec* dst) {
  if (src.has_rep_range()) {
    const auto& rr = std::get<core::RepRange>(src.spec);
    auto* out = dst->mutable_rep_range();
    out->set_min_reps(rr.min_reps);
    out->set_max_reps(rr.max_reps);
  } else if (src.has_total_rep_pool()) {
    dst->set_total_rep_pool(std::get<std::int32_t>(src.spec));
  }
}

[[nodiscard]] core::ProgramExerciseSlot from_proto(const pb::ProgramExerciseSlot& src) {
  core::ProgramExerciseSlot out;
  out.id = src.id();
  out.split_day_id = src.split_day_id();
  out.order_index = src.order_index();
  out.exercise_ref_id = src.exercise_ref_id();
  if (src.has_equipment_profile_id()) {
    out.equipment_profile_id = src.equipment_profile_id();
  }
  out.structural_type = from_proto(src.structural_type());
  if (src.has_superset_group_id()) {
    out.superset_group_id = src.superset_group_id();
  }
  out.is_benchmark = src.is_benchmark();
  out.planned_warmups.reserve(static_cast<std::size_t>(src.planned_warmups_size()));
  for (const auto& wu : src.planned_warmups()) {
    out.planned_warmups.push_back(from_proto(wu));
  }
  out.target_sets = src.target_sets();
  if (src.has_target_rep_spec()) {
    out.target_rep_spec = from_proto(src.target_rep_spec());
  }
  if (src.has_starting_weight_kg()) {
    out.starting_weight_kg = src.starting_weight_kg();
  }
  out.weight_unit = from_proto(src.weight_unit());
  out.default_intensifier = from_proto(src.default_intensifier());
  out.program_comments = src.program_comments();
  return out;
}

void to_proto(const core::ProgramExerciseSlot& src, pb::ProgramExerciseSlot* dst) {
  dst->set_id(src.id);
  dst->set_split_day_id(src.split_day_id);
  dst->set_order_index(src.order_index);
  dst->set_exercise_ref_id(src.exercise_ref_id);
  if (src.equipment_profile_id.has_value()) {
    dst->set_equipment_profile_id(*src.equipment_profile_id);
  }
  dst->set_structural_type(to_proto(src.structural_type));
  if (src.superset_group_id.has_value()) {
    dst->set_superset_group_id(*src.superset_group_id);
  }
  dst->set_is_benchmark(src.is_benchmark);
  for (const auto& wu : src.planned_warmups) {
    to_proto(wu, dst->add_planned_warmups());
  }
  dst->set_target_sets(src.target_sets);
  if (!src.target_rep_spec.is_unspecified()) {
    to_proto(src.target_rep_spec, dst->mutable_target_rep_spec());
  }
  if (src.starting_weight_kg.has_value()) {
    dst->set_starting_weight_kg(*src.starting_weight_kg);
  }
  dst->set_weight_unit(to_proto(src.weight_unit));
  dst->set_default_intensifier(to_proto(src.default_intensifier));
  dst->set_program_comments(src.program_comments);
}

[[nodiscard]] core::WorkoutSplitDay from_proto(const pb::WorkoutSplitDay& src) {
  core::WorkoutSplitDay out;
  out.id = src.id();
  out.program_id = src.program_id();
  out.day_index = src.day_index();
  out.name = src.name();
  out.target_muscle_group_ids.reserve(static_cast<std::size_t>(src.target_muscle_group_ids_size()));
  for (const auto& mg : src.target_muscle_group_ids()) {
    out.target_muscle_group_ids.push_back(mg);
  }
  out.slots.reserve(static_cast<std::size_t>(src.slots_size()));
  for (const auto& slot : src.slots()) {
    out.slots.push_back(from_proto(slot));
  }
  return out;
}

void to_proto(const core::WorkoutSplitDay& src, pb::WorkoutSplitDay* dst) {
  dst->set_id(src.id);
  dst->set_program_id(src.program_id);
  dst->set_day_index(src.day_index);
  dst->set_name(src.name);
  for (const auto& mg : src.target_muscle_group_ids) {
    dst->add_target_muscle_group_ids(mg);
  }
  for (const auto& slot : src.slots) {
    to_proto(slot, dst->add_slots());
  }
}

[[nodiscard]] core::Mesocycle from_proto(const pb::Mesocycle& src) {
  core::Mesocycle out;
  out.id = src.id();
  out.program_id = src.program_id();
  out.user_id = src.user_id();
  out.cycle_number = src.cycle_number();
  out.current_phase = from_proto(src.current_phase());
  if (src.has_phase_week_plan()) {
    out.phase_week_plan = from_proto(src.phase_week_plan());
  }
  if (src.has_start_date()) {
    out.start_date_epoch_ms = src.start_date().epoch_ms();
  }
  if (src.has_end_date_epoch_ms()) {
    out.end_date_epoch_ms = src.end_date_epoch_ms();
  }
  out.benchmark_discontinuous = src.benchmark_discontinuous();
  return out;
}

void to_proto(const core::Mesocycle& src, pb::Mesocycle* dst) {
  dst->set_id(src.id);
  dst->set_program_id(src.program_id);
  dst->set_user_id(src.user_id);
  dst->set_cycle_number(src.cycle_number);
  dst->set_current_phase(to_proto(src.current_phase));
  to_proto(src.phase_week_plan, dst->mutable_phase_week_plan());
  dst->mutable_start_date()->set_epoch_ms(src.start_date_epoch_ms);
  if (src.end_date_epoch_ms.has_value()) {
    dst->set_end_date_epoch_ms(*src.end_date_epoch_ms);
  }
  dst->set_benchmark_discontinuous(src.benchmark_discontinuous);
}

[[nodiscard]] core::Program from_proto(const pb::Program& src) {
  core::Program out;
  out.id = src.id();
  out.user_id = src.user_id();
  out.name = src.name();
  out.goal = src.goal();
  out.status = from_proto(src.status());
  out.history_window_x = src.history_window_x();
  if (src.has_created_at()) {
    out.created_at_epoch_ms = src.created_at().epoch_ms();
  }
  if (src.has_updated_at()) {
    out.updated_at_epoch_ms = src.updated_at().epoch_ms();
  }
  out.split_days.reserve(static_cast<std::size_t>(src.split_days_size()));
  for (const auto& day : src.split_days()) {
    out.split_days.push_back(from_proto(day));
  }
  if (src.has_active_mesocycle()) {
    out.active_mesocycle = from_proto(src.active_mesocycle());
  }
  out.version = src.version();
  return out;
}

void to_proto(const core::Program& src, pb::Program* dst) {
  dst->set_id(src.id);
  dst->set_user_id(src.user_id);
  dst->set_name(src.name);
  dst->set_goal(src.goal);
  dst->set_status(to_proto(src.status));
  dst->set_history_window_x(src.history_window_x);
  dst->mutable_created_at()->set_epoch_ms(src.created_at_epoch_ms);
  dst->mutable_updated_at()->set_epoch_ms(src.updated_at_epoch_ms);
  for (const auto& day : src.split_days) {
    to_proto(day, dst->add_split_days());
  }
  if (src.active_mesocycle.has_value()) {
    to_proto(*src.active_mesocycle, dst->mutable_active_mesocycle());
  }
  dst->set_version(src.version);
}

void to_proto(const core::MuscleGroupBalanceState& src, pb::MuscleGroupBalanceState* dst) {
  dst->set_user_id(src.user_id);
  dst->set_muscle_group_id(src.muscle_group_id);
  dst->set_rolling_7d_sessions(src.rolling_7d_sessions);
  dst->set_days_since_last_hit(src.days_since_last_hit);
  dst->set_rolling_7d_effective_sets(src.rolling_7d_effective_sets);
  if (src.rolling_7d_effective_load.has_value()) {
    dst->set_rolling_7d_effective_load(*src.rolling_7d_effective_load);
  }
  dst->set_guardrail_status(to_proto(src.guardrail_status));
  dst->set_guardrail_reason(src.guardrail_reason);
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
    if (auto denied = enforce_tenant_user_id(*supplied_uid, "user_id", ctx, meta)) {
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
  if (auto denied = enforce_tenant_user_id(overlay.user_id, "overlay.user_id", ctx, meta)) {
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
  if (auto denied = enforce_tenant_user_id(profile.user_id, "profile.user_id", ctx, meta)) {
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
  if (auto denied = enforce_tenant_user_id(note.user_id, "note.user_id", ctx, meta)) {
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
    if (auto denied = enforce_tenant_user_id(*supplied_uid, "user_id", ctx, meta)) {
      return *denied;
    }
  }
  if (!req.body().empty()) {
    pb::DismissPinnedNoteRequest pb_req;
    if (auto err = decode_request_body(req, pb_req, meta)) {
      return *err;
    }
    if (auto denied = enforce_tenant_user_id(pb_req.user_id(), "user_id", ctx, meta)) {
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
    if (auto denied = enforce_tenant_user_id(*supplied_uid, "user_id", ctx, meta)) {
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
    if (auto denied = enforce_tenant_user_id(*supplied_uid, "user_id", ctx, meta)) {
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
  if (auto denied = enforce_tenant_user_id(program.user_id, "program.user_id", ctx, meta)) {
    return denied;
  }
  program.user_id = ctx.auth.user_id;
  if (program.active_mesocycle.has_value()) {
    if (auto denied = enforce_tenant_user_id(program.active_mesocycle->user_id,
                                             "program.active_mesocycle.user_id", ctx, meta)) {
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
  if (auto denied = enforce_tenant_user_id(pb_req.user_id(), "user_id", ctx, meta)) {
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
  if (auto denied = enforce_tenant_user_id(pb_req.user_id(), "user_id", ctx, meta)) {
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

[[nodiscard]] http::response<http::string_body> method_not_allowed(std::string_view allow,
                                                                   const ResponseMeta& meta) {
  return make_api_error(http::status::method_not_allowed, pb::ERROR_CODE_INVALID_ARGUMENT,
                        "HTTP method not allowed for this route", meta, {}, {}, allow);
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
  ResponseMeta meta{
      .version = req.version(),
      .keep_alive = req.keep_alive(),
      .head_only = (req.method() == http::verb::head),
      .format = select_response_format(req),
      .correlation_id = std::string(correlation_id),
  };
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
  const ResponseMeta meta = make_response_meta(req, ctx);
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
