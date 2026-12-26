#ifndef LIFT_LAB_SYSTEMS_TRANSPORT_ROUTES_CATALOG_HPP_
#define LIFT_LAB_SYSTEMS_TRANSPORT_ROUTES_CATALOG_HPP_

#include <ws/bus/bus.h>

#include <boost/beast/http.hpp>
#include <cstdint>
#include <memory>
#include <string>
#include <string_view>
#include <vector>

#include "systems/transport/transport_types.hpp"

namespace lift_lab::transport {

struct CatalogRouteContext {
  std::shared_ptr<ws::Bus> bus;
  AuthContext auth;
  std::uint32_t bus_request_timeout_ms = 2000;
  std::string correlation_id_header;
  ws::CorrelationId bus_correlation_id = ws::kNoCorrelationId;
};

// segments are the raw path split at '/', each percent-decoded afterwards, so an
// ID may itself contain '/'.
[[nodiscard]] boost::beast::http::response<boost::beast::http::string_body>
handle_catalog_v1_request(const boost::beast::http::request<boost::beast::http::string_body>& req,
                          const std::vector<std::string>& segments, std::string_view raw_query,
                          const CatalogRouteContext& ctx);

// The API error envelope for requests rejected before they reach a route.
[[nodiscard]] boost::beast::http::response<boost::beast::http::string_body> make_catalog_rejection(
    const boost::beast::http::request<boost::beast::http::string_body>& req,
    std::string_view correlation_id, boost::beast::http::status status, std::string_view message);

[[nodiscard]] bool is_supported_request_content_type(std::string_view content_type);

}  // namespace lift_lab::transport

#endif  // LIFT_LAB_SYSTEMS_TRANSPORT_ROUTES_CATALOG_HPP_
