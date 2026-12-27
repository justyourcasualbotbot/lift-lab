#ifndef LIFT_LAB_SYSTEMS_TRANSPORT_API_RESPONSE_HPP_
#define LIFT_LAB_SYSTEMS_TRANSPORT_API_RESPONSE_HPP_

#include <google/protobuf/message.h>
#include <google/protobuf/stubs/stringpiece.h>
#include <google/protobuf/util/json_util.h>
#include <ws/bus/bus.h>

#include <boost/beast/http.hpp>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "common.pb.h"
#include "systems/catalog_program/catalog_program_types.hpp"

// Request decoding and responses shared by the /api/v1 route files.
namespace lift_lab::transport {

enum class WireFormat : std::uint8_t {
  kProtobuf,
  kJson,
};

struct ResponseMeta {
  unsigned version = 11;
  bool keep_alive = false;
  bool head_only = false;
  WireFormat format = WireFormat::kProtobuf;
  std::string correlation_id;
};

[[nodiscard]] std::string to_lower_ascii(std::string_view input);

[[nodiscard]] std::string_view header_view(
    const boost::beast::http::request<boost::beast::http::string_body>& req,
    boost::beast::http::field field) noexcept;

[[nodiscard]] std::string_view media_type_only(std::string_view raw) noexcept;

[[nodiscard]] ResponseMeta make_response_meta(
    const boost::beast::http::request<boost::beast::http::string_body>& req,
    std::string_view correlation_id);

[[nodiscard]] boost::beast::http::response<boost::beast::http::string_body>
serialize_proto_response(boost::beast::http::status status, const google::protobuf::Message& msg,
                         const ResponseMeta& meta,
                         std::optional<std::string_view> allow_header = std::nullopt);

// A 5xx gets a generic body; `message` then goes to stderr under the request ID.
[[nodiscard]] boost::beast::http::response<boost::beast::http::string_body> make_api_error(
    boost::beast::http::status http_status, liftlab::v1::ErrorCode proto_code,
    std::string_view message, const ResponseMeta& meta,
    const std::vector<catalog_program::FieldValidationIssue>& field_errors = {},
    const std::vector<std::pair<std::string, std::string>>& details = {},
    std::optional<std::string_view> allow_header = std::nullopt);

[[nodiscard]] boost::beast::http::response<boost::beast::http::string_body> make_bus_error(
    const ws::BusError& err, const ResponseMeta& meta);

[[nodiscard]] boost::beast::http::response<boost::beast::http::string_body> method_not_allowed(
    std::string_view allow, const ResponseMeta& meta);

// 403 when the request names another user. An empty ID is accepted.
[[nodiscard]] std::optional<boost::beast::http::response<boost::beast::http::string_body>>
enforce_tenant_user_id(std::string_view supplied_user_id, std::string_view field_path,
                       std::string_view authenticated_user_id, const ResponseMeta& meta);

template <typename ProtoMsg>
[[nodiscard]] std::optional<boost::beast::http::response<boost::beast::http::string_body>>
decode_request_body(const boost::beast::http::request<boost::beast::http::string_body>& req,
                    ProtoMsg& out, const ResponseMeta& meta) {
  const std::string ct =
      to_lower_ascii(media_type_only(header_view(req, boost::beast::http::field::content_type)));
  const std::string& body = req.body();

  if (ct == "application/json") {
    google::protobuf::util::JsonParseOptions opts;
    opts.ignore_unknown_fields = false;
    const auto status = google::protobuf::util::JsonStringToMessage(
        google::protobuf::StringPiece(body.data(), body.size()), &out, opts);
    if (!status.ok()) {
      const std::string err_msg(status.message().data(), status.message().size());
      return make_api_error(boost::beast::http::status::bad_request,
                            liftlab::v1::ERROR_CODE_INVALID_ARGUMENT,
                            "invalid JSON request body: " + err_msg, meta);
    }
    return std::nullopt;
  }

  if (ct.empty() || ct == "application/x-protobuf" || ct == "application/protobuf" ||
      ct == "application/octet-stream") {
    if (!out.ParseFromString(body)) {
      return make_api_error(boost::beast::http::status::bad_request,
                            liftlab::v1::ERROR_CODE_INVALID_ARGUMENT,
                            "invalid Protobuf request body", meta);
    }
    return std::nullopt;
  }

  return make_api_error(
      boost::beast::http::status::unsupported_media_type, liftlab::v1::ERROR_CODE_INVALID_ARGUMENT,
      "unsupported Content-Type '" + ct + "'; expected application/x-protobuf or application/json",
      meta);
}

}  // namespace lift_lab::transport

#endif  // LIFT_LAB_SYSTEMS_TRANSPORT_API_RESPONSE_HPP_
