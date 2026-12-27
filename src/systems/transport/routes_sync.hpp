#ifndef LIFT_LAB_SYSTEMS_TRANSPORT_ROUTES_SYNC_HPP_
#define LIFT_LAB_SYSTEMS_TRANSPORT_ROUTES_SYNC_HPP_

#include <boost/beast/http.hpp>
#include <cstddef>
#include <string>
#include <vector>

#include "systems/transport/routes_catalog.hpp"

namespace liftlab::v1 {
class HydrationBundle;
}  // namespace liftlab::v1

namespace lift_lab::transport {

// Ceiling of the bundle's Protobuf size, also when it is sent as JSON.
inline constexpr std::size_t kMaxHydrationBytes = 512 * 1024;

// Drops history entries, oldest first, until the bundle fits max_bytes. The
// newest entry of each exercise goes only when no older one is left, the
// exercises themselves stay, and history_truncated records that entries went.
// Nothing else is ever dropped, so a bundle may stay above max_bytes.
void trim_hydration_history(liftlab::v1::HydrationBundle& bundle,
                            std::size_t max_bytes = kMaxHydrationBytes);

// /api/v1/sync/*; segments as for handle_catalog_v1_request.
[[nodiscard]] boost::beast::http::response<boost::beast::http::string_body> handle_sync_v1_request(
    const boost::beast::http::request<boost::beast::http::string_body>& req,
    const std::vector<std::string>& segments, const CatalogRouteContext& ctx);

}  // namespace lift_lab::transport

#endif  // LIFT_LAB_SYSTEMS_TRANSPORT_ROUTES_SYNC_HPP_
