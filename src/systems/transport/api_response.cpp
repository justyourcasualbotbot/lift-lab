#include "systems/transport/api_response.hpp"

#include <algorithm>
#include <cctype>
#include <cstddef>
#include <iostream>

#include "catalog_api.pb.h"

namespace lift_lab::transport {

namespace http = boost::beast::http;
namespace pb = liftlab::v1;
namespace cat = lift_lab::catalog_program;

namespace {

constexpr std::string_view kProtobufContentType = "application/x-protobuf";
constexpr std::string_view kJsonContentType = "application/json; charset=utf-8";
constexpr std::string_view kCacheNoStore = "no-store";
constexpr std::string_view kCorrelationHeader = "X-Correlation-Id";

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

[[nodiscard]] std::string_view server_fault_message(http::status status) noexcept {
  if (status == http::status::service_unavailable) {
    return "service temporarily unavailable";
  }
  if (status == http::status::gateway_timeout) {
    return "request timed out";
  }
  return "internal server error";
}

}  // namespace

std::string to_lower_ascii(std::string_view input) {
  std::string out(input);
  std::ranges::transform(out, out.begin(),
                         [](unsigned char ch) { return static_cast<char>(std::tolower(ch)); });
  return out;
}

std::string_view header_view(const http::request<http::string_body>& req,
                             http::field field) noexcept {
  if (const auto it = req.find(field); it != req.end()) {
    return {it->value().data(), it->value().size()};
  }
  return {};
}

std::string_view media_type_only(std::string_view raw) noexcept {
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

ResponseMeta make_response_meta(const http::request<http::string_body>& req,
                                std::string_view correlation_id) {
  return ResponseMeta{
      .version = req.version(),
      .keep_alive = req.keep_alive(),
      .head_only = (req.method() == http::verb::head),
      .format = select_response_format(req),
      .correlation_id = std::string(correlation_id),
  };
}

http::response<http::string_body> serialize_proto_response(
    http::status status, const google::protobuf::Message& msg, const ResponseMeta& meta,
    std::optional<std::string_view> allow_header) {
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

http::response<http::string_body> make_api_error(
    http::status http_status, pb::ErrorCode proto_code, std::string_view message,
    const ResponseMeta& meta, const std::vector<cat::FieldValidationIssue>& field_errors,
    const std::vector<std::pair<std::string, std::string>>& details,
    std::optional<std::string_view> allow_header) {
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

http::response<http::string_body> make_bus_error(const ws::BusError& err,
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

http::response<http::string_body> method_not_allowed(std::string_view allow,
                                                     const ResponseMeta& meta) {
  return make_api_error(http::status::method_not_allowed, pb::ERROR_CODE_INVALID_ARGUMENT,
                        "HTTP method not allowed for this route", meta, {}, {}, allow);
}

std::optional<http::response<http::string_body>> enforce_tenant_user_id(
    std::string_view supplied_user_id, std::string_view field_path,
    std::string_view authenticated_user_id, const ResponseMeta& meta) {
  if (!supplied_user_id.empty() && supplied_user_id != authenticated_user_id) {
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

}  // namespace lift_lab::transport
