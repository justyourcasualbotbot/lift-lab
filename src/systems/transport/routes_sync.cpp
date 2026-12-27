#include "systems/transport/routes_sync.hpp"

#include <google/protobuf/io/coded_stream.h>

#include <algorithm>
#include <chrono>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <tuple>
#include <utility>
#include <vector>

#include "catalog_api.pb.h"
#include "sync_api.pb.h"
#include "systems/session_sync/session_sync_types.hpp"
#include "systems/transport/api_response.hpp"
#include "systems/transport/proto_mapping.hpp"

namespace lift_lab::transport {

namespace {

namespace http = boost::beast::http;
namespace pb = liftlab::v1;
namespace sync = lift_lab::session_sync;

using Response = http::response<http::string_body>;

// Bytes of a length-delimited field whose number is below 16.
[[nodiscard]] std::size_t field_size(std::size_t payload) noexcept {
  return 1 +
         google::protobuf::io::CodedOutputStream::VarintSize32(
             static_cast<std::uint32_t>(payload)) +
         payload;
}

struct HistoryCandidate {
  bool newest = false;
  std::int64_t started_at = 0;
  int exercise = 0;
  int entry = 0;
};

template <typename ReplyT, typename RequestT>
[[nodiscard]] ws::BusResult<ReplyT> send_sync_bus_request(const CatalogRouteContext& ctx,
                                                          RequestT request) {
  if (ctx.bus == nullptr) {
    return ws::unexpected_error(ws::BusErrorCode::BusStopped, "bus unavailable", "transport");
  }
  return ctx.bus->send_request<ReplyT>(
      std::move(request),
      ws::CommandOptions{.correlation_id = ctx.bus_correlation_id, .source = "transport"},
      std::chrono::milliseconds(ctx.bus_request_timeout_ms));
}

template <typename ReplyT>
[[nodiscard]] Response make_sync_reply_error(const ReplyT& reply, const ResponseMeta& meta) {
  http::status status = http::status::internal_server_error;
  pb::ErrorCode code = pb::ERROR_CODE_INTERNAL;
  switch (reply.error_code) {
    case sync::SessionSyncErrorCode::kInvalidArgument:
      status = http::status::bad_request;
      code = pb::ERROR_CODE_INVALID_ARGUMENT;
      break;
    case sync::SessionSyncErrorCode::kTimeout:
      status = http::status::gateway_timeout;
      code = pb::ERROR_CODE_UNAVAILABLE;
      break;
    case sync::SessionSyncErrorCode::kUnavailable:
    case sync::SessionSyncErrorCode::kNotRunning:
      status = http::status::service_unavailable;
      code = pb::ERROR_CODE_UNAVAILABLE;
      break;
    case sync::SessionSyncErrorCode::kDependencyFailed:
    case sync::SessionSyncErrorCode::kNone:
      break;
  }
  return make_api_error(status, code, reply.error_message, meta, {},
                        {{"sync_error_code", std::string(sync::to_string(reply.error_code))}});
}

[[nodiscard]] Response handle_hydrate(const http::request<http::string_body>& req,
                                      const CatalogRouteContext& ctx, const ResponseMeta& meta) {
  pb::HydrationRequest pb_req;
  if (auto err = decode_request_body(req, pb_req, meta)) {
    return *err;
  }
  if (auto denied = enforce_tenant_user_id(pb_req.user_id(), "user_id", ctx.auth.user_id, meta)) {
    return *denied;
  }

  sync::BuildHydrationBundleRequest bus_req{.user_id = ctx.auth.user_id};
  if (pb_req.has_program_id()) {
    bus_req.program_id = pb_req.program_id();
  }
  auto reply = send_sync_bus_request<sync::HydrationBundleReply>(ctx, std::move(bus_req));
  if (!reply.has_value()) {
    return make_bus_error(reply.error(), meta);
  }
  if (!reply->ok) {
    return make_sync_reply_error(*reply, meta);
  }

  pb::HydrationBundle bundle;
  to_proto(*reply, &bundle);
  trim_hydration_history(bundle);
  return serialize_proto_response(http::status::ok, bundle, meta);
}

[[nodiscard]] pb::IngestItemStatus to_proto(sync::IngestStatus status) noexcept {
  switch (status) {
    case sync::IngestStatus::kStored:
      return pb::INGEST_ITEM_STATUS_STORED;
    case sync::IngestStatus::kAlreadyStored:
      return pb::INGEST_ITEM_STATUS_ALREADY_STORED;
    case sync::IngestStatus::kKeptNewer:
      return pb::INGEST_ITEM_STATUS_KEPT_NEWER;
    case sync::IngestStatus::kRejected:
      return pb::INGEST_ITEM_STATUS_REJECTED;
  }
  return pb::INGEST_ITEM_STATUS_UNSPECIFIED;
}

template <typename Results>
void add_results(const std::vector<sync::IngestItem>& items, Results* results) {
  for (const auto& item : items) {
    auto* out = results->Add();
    out->set_id(item.id);
    out->set_status(to_proto(item.status));
    out->set_code(item.code);
    out->set_message(item.message);
  }
}

// The refusal of a whole upload that is over a limit.
[[nodiscard]] std::optional<Response> check_upload_limits(const pb::IngestSessionBundleRequest& req,
                                                          const ResponseMeta& meta) {
  const auto refuse = [&meta](std::string_view field, std::size_t limit) {
    const std::string message =
        "at most " + std::to_string(limit) + " " + std::string(field) + " per upload";
    return make_api_error(
        http::status::bad_request, pb::ERROR_CODE_INVALID_ARGUMENT, message, meta,
        {{.field_path = std::string(field), .code = "too_many_items", .message = message}});
  };
  if (std::cmp_greater(req.sessions_size(), sync::kMaxSessionsPerUpload)) {
    return refuse("sessions", sync::kMaxSessionsPerUpload);
  }
  if (std::cmp_greater(req.schedule_adjustments_size(), sync::kMaxAdjustmentsPerUpload)) {
    return refuse("schedule_adjustments", sync::kMaxAdjustmentsPerUpload);
  }
  if (static_cast<std::size_t>(req.metadata_deltas().pinned_notes_size()) +
          static_cast<std::size_t>(req.metadata_deltas().equipment_profiles_size()) >
      sync::kMaxMetadataDeltasPerUpload) {
    return refuse("metadata_deltas", sync::kMaxMetadataDeltasPerUpload);
  }
  return std::nullopt;
}

// Sessions, then adjustments, notes and profiles. A fault ends the request with
// 5xx; what was stored until then is reported as stored again on the retry.
[[nodiscard]] Response handle_upload(const http::request<http::string_body>& req,
                                     const CatalogRouteContext& ctx, const ResponseMeta& meta) {
  pb::IngestSessionBundleRequest pb_req;
  if (auto err = decode_request_body(req, pb_req, meta)) {
    return *err;
  }
  if (auto denied = enforce_tenant_user_id(pb_req.user_id(), "user_id", ctx.auth.user_id, meta)) {
    return *denied;
  }
  if (auto refused = check_upload_limits(pb_req, meta)) {
    return *refused;
  }

  sync::IngestSessionBundleRequest ledger{.user_id = ctx.auth.user_id,
                                          .device_id = pb_req.device_id()};
  for (const auto& session : pb_req.sessions()) {
    ledger.sessions.push_back(from_proto(session));
  }
  for (const auto& adjustment : pb_req.schedule_adjustments()) {
    ledger.schedule_adjustments.push_back(from_proto(adjustment));
  }
  sync::MergeMetadataDeltasRequest metadata{.user_id = ctx.auth.user_id};
  for (const auto& note : pb_req.metadata_deltas().pinned_notes()) {
    metadata.pinned_notes.push_back(from_proto(note));
  }
  for (const auto& profile : pb_req.metadata_deltas().equipment_profiles()) {
    metadata.equipment_profiles.push_back(from_proto(profile));
  }

  auto ingested = send_sync_bus_request<sync::IngestSessionBundleReply>(ctx, std::move(ledger));
  if (!ingested.has_value()) {
    return make_bus_error(ingested.error(), meta);
  }
  if (!ingested->ok) {
    return make_sync_reply_error(*ingested, meta);
  }
  auto merged = send_sync_bus_request<sync::MergeMetadataDeltasReply>(ctx, std::move(metadata));
  if (!merged.has_value()) {
    return make_bus_error(merged.error(), meta);
  }
  if (!merged->ok) {
    return make_sync_reply_error(*merged, meta);
  }

  pb::IngestSessionBundleResponse out;
  add_results(ingested->session_results, out.mutable_session_results());
  add_results(ingested->schedule_adjustment_results, out.mutable_schedule_adjustment_results());
  add_results(merged->pinned_note_results, out.mutable_pinned_note_results());
  add_results(merged->equipment_profile_results, out.mutable_equipment_profile_results());
  return serialize_proto_response(http::status::ok, out, meta);
}

}  // namespace

void trim_hydration_history(pb::HydrationBundle& bundle, std::size_t max_bytes) {
  std::size_t total = bundle.ByteSizeLong();
  if (total <= max_bytes) {
    return;
  }

  std::vector<HistoryCandidate> candidates;
  std::vector<std::size_t> history_sizes;
  history_sizes.reserve(static_cast<std::size_t>(bundle.exercise_history_size()));
  for (int i = 0; i < bundle.exercise_history_size(); ++i) {
    const auto& history = bundle.exercise_history(i);
    history_sizes.push_back(history.ByteSizeLong());
    for (int j = 0; j < history.entries_size(); ++j) {
      candidates.push_back({.newest = j == 0,
                            .started_at = history.entries(j).started_at().epoch_ms(),
                            .exercise = i,
                            .entry = j});
    }
  }
  if (candidates.empty()) {
    return;
  }
  // Older entries of one exercise have higher indices and so go first on a tie.
  std::ranges::sort(candidates, [](const HistoryCandidate& lhs, const HistoryCandidate& rhs) {
    return std::tie(lhs.newest, lhs.started_at, lhs.exercise, rhs.entry) <
           std::tie(rhs.newest, rhs.started_at, rhs.exercise, lhs.entry);
  });

  // The flag is part of the size. Each removal then updates the total from the
  // sizes of the entry and its exercise, without measuring the bundle again.
  bundle.set_history_truncated(true);
  total = bundle.ByteSizeLong();
  std::vector<int> removed(history_sizes.size(), 0);
  for (const auto& candidate : candidates) {
    if (total <= max_bytes) {
      break;
    }
    const auto index = static_cast<std::size_t>(candidate.exercise);
    const std::size_t entry_size = field_size(
        bundle.exercise_history(candidate.exercise).entries(candidate.entry).ByteSizeLong());
    const std::size_t before = history_sizes[index];
    history_sizes[index] = before - entry_size;
    total -= field_size(before) - field_size(history_sizes[index]);
    ++removed[index];
  }

  // What goes from one exercise is always the tail of its newest-first list.
  for (int i = 0; i < bundle.exercise_history_size(); ++i) {
    const int count = removed[static_cast<std::size_t>(i)];
    if (count > 0) {
      auto* entries = bundle.mutable_exercise_history(i)->mutable_entries();
      entries->DeleteSubrange(entries->size() - count, count);
    }
  }
}

Response handle_sync_v1_request(const http::request<http::string_body>& req,
                                const std::vector<std::string>& segments,
                                const CatalogRouteContext& ctx) {
  const ResponseMeta meta = make_response_meta(req, ctx.correlation_id_header);
  const bool hydrate = segments.size() == 4 && segments[3] == "hydrate";
  const bool upload = segments.size() == 4 && segments[3] == "upload";
  if (!hydrate && !upload) {
    return make_api_error(http::status::not_found, pb::ERROR_CODE_NOT_FOUND, "API route not found",
                          meta);
  }
  if (req.method() != http::verb::post) {
    return method_not_allowed("POST", meta);
  }
  return hydrate ? handle_hydrate(req, ctx, meta) : handle_upload(req, ctx, meta);
}

}  // namespace lift_lab::transport
