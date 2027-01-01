// Wire contract of schemas/proto/sync_api.proto: envelope round trips and the LiveSetDelta size.

#include <google/protobuf/util/message_differencer.h>

#include <catch2/catch_test_macros.hpp>
#include <cstddef>
#include <cstdint>
#include <string>

#include "sync_api.pb.h"

namespace {

namespace pb = liftlab::v1;

constexpr std::int64_t kT0 = 1700000000000LL;
constexpr std::size_t kMaxLiveSetDeltaBytes = 1024;

// A distinct 36-character id for each n below 100.
[[nodiscard]] std::string uuid(int n) {
  const std::string suffix = std::to_string(n);
  return "0195f3a1-7c2e-7b4d-9a11-" + std::string(12 - suffix.size(), '0') + suffix;
}

template <typename Message>
void check_round_trip(const Message& original) {
  std::string wire;
  REQUIRE(original.SerializeToString(&wire));
  REQUIRE(!wire.empty());

  Message decoded;
  REQUIRE(decoded.ParseFromString(wire));
  CHECK(google::protobuf::util::MessageDifferencer::Equals(original, decoded));
}

// A valid myorep-match set with every field filled, including the target snapshot and 8 clusters.
void fill_set(pb::PerformedSet& set) {
  set.set_id(uuid(1));
  set.set_performed_exercise_id(uuid(2));
  set.set_set_index(20);
  set.set_set_kind(pb::SET_KIND_WORKING);
  set.set_rest_before_sec(600);
  set.set_set_duration_sec(600);
  set.set_avg_rep_time_sec(3.25);

  auto* target = set.mutable_prescribed_target_snapshot();
  target->set_target_weight_kg(1997.5);
  target->set_target_reps(200);
  target->set_target_rir(1.5);
  target->set_policy_version(uuid(3));

  for (int i = 0; i < 8; ++i) {
    auto* cluster = set.add_clusters();
    cluster->set_cluster_index(i);
    cluster->set_cluster_type(i == 0 ? pb::SET_CLUSTER_TYPE_PRIMARY
                                     : pb::SET_CLUSTER_TYPE_MYOREP_MATCH_MINI);
    cluster->set_weight_kg(1997.5);
    cluster->set_weight_unit(pb::WEIGHT_UNIT_LB);
    cluster->set_reps_completed(200);
    cluster->set_rir(1.5);
    cluster->set_failure_rep_marker(200);
    cluster->set_predicted_failure_rep(200);
    auto* followup = cluster->mutable_followup_target();
    followup->set_next_cluster_type(pb::SET_CLUSTER_TYPE_MYOREP_MATCH_MINI);
    followup->set_target_weight_kg(1997.5);
    followup->set_target_reps(200);
    cluster->set_intra_cluster_rest_sec(600);
  }
}

[[nodiscard]] pb::PerformedExercise performed_exercise() {
  pb::PerformedExercise exercise;
  exercise.set_id(uuid(2));
  exercise.set_session_id(uuid(4));
  exercise.set_planned_exercise_ref_id(uuid(5));
  exercise.set_actual_exercise_ref_id(uuid(6));
  exercise.set_structural_type(pb::EXERCISE_STRUCTURAL_TYPE_MYOREP_MATCH);
  fill_set(*exercise.add_sets());
  return exercise;
}

}  // namespace

TEST_CASE("HydrationRequest round trips with and without a program id", "[sync_contract]") {
  pb::HydrationRequest request;
  request.set_user_id(uuid(10));
  check_round_trip(request);
  CHECK_FALSE(request.has_program_id());

  request.set_program_id(uuid(11));
  check_round_trip(request);
}

TEST_CASE("HydrationBundle round trips with every part filled", "[sync_contract]") {
  pb::HydrationBundle bundle;
  bundle.mutable_hydration_epoch()->set_epoch_ms(kT0);
  auto* active = bundle.add_active_programs();
  active->set_program_id(uuid(11));
  active->set_name("Upper / Lower");
  bundle.mutable_program()->set_id(uuid(11));
  bundle.mutable_program()->mutable_active_mesocycle()->set_id(uuid(12));
  bundle.set_next_split_day_id(uuid(13));
  bundle.add_master_exercises()->set_id(uuid(6));
  bundle.add_overlays()->set_exercise_ref_id(uuid(6));
  bundle.add_equipment_profiles()->set_id(uuid(14));
  bundle.add_pinned_notes()->set_id(uuid(15));
  bundle.add_muscle_groups()->set_id("chest");

  auto* history = bundle.add_exercise_history();
  history->set_actual_exercise_ref_id(uuid(6));
  auto* entry = history->add_entries();
  entry->set_session_id(uuid(4));
  entry->set_mesocycle_id(uuid(12));
  entry->set_split_day_id(uuid(13));
  entry->set_phase_tag(pb::MESOCYCLE_PHASE_INTENSE);
  entry->mutable_started_at()->set_epoch_ms(kT0);
  *entry->mutable_exercise() = performed_exercise();
  entry->add_notes()->set_content("Felt strong");

  bundle.set_history_truncated(true);
  bundle.add_muscle_group_balance()->set_muscle_group_id("chest");
  auto* policy = bundle.mutable_micro_policy();
  policy->set_policy_version("v1");
  policy->mutable_compiled_at()->set_epoch_ms(kT0);
  policy->set_payload(std::string{"\x00\x01\xff", 3});
  auto* recent = bundle.add_recent_sessions();
  recent->set_session_id(uuid(4));
  recent->set_mesocycle_id(uuid(12));
  recent->set_split_day_id(uuid(13));
  recent->set_split_day_name("Upper");
  recent->set_program_name("Upper / Lower");
  recent->mutable_started_at()->set_epoch_ms(kT0);
  recent->mutable_completed_at()->set_epoch_ms(kT0 + 1);
  recent->set_exercise_count(5);
  recent->set_working_set_count(15);

  check_round_trip(bundle);
}

TEST_CASE("HydrationBundle without a program keeps the optional parts absent", "[sync_contract]") {
  pb::HydrationBundle bundle;
  bundle.mutable_hydration_epoch()->set_epoch_ms(kT0);

  std::string wire;
  REQUIRE(bundle.SerializeToString(&wire));
  pb::HydrationBundle decoded;
  REQUIRE(decoded.ParseFromString(wire));

  CHECK_FALSE(decoded.has_program());
  CHECK_FALSE(decoded.has_next_split_day_id());
  CHECK_FALSE(decoded.has_micro_policy());
  CHECK_FALSE(decoded.history_truncated());
}

TEST_CASE("IngestSessionBundleRequest round trips every kind of item", "[sync_contract]") {
  pb::IngestSessionBundleRequest request;
  request.set_user_id(uuid(10));
  request.set_device_id(uuid(16));

  auto* session = request.add_sessions();
  session->set_id(uuid(4));
  session->set_mesocycle_id(uuid(12));
  session->set_completed_at_epoch_ms(kT0);
  *session->add_exercises() = performed_exercise();

  auto* adjustment = request.add_schedule_adjustments();
  adjustment->set_id(uuid(17));
  adjustment->set_kind(pb::SCHEDULE_ADJUSTMENT_KIND_SKIPPED_DAY);

  auto* metadata = request.mutable_metadata_deltas();
  metadata->add_pinned_notes()->set_id(uuid(15));
  metadata->add_equipment_profiles()->set_id(uuid(14));

  check_round_trip(request);
}

TEST_CASE("IngestSessionBundleResponse round trips results per kind", "[sync_contract]") {
  pb::IngestSessionBundleResponse response;

  auto* stored = response.add_session_results();
  stored->set_id(uuid(4));
  stored->set_status(pb::INGEST_ITEM_STATUS_STORED);

  auto* rejected = response.add_session_results();
  rejected->set_id(uuid(18));
  rejected->set_status(pb::INGEST_ITEM_STATUS_REJECTED);
  rejected->set_code("mesocycle_not_found");
  rejected->set_message("mesocycle not found");

  auto* repeated_item = response.add_schedule_adjustment_results();
  repeated_item->set_id(uuid(17));
  repeated_item->set_status(pb::INGEST_ITEM_STATUS_ALREADY_STORED);

  auto* note = response.add_pinned_note_results();
  note->set_id(uuid(15));
  note->set_status(pb::INGEST_ITEM_STATUS_KEPT_NEWER);

  auto* profile = response.add_equipment_profile_results();
  profile->set_id(uuid(14));
  profile->set_status(pb::INGEST_ITEM_STATUS_STORED);

  check_round_trip(response);
}

TEST_CASE("LiveSetDelta with 8 full clusters fits in 1 KB", "[sync_contract]") {
  pb::LiveSetDelta delta;
  delta.set_session_id(uuid(4));
  delta.set_performed_exercise_id(uuid(2));
  delta.set_actual_exercise_ref_id(uuid(6));
  delta.set_structural_type(pb::EXERCISE_STRUCTURAL_TYPE_MYOREP_MATCH);
  delta.set_device_id(uuid(16));
  delta.set_sequence_number(100000);
  fill_set(*delta.mutable_set());

  check_round_trip(delta);

  const std::size_t size = delta.ByteSizeLong();
  INFO("LiveSetDelta serialized size in bytes: " << size);
  CHECK(size <= kMaxLiveSetDeltaBytes);
}
