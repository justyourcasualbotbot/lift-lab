#include "systems/catalog_program/catalog_program_system.hpp"

#include <algorithm>
#include <cctype>
#include <chrono>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <exception>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <lift_core/balance.hpp>
#include <lift_core/validators.hpp>
#include <map>
#include <nlohmann/json.hpp>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "systems/persistence/persistence_types.hpp"

namespace lift_lab::catalog_program {

namespace {

constexpr std::size_t kCatalogEndpointQueueCapacity = 256;
constexpr std::string_view kSystemSource = "catalog_program";
constexpr double kMinBenchAngleDeg = -90.0;
constexpr double kMaxBenchAngleDeg = 90.0;
constexpr std::size_t kStoreFieldContextSize = 2;
constexpr double kMinSecondaryWeight = 0.0;
constexpr double kMaxSecondaryWeight = 1.0;

[[nodiscard]] bool is_blank(std::string_view text) noexcept {
  return std::ranges::all_of(
      text, [](unsigned char ch) { return ch == ' ' || ch == '\t' || ch == '\r' || ch == '\n'; });
}

[[nodiscard]] std::string indexed_field(std::string_view base, std::size_t index,
                                        std::string_view leaf) {
  std::string path(base);
  path.push_back('[');
  path.append(std::to_string(index));
  path.push_back(']');
  if (!leaf.empty()) {
    path.push_back('.');
    path.append(leaf);
  }
  return path;
}

[[nodiscard]] CatalogErrorCode map_persistence_error(
    persistence::PersistenceErrorCode code) noexcept {
  switch (code) {
    case persistence::PersistenceErrorCode::kNone:
      return CatalogErrorCode::kNone;
    case persistence::PersistenceErrorCode::kInvalidArgument:
      return CatalogErrorCode::kInvalidArgument;
    case persistence::PersistenceErrorCode::kNotFound:
      return CatalogErrorCode::kNotFound;
    case persistence::PersistenceErrorCode::kAlreadyExists:
      return CatalogErrorCode::kAlreadyExists;
    case persistence::PersistenceErrorCode::kImmutableViolation:
      return CatalogErrorCode::kImmutableViolation;
    case persistence::PersistenceErrorCode::kVersionConflict:
      return CatalogErrorCode::kVersionConflict;
    case persistence::PersistenceErrorCode::kValidationFailed:
      return CatalogErrorCode::kValidationFailed;
    case persistence::PersistenceErrorCode::kProgramHasHistory:
      return CatalogErrorCode::kProgramHasHistory;
    case persistence::PersistenceErrorCode::kConstraintViolation:
    case persistence::PersistenceErrorCode::kIoError:
    case persistence::PersistenceErrorCode::kDatabaseError:
    case persistence::PersistenceErrorCode::kNotRunning:
      return CatalogErrorCode::kPersistenceError;
  }
  return CatalogErrorCode::kPersistenceError;
}

[[nodiscard]] CatalogErrorCode map_core_error(core::CoreErrorCode code) noexcept {
  if (code == core::CoreErrorCode::kBenchmarkEligibilityViolation) {
    return CatalogErrorCode::kBenchmarkEligibilityViolation;
  }
  if (code == core::CoreErrorCode::kImmutableEntityViolation) {
    return CatalogErrorCode::kImmutableViolation;
  }
  if (code == core::CoreErrorCode::kInvalidArgument) {
    return CatalogErrorCode::kInvalidArgument;
  }
  return CatalogErrorCode::kValidationFailed;
}

[[nodiscard]] FieldValidationIssue issue_from_core_error(const core::CoreError& err) {
  std::string message = err.message.value_or(std::string(core::to_string(err.code)));
  if (!err.context.empty()) {
    message.append(" (");
    for (std::size_t i = 0; i < err.context.size(); ++i) {
      if (i > 0) {
        message.append(", ");
      }
      message.append(err.context[i]);
    }
    message.push_back(')');
  }
  return FieldValidationIssue{
      .field_path = err.source.value_or(std::string{}),
      .code = std::string(core::to_string(err.code)),
      .message = std::move(message),
  };
}

template <typename ReplyT>
[[nodiscard]] ReplyT make_error_reply(CatalogErrorCode code, std::string message,
                                      std::vector<FieldValidationIssue> field_errors = {}) {
  ReplyT reply{};
  reply.ok = false;
  reply.error_code = code;
  reply.error_message = std::move(message);
  reply.field_errors = std::move(field_errors);
  return reply;
}

template <typename ReplyT, typename Fn>
[[nodiscard]] ReplyT invoke_noexcept_reply(Fn&& fn) noexcept {
  try {
    return std::forward<Fn>(fn)();
  } catch (const std::exception& ex) {
    return make_error_reply<ReplyT>(CatalogErrorCode::kPersistenceError, ex.what());
  } catch (...) {
    return make_error_reply<ReplyT>(CatalogErrorCode::kPersistenceError,
                                    "unknown internal catalog_program error");
  }
}

[[nodiscard]] constexpr std::string_view phase_name(core::MesocyclePhase phase) noexcept {
  switch (phase) {
    case core::MesocyclePhase::kUnspecified:
      return "unspecified";
    case core::MesocyclePhase::kInitial:
      return "initial";
    case core::MesocyclePhase::kIntense:
      return "intense";
    case core::MesocyclePhase::kDeload:
      return "deload";
    case core::MesocyclePhase::kBenchmark:
      return "benchmark";
  }
  return "unknown";
}

[[nodiscard]] constexpr core::MesocyclePhase expected_next_phase(
    core::MesocyclePhase current) noexcept {
  switch (current) {
    case core::MesocyclePhase::kInitial:
      return core::MesocyclePhase::kIntense;
    case core::MesocyclePhase::kIntense:
      return core::MesocyclePhase::kDeload;
    case core::MesocyclePhase::kDeload:
      return core::MesocyclePhase::kBenchmark;
    case core::MesocyclePhase::kBenchmark:
      return core::MesocyclePhase::kInitial;
    case core::MesocyclePhase::kUnspecified:
      return core::MesocyclePhase::kUnspecified;
  }
  return core::MesocyclePhase::kUnspecified;
}

// =============================================================================
// Seed JSON Parsing & Validation
// =============================================================================

[[nodiscard]] std::optional<core::MuscleRegion> parse_muscle_region(
    std::string_view text) noexcept {
  if (text == "upper_push") {
    return core::MuscleRegion::kUpperPush;
  }
  if (text == "upper_pull") {
    return core::MuscleRegion::kUpperPull;
  }
  if (text == "lower_quad") {
    return core::MuscleRegion::kLowerQuad;
  }
  if (text == "lower_hinge") {
    return core::MuscleRegion::kLowerHinge;
  }
  if (text == "core") {
    return core::MuscleRegion::kCore;
  }
  if (text == "arms") {
    return core::MuscleRegion::kArms;
  }
  if (text == "calves_forearms") {
    return core::MuscleRegion::kCalvesForearms;
  }
  if (text == "full_body") {
    return core::MuscleRegion::kFullBody;
  }
  return std::nullopt;
}

[[nodiscard]] std::optional<core::MovementPattern> parse_movement_pattern(
    std::string_view text) noexcept {
  if (text == "horizontal_push") {
    return core::MovementPattern::kHorizontalPush;
  }
  if (text == "vertical_push") {
    return core::MovementPattern::kVerticalPush;
  }
  if (text == "horizontal_pull") {
    return core::MovementPattern::kHorizontalPull;
  }
  if (text == "vertical_pull") {
    return core::MovementPattern::kVerticalPull;
  }
  if (text == "squat") {
    return core::MovementPattern::kSquat;
  }
  if (text == "hinge") {
    return core::MovementPattern::kHinge;
  }
  if (text == "lunge") {
    return core::MovementPattern::kLunge;
  }
  if (text == "isolation") {
    return core::MovementPattern::kIsolation;
  }
  if (text == "carry") {
    return core::MovementPattern::kCarry;
  }
  if (text == "core") {
    return core::MovementPattern::kCore;
  }
  return std::nullopt;
}

[[nodiscard]] std::optional<core::EquipmentCategory> parse_equipment_category(
    std::string_view text) noexcept {
  if (text == "barbell") {
    return core::EquipmentCategory::kBarbell;
  }
  if (text == "dumbbell") {
    return core::EquipmentCategory::kDumbbell;
  }
  if (text == "cable") {
    return core::EquipmentCategory::kCable;
  }
  if (text == "machine") {
    return core::EquipmentCategory::kMachine;
  }
  if (text == "bodyweight") {
    return core::EquipmentCategory::kBodyweight;
  }
  if (text == "smith_machine") {
    return core::EquipmentCategory::kSmithMachine;
  }
  if (text == "kettlebell") {
    return core::EquipmentCategory::kKettlebell;
  }
  if (text == "band") {
    return core::EquipmentCategory::kBand;
  }
  if (text == "specialty") {
    return core::EquipmentCategory::kSpecialty;
  }
  return std::nullopt;
}

struct ParsedSeedCatalog {
  std::vector<core::MuscleGroup> muscle_groups;
  std::vector<core::MasterExercise> master_exercises;
};

[[nodiscard]] SystemResult<std::vector<core::MuscleGroup>> parse_seed_muscle_groups(
    const nlohmann::json& doc, std::set<std::string>& out_ids) {
  if (!doc.contains("muscle_groups") || !doc.at("muscle_groups").is_array()) {
    return ws::unexpected_error(SystemErrorCode::ValidationFailed,
                                "seed file missing 'muscle_groups' array",
                                std::string(kSystemSource));
  }
  const auto& arr = doc.at("muscle_groups");
  if (arr.empty()) {
    return ws::unexpected_error(SystemErrorCode::ValidationFailed,
                                "seed 'muscle_groups' must not be empty",
                                std::string(kSystemSource));
  }

  std::vector<core::MuscleGroup> groups;
  groups.reserve(arr.size());
  for (std::size_t idx = 0; idx < arr.size(); ++idx) {
    const auto& entry = arr[idx];
    if (!entry.is_object()) {
      return ws::unexpected_error(SystemErrorCode::ValidationFailed,
                                  "muscle_groups[" + std::to_string(idx) + "] must be an object",
                                  std::string(kSystemSource));
    }
    const auto region_str = entry.at("region").get<std::string>();
    const auto region = parse_muscle_region(region_str);
    if (!region.has_value()) {
      return ws::unexpected_error(SystemErrorCode::ValidationFailed,
                                  "unknown muscle region '" + region_str + "'",
                                  std::string(kSystemSource));
    }
    core::MuscleGroup group{
        .id = entry.at("id").get<std::string>(),
        .name = entry.at("name").get<std::string>(),
        .region = *region,
        .default_recovery_hours = entry.at("default_recovery_hours").get<std::int32_t>(),
        .default_min_freq_per_week = entry.at("default_min_freq_per_week").get<std::int32_t>(),
        .default_max_freq_per_week = entry.at("default_max_freq_per_week").get<std::int32_t>(),
    };
    if (is_blank(group.id) || is_blank(group.name)) {
      return ws::unexpected_error(SystemErrorCode::ValidationFailed,
                                  "muscle_group id and name must be non-empty",
                                  std::string(kSystemSource));
    }
    if (group.default_recovery_hours < 0 || group.default_min_freq_per_week < 0 ||
        group.default_max_freq_per_week < 1 ||
        group.default_max_freq_per_week < group.default_min_freq_per_week) {
      return ws::unexpected_error(
          SystemErrorCode::ValidationFailed,
          "invalid recovery/frequency defaults for muscle_group '" + group.id + "'",
          std::string(kSystemSource));
    }
    if (!out_ids.insert(group.id).second) {
      return ws::unexpected_error(SystemErrorCode::ValidationFailed,
                                  "duplicate muscle_group id '" + group.id + "' in seed",
                                  std::string(kSystemSource));
    }
    groups.push_back(std::move(group));
  }
  return groups;
}

[[nodiscard]] SystemResult<std::vector<core::SecondaryMuscleWeight>> parse_seed_secondary_muscles(
    const nlohmann::json& entry) {
  std::vector<core::SecondaryMuscleWeight> secondaries;
  if (!entry.contains("secondary_muscles") || entry.at("secondary_muscles").is_null()) {
    return secondaries;
  }
  const auto& sec_arr = entry.at("secondary_muscles");
  if (!sec_arr.is_array()) {
    return ws::unexpected_error(SystemErrorCode::ValidationFailed,
                                "secondary_muscles must be an array", std::string(kSystemSource));
  }
  secondaries.reserve(sec_arr.size());
  for (const auto& sec : sec_arr) {
    secondaries.push_back(core::SecondaryMuscleWeight{
        .muscle_group_id = sec.at("muscle_group_id").get<std::string>(),
        .volume_weight = sec.at("volume_weight").get<double>(),
    });
  }
  return secondaries;
}

[[nodiscard]] SystemResult<core::MasterExercise> parse_single_seed_master_exercise(
    const nlohmann::json& entry, std::size_t idx, const std::set<std::string>& valid_muscle_ids) {
  if (!entry.is_object()) {
    return ws::unexpected_error(SystemErrorCode::ValidationFailed,
                                "master_exercises[" + std::to_string(idx) + "] must be an object",
                                std::string(kSystemSource));
  }
  const auto pattern_str = entry.at("movement_pattern").get<std::string>();
  const auto pattern = parse_movement_pattern(pattern_str);
  if (!pattern.has_value()) {
    return ws::unexpected_error(SystemErrorCode::ValidationFailed,
                                "unknown movement_pattern '" + pattern_str + "'",
                                std::string(kSystemSource));
  }
  const auto equip_str = entry.at("equipment_category").get<std::string>();
  const auto equip = parse_equipment_category(equip_str);
  if (!equip.has_value()) {
    return ws::unexpected_error(SystemErrorCode::ValidationFailed,
                                "unknown equipment_category '" + equip_str + "'",
                                std::string(kSystemSource));
  }

  auto sec_res = parse_seed_secondary_muscles(entry);
  if (!sec_res.has_value()) {
    return ws::unexpected_error(std::move(sec_res.error()));
  }

  core::MasterExercise exercise{
      .id = entry.at("id").get<std::string>(),
      .canonical_name = entry.at("canonical_name").get<std::string>(),
      .movement_pattern = *pattern,
      .equipment_category = *equip,
      .primary_muscle_group_id = entry.at("primary_muscle_group_id").get<std::string>(),
      .secondary_muscles = std::move(*sec_res),
      .is_benchmark_eligible = entry.at("is_benchmark_eligible").get<bool>(),
      .biomechanical_profile = entry.value("biomechanical_profile", std::string{}),
      .created_at_epoch_ms = entry.value("created_at_epoch_ms", core::TimestampMs{0}),
  };

  if (auto valid = core::validate_master_exercise(exercise); !valid.has_value()) {
    return ws::unexpected_error(
        SystemErrorCode::ValidationFailed,
        "invalid seed master_exercise '" + exercise.id + "': " +
            valid.error().message.value_or(std::string(core::to_string(valid.error().code))),
        std::string(kSystemSource));
  }
  if (!valid_muscle_ids.contains(exercise.primary_muscle_group_id)) {
    return ws::unexpected_error(SystemErrorCode::ValidationFailed,
                                "seed master_exercise '" + exercise.id +
                                    "' references unknown primary_muscle_group_id '" +
                                    exercise.primary_muscle_group_id + "'",
                                std::string(kSystemSource));
  }
  for (const auto& sec : exercise.secondary_muscles) {
    if (!valid_muscle_ids.contains(sec.muscle_group_id)) {
      return ws::unexpected_error(SystemErrorCode::ValidationFailed,
                                  "seed master_exercise '" + exercise.id +
                                      "' references unknown secondary muscle_group_id '" +
                                      sec.muscle_group_id + "'",
                                  std::string(kSystemSource));
    }
  }
  return exercise;
}

[[nodiscard]] SystemResult<std::vector<core::MasterExercise>> parse_seed_master_exercises(
    const nlohmann::json& doc, const std::set<std::string>& valid_muscle_ids) {
  if (!doc.contains("master_exercises") || !doc.at("master_exercises").is_array()) {
    return ws::unexpected_error(SystemErrorCode::ValidationFailed,
                                "seed file missing 'master_exercises' array",
                                std::string(kSystemSource));
  }
  const auto& arr = doc.at("master_exercises");
  std::vector<core::MasterExercise> exercises;
  exercises.reserve(arr.size());
  std::set<std::string> seen_ids;

  for (std::size_t idx = 0; idx < arr.size(); ++idx) {
    auto ex_res = parse_single_seed_master_exercise(arr[idx], idx, valid_muscle_ids);
    if (!ex_res.has_value()) {
      return ws::unexpected_error(std::move(ex_res.error()));
    }
    if (!seen_ids.insert(ex_res->id).second) {
      return ws::unexpected_error(SystemErrorCode::ValidationFailed,
                                  "duplicate master_exercise id '" + ex_res->id + "' in seed",
                                  std::string(kSystemSource));
    }
    exercises.push_back(std::move(*ex_res));
  }
  return exercises;
}

[[nodiscard]] SystemResult<ParsedSeedCatalog> load_seed_file(const std::filesystem::path& path) {
  try {
    std::ifstream input(path, std::ios::in | std::ios::binary);
    if (!input.is_open()) {
      return ws::unexpected_error(SystemErrorCode::IoError,
                                  "failed to open seed file: " + path.string(),
                                  std::string(kSystemSource));
    }
    nlohmann::json doc;
    input >> doc;
    if (!doc.is_object()) {
      return ws::unexpected_error(SystemErrorCode::ValidationFailed,
                                  "seed file root must be a JSON object",
                                  std::string(kSystemSource));
    }

    std::set<std::string> valid_muscle_ids;
    auto groups_res = parse_seed_muscle_groups(doc, valid_muscle_ids);
    if (!groups_res.has_value()) {
      return ws::unexpected_error(std::move(groups_res.error()));
    }
    auto exercises_res = parse_seed_master_exercises(doc, valid_muscle_ids);
    if (!exercises_res.has_value()) {
      return ws::unexpected_error(std::move(exercises_res.error()));
    }
    return ParsedSeedCatalog{
        .muscle_groups = std::move(*groups_res),
        .master_exercises = std::move(*exercises_res),
    };
  } catch (const nlohmann::json::exception& ex) {
    return ws::unexpected_error(SystemErrorCode::ValidationFailed,
                                std::string("failed to parse seed JSON: ") + ex.what(),
                                std::string(kSystemSource));
  } catch (const std::exception& ex) {
    return ws::unexpected_error(SystemErrorCode::IoError,
                                std::string("failed to load seed file: ") + ex.what(),
                                std::string(kSystemSource));
  }
}

// =============================================================================
// Bus Request Helper & Effective Catalog Resolution
// =============================================================================

template <typename ReplyT, typename RequestT>
[[nodiscard]] ws::Result<ReplyT, CatalogErrorCode> send_persistence_request(
    ws::Bus& bus, std::uint32_t timeout_ms, RequestT request) {
  auto reply_res = bus.send_request<ReplyT>(
      std::move(request), ws::CommandOptions{.source = std::string(kSystemSource)},
      std::chrono::milliseconds(timeout_ms));
  if (!reply_res.has_value()) {
    return ws::unexpected_error(
        CatalogErrorCode::kPersistenceError,
        "persistence bus request failed: " + ws::format_bus_error(reply_res.error()),
        std::string(kSystemSource));
  }
  if (!reply_res->ok) {
    const CatalogErrorCode mapped = map_persistence_error(reply_res->error_code);
    const std::string detail = reply_res->error_message.empty()
                                   ? std::string(persistence::to_string(reply_res->error_code))
                                   : reply_res->error_message;
    // {field_path, code} of a rule only the store can check inside its transaction.
    std::vector<std::string> field_context;
    if constexpr (requires { reply_res->error_field_path; }) {
      if (!reply_res->error_field_path.empty()) {
        field_context = {reply_res->error_field_path, reply_res->error_field_code};
      }
    }
    return ws::unexpected_error(mapped, detail, std::string(kSystemSource),
                                std::move(field_context));
  }
  return std::move(*reply_res);
}

struct EffectiveCatalog {
  std::vector<core::MuscleGroup> muscle_groups;
  std::set<std::string> valid_muscle_ids;
  std::map<std::string, bool> benchmark_eligibility;
  std::map<std::string, core::ExerciseMuscleAttribution> attributions;
  std::map<std::string, std::string> default_profile_id_by_exercise;
  std::map<std::string, core::EquipmentSetupProfile> profiles_by_id;
};

void merge_user_overlay_into_catalog(
    const core::UserExerciseOverlay& overlay,
    const std::map<std::string, const core::MasterExercise*>& master_by_id,
    EffectiveCatalog& catalog) {
  if (overlay.is_custom) {
    catalog.attributions[overlay.exercise_ref_id] = core::ExerciseMuscleAttribution{
        .primary_muscle_group_id = overlay.custom_primary_muscle_id.value_or(std::string{}),
        .secondary_muscles = overlay.custom_secondary_muscles,
    };
    catalog.benchmark_eligibility[overlay.exercise_ref_id] =
        overlay.is_benchmark_eligible_override.value_or(false);
    return;
  }

  const std::string lookup_id = overlay.master_exercise_id.value_or(overlay.exercise_ref_id);
  const auto master_it = master_by_id.find(lookup_id);
  core::ExerciseMuscleAttribution attribution{};
  bool is_benchmark_eligible = false;
  if (master_it != master_by_id.end()) {
    attribution = core::make_exercise_attribution(*master_it->second);
    is_benchmark_eligible = master_it->second->is_benchmark_eligible;
  }

  if (overlay.custom_primary_muscle_id.has_value() &&
      !is_blank(*overlay.custom_primary_muscle_id)) {
    attribution.primary_muscle_group_id = *overlay.custom_primary_muscle_id;
    if (overlay.custom_secondary_muscles.empty()) {
      std::erase_if(attribution.secondary_muscles, [&](const core::SecondaryMuscleWeight& item) {
        return item.muscle_group_id == attribution.primary_muscle_group_id;
      });
    }
  }
  if (!overlay.custom_secondary_muscles.empty()) {
    attribution.secondary_muscles = overlay.custom_secondary_muscles;
  }
  if (overlay.is_benchmark_eligible_override.has_value()) {
    is_benchmark_eligible = *overlay.is_benchmark_eligible_override;
  }

  catalog.attributions[overlay.exercise_ref_id] = std::move(attribution);
  catalog.benchmark_eligibility[overlay.exercise_ref_id] = is_benchmark_eligible;
}

[[nodiscard]] ws::Result<EffectiveCatalog, CatalogErrorCode> load_effective_catalog(
    ws::Bus& bus, std::uint32_t timeout_ms, const std::string& user_id, bool include_profiles) {
  auto mg_res = send_persistence_request<persistence::ListMuscleGroupsReply>(
      bus, timeout_ms, persistence::ListMuscleGroupsRequest{});
  if (!mg_res.has_value()) {
    return ws::unexpected_error(std::move(mg_res.error()));
  }

  auto master_res = send_persistence_request<persistence::ListMasterExercisesReply>(
      bus, timeout_ms, persistence::ListMasterExercisesRequest{});
  if (!master_res.has_value()) {
    return ws::unexpected_error(std::move(master_res.error()));
  }

  auto overlay_res = send_persistence_request<persistence::ListUserExerciseOverlaysReply>(
      bus, timeout_ms,
      persistence::ListUserExerciseOverlaysRequest{
          .user_id = user_id,
          .include_archived = true,
      });
  if (!overlay_res.has_value()) {
    return ws::unexpected_error(std::move(overlay_res.error()));
  }

  EffectiveCatalog catalog{};
  catalog.muscle_groups = std::move(mg_res->muscle_groups);
  for (const auto& mg : catalog.muscle_groups) {
    catalog.valid_muscle_ids.insert(mg.id);
  }

  std::map<std::string, const core::MasterExercise*> master_by_id;
  for (const auto& ex : master_res->exercises) {
    master_by_id.emplace(ex.id, &ex);
    catalog.attributions[ex.id] = core::make_exercise_attribution(ex);
    catalog.benchmark_eligibility[ex.id] = ex.is_benchmark_eligible;
  }

  for (const auto& overlay : overlay_res->overlays) {
    merge_user_overlay_into_catalog(overlay, master_by_id, catalog);
  }

  if (include_profiles) {
    auto prof_res = send_persistence_request<persistence::ListEquipmentSetupProfilesReply>(
        bus, timeout_ms,
        persistence::ListEquipmentSetupProfilesRequest{
            .user_id = user_id,
            .exercise_ref_id = std::nullopt,
        });
    if (!prof_res.has_value()) {
      return ws::unexpected_error(std::move(prof_res.error()));
    }
    for (const auto& profile : prof_res->profiles) {
      if (profile.is_default &&
          !catalog.default_profile_id_by_exercise.contains(profile.exercise_ref_id)) {
        catalog.default_profile_id_by_exercise.emplace(profile.exercise_ref_id, profile.id);
      }
      catalog.profiles_by_id.emplace(profile.id, profile);
    }
  }

  return catalog;
}

// Absent equipment_profile_id takes the default profile; present but empty means
// explicitly no profile and is saved as none.
void resolve_equipment_profiles(core::Program& program, const EffectiveCatalog& catalog) {
  for (auto& day : program.split_days) {
    for (auto& slot : day.slots) {
      if (!slot.equipment_profile_id.has_value()) {
        if (const auto it = catalog.default_profile_id_by_exercise.find(slot.exercise_ref_id);
            it != catalog.default_profile_id_by_exercise.end()) {
          slot.equipment_profile_id = it->second;
        }
      } else if (slot.equipment_profile_id->empty()) {
        slot.equipment_profile_id.reset();
      }
    }
  }
}

[[nodiscard]] std::vector<FieldValidationIssue> validate_program_references(
    const core::Program& program, const EffectiveCatalog& catalog) {
  std::vector<FieldValidationIssue> issues;

  for (std::size_t day_idx = 0; day_idx < program.split_days.size(); ++day_idx) {
    const auto& day = program.split_days[day_idx];
    for (std::size_t mg_idx = 0; mg_idx < day.target_muscle_group_ids.size(); ++mg_idx) {
      const auto& mg_id = day.target_muscle_group_ids[mg_idx];
      if (is_blank(mg_id) || !catalog.valid_muscle_ids.contains(mg_id)) {
        issues.push_back(FieldValidationIssue{
            .field_path = indexed_field("program.split_days", day_idx,
                                        indexed_field("target_muscle_group_ids", mg_idx, "")),
            .code = "unknown_muscle_group",
            .message = "target_muscle_group_id '" + mg_id + "' does not exist",
        });
      }
    }

    for (std::size_t slot_idx = 0; slot_idx < day.slots.size(); ++slot_idx) {
      const auto& slot = day.slots[slot_idx];
      if (!catalog.attributions.contains(slot.exercise_ref_id)) {
        issues.push_back(FieldValidationIssue{
            .field_path = indexed_field("program.split_days", day_idx,
                                        indexed_field("slots", slot_idx, "exercise_ref_id")),
            .code = "unknown_exercise_ref_id",
            .message = "exercise_ref_id '" + slot.exercise_ref_id + "' not found in user catalog",
        });
      }

      if (slot.equipment_profile_id.has_value()) {
        const std::string& profile_id = *slot.equipment_profile_id;
        const std::string field_path =
            indexed_field("program.split_days", day_idx,
                          indexed_field("slots", slot_idx, "equipment_profile_id"));
        if (is_blank(profile_id)) {
          issues.push_back(FieldValidationIssue{
              .field_path = field_path,
              .code = "invalid_field",
              .message = "equipment_profile_id must be non-empty when set",
          });
        } else if (const auto it = catalog.profiles_by_id.find(profile_id);
                   it == catalog.profiles_by_id.end()) {
          issues.push_back(FieldValidationIssue{
              .field_path = field_path,
              .code = "equipment_profile_not_found",
              .message = "equipment_profile_id '" + profile_id + "' does not exist for user '" +
                         program.user_id + "'",
          });
        } else if (it->second.exercise_ref_id != slot.exercise_ref_id) {
          issues.push_back(FieldValidationIssue{
              .field_path = field_path,
              .code = "equipment_profile_mismatch",
              .message = "equipment_profile_id '" + profile_id +
                         "' does not match exercise_ref_id '" + slot.exercise_ref_id + "'",
          });
        }
      }
    }
  }

  return issues;
}

[[nodiscard]] core::CoreResult<std::vector<core::MuscleGroupBalanceState>>
compute_balance_for_program(const core::Program& program, const EffectiveCatalog& catalog) {
  core::MuscleGroupBalanceInput input{
      .user_id = program.user_id,
      .as_of_epoch_ms = 0,
      .muscle_groups = catalog.muscle_groups,
      .exercise_attributions = catalog.attributions,
      .default_thresholds = {},
      .thresholds_by_muscle_group = {},
  };
  return core::compute_planned_program_balance(input, program);
}

void validate_secondary_muscle_list(const std::vector<core::SecondaryMuscleWeight>& secondaries,
                                    std::string_view effective_primary_id,
                                    const std::set<std::string>& valid_muscle_ids,
                                    std::string_view field_prefix,
                                    std::vector<FieldValidationIssue>& issues) {
  std::set<std::string_view> seen;
  for (std::size_t idx = 0; idx < secondaries.size(); ++idx) {
    const auto& sec = secondaries[idx];
    if (is_blank(sec.muscle_group_id)) {
      issues.push_back(FieldValidationIssue{
          .field_path = indexed_field(field_prefix, idx, "muscle_group_id"),
          .code = "invalid_field",
          .message = "secondary muscle_group_id must be non-empty",
      });
    } else {
      if (!valid_muscle_ids.contains(sec.muscle_group_id)) {
        issues.push_back(FieldValidationIssue{
            .field_path = indexed_field(field_prefix, idx, "muscle_group_id"),
            .code = "unknown_muscle_group",
            .message = "secondary muscle_group_id '" + sec.muscle_group_id + "' does not exist",
        });
      }
      if (!effective_primary_id.empty() && sec.muscle_group_id == effective_primary_id) {
        issues.push_back(FieldValidationIssue{
            .field_path = indexed_field(field_prefix, idx, "muscle_group_id"),
            .code = "invalid_domain_invariant",
            .message = "secondary muscle_group_id must not duplicate primary muscle group",
        });
      }
      if (!seen.insert(sec.muscle_group_id).second) {
        issues.push_back(FieldValidationIssue{
            .field_path = indexed_field(field_prefix, idx, "muscle_group_id"),
            .code = "invalid_domain_invariant",
            .message = "duplicate secondary muscle_group_id '" + sec.muscle_group_id + "'",
        });
      }
    }
    if (!std::isfinite(sec.volume_weight) || sec.volume_weight <= kMinSecondaryWeight ||
        sec.volume_weight > kMaxSecondaryWeight) {
      issues.push_back(FieldValidationIssue{
          .field_path = indexed_field(field_prefix, idx, "volume_weight"),
          .code = "invalid_domain_invariant",
          .message = "secondary muscle volume_weight must be finite and within (0.0, 1.0]",
      });
    }
  }
}

[[nodiscard]] std::vector<FieldValidationIssue> validate_overlay_basic_fields(
    const core::UserExerciseOverlay& overlay) {
  std::vector<FieldValidationIssue> issues;

  if (is_blank(overlay.user_id)) {
    issues.push_back(FieldValidationIssue{
        .field_path = "user_exercise_overlay.user_id",
        .code = "invalid_field",
        .message = "user_exercise_overlay.user_id must be non-empty",
    });
  }
  if (is_blank(overlay.exercise_ref_id)) {
    issues.push_back(FieldValidationIssue{
        .field_path = "user_exercise_overlay.exercise_ref_id",
        .code = "invalid_field",
        .message = "user_exercise_overlay.exercise_ref_id must be non-empty",
    });
  }

  if (overlay.is_custom) {
    if (overlay.master_exercise_id.has_value() && !is_blank(*overlay.master_exercise_id)) {
      issues.push_back(FieldValidationIssue{
          .field_path = "user_exercise_overlay.master_exercise_id",
          .code = "invalid_domain_invariant",
          .message = "custom user exercise must not set master_exercise_id",
      });
    }
    if (!overlay.custom_name.has_value() || is_blank(*overlay.custom_name)) {
      issues.push_back(FieldValidationIssue{
          .field_path = "user_exercise_overlay.custom_name",
          .code = "invalid_field",
          .message = "custom user exercise requires a non-empty custom_name",
      });
    }
    if (!overlay.custom_primary_muscle_id.has_value() ||
        is_blank(*overlay.custom_primary_muscle_id)) {
      issues.push_back(FieldValidationIssue{
          .field_path = "user_exercise_overlay.custom_primary_muscle_id",
          .code = "invalid_field",
          .message = "custom user exercise requires a non-empty custom_primary_muscle_id",
      });
    }
    return issues;
  }

  if (overlay.custom_name.has_value() && is_blank(*overlay.custom_name)) {
    issues.push_back(FieldValidationIssue{
        .field_path = "user_exercise_overlay.custom_name",
        .code = "invalid_field",
        .message = "user_exercise_overlay.custom_name must not be blank when set",
    });
  }
  if (!overlay.master_exercise_id.has_value() || is_blank(*overlay.master_exercise_id)) {
    issues.push_back(FieldValidationIssue{
        .field_path = "user_exercise_overlay.master_exercise_id",
        .code = "invalid_field",
        .message = "non-custom overlay requires a non-empty master_exercise_id",
    });
  }
  return issues;
}

[[nodiscard]] std::vector<FieldValidationIssue> issues_from_store_error(const CatalogError& error) {
  if (error.context.size() != kStoreFieldContextSize) {
    return {};
  }
  return {FieldValidationIssue{
      .field_path = error.context[0],
      .code = error.context[1],
      .message = error.message.value_or(std::string(to_string(error.code))),
  }};
}

[[nodiscard]] ws::Result<bool, CatalogErrorCode> master_exercise_exists(
    ws::Bus& bus, std::uint32_t timeout_ms, const std::string& exercise_id) {
  auto res = send_persistence_request<persistence::MasterExerciseReply>(
      bus, timeout_ms, persistence::GetMasterExerciseRequest{.exercise_id = exercise_id});
  if (res.has_value()) {
    return res->exercise.has_value();
  }
  if (res.error().code == CatalogErrorCode::kNotFound) {
    return false;
  }
  return ws::unexpected_error(std::move(res.error()));
}

// A master exercise, or one of the user's own overlay entries.
[[nodiscard]] ws::Result<bool, CatalogErrorCode> exercise_is_known(
    ws::Bus& bus, std::uint32_t timeout_ms, const std::string& user_id,
    const std::string& exercise_ref_id) {
  auto is_master = master_exercise_exists(bus, timeout_ms, exercise_ref_id);
  if (!is_master.has_value() || *is_master) {
    return is_master;
  }
  auto overlays = send_persistence_request<persistence::ListUserExerciseOverlaysReply>(
      bus, timeout_ms,
      persistence::ListUserExerciseOverlaysRequest{.user_id = user_id, .include_archived = true});
  if (!overlays.has_value()) {
    return ws::unexpected_error(std::move(overlays.error()));
  }
  return std::ranges::any_of(overlays->overlays, [&exercise_ref_id](const auto& overlay) {
    return overlay.exercise_ref_id == exercise_ref_id;
  });
}

// A custom exercise must not reuse a master exercise id.
[[nodiscard]] ws::Result<std::vector<FieldValidationIssue>, CatalogErrorCode>
reused_master_id_issues(ws::Bus& bus, std::uint32_t timeout_ms,
                        const core::UserExerciseOverlay& overlay) {
  auto is_master = master_exercise_exists(bus, timeout_ms, overlay.exercise_ref_id);
  if (!is_master.has_value()) {
    return ws::unexpected_error(std::move(is_master.error()));
  }
  std::vector<FieldValidationIssue> issues;
  if (*is_master) {
    issues.push_back(FieldValidationIssue{
        .field_path = "user_exercise_overlay.exercise_ref_id",
        .code = "master_exercise_id_reused",
        .message = "custom user exercise must not reuse a master exercise id",
    });
  }
  return issues;
}

[[nodiscard]] FieldValidationIssue unknown_exercise_issue(std::string_view entity,
                                                          const std::string& exercise_ref_id) {
  return FieldValidationIssue{
      .field_path = std::string(entity) + ".exercise_ref_id",
      .code = "unknown_exercise_ref_id",
      .message = "exercise_ref_id '" + exercise_ref_id + "' not found in user catalog",
  };
}

[[nodiscard]] std::string lower_ascii(std::string_view text) {
  std::string out(text);
  std::ranges::transform(out, out.begin(),
                         [](unsigned char ch) { return static_cast<char>(std::tolower(ch)); });
  return out;
}

// Applies the ListExercises muscle and search filters to the name and primary
// muscle the user sees: overlay values over master values.
[[nodiscard]] bool matches_filters(const ListExercisesRequest& request,
                                   const core::MasterExercise* master,
                                   const core::UserExerciseOverlay* overlay) {
  std::string name = master != nullptr ? master->canonical_name : std::string{};
  std::string primary = master != nullptr ? master->primary_muscle_group_id : std::string{};
  if (overlay != nullptr) {
    if (overlay->custom_name.has_value() && !is_blank(*overlay->custom_name)) {
      name = *overlay->custom_name;
    }
    if (overlay->custom_primary_muscle_id.has_value() &&
        !is_blank(*overlay->custom_primary_muscle_id)) {
      primary = *overlay->custom_primary_muscle_id;
    }
  }
  if (request.muscle_group_id.has_value() && !request.muscle_group_id->empty() &&
      primary != *request.muscle_group_id) {
    return false;
  }
  if (request.search_query.has_value() && !request.search_query->empty() &&
      lower_ascii(name).find(lower_ascii(*request.search_query)) == std::string::npos) {
    return false;
  }
  return true;
}

void select_exercises(const ListExercisesRequest& request,
                      const std::vector<core::MasterExercise>& masters,
                      const std::vector<core::UserExerciseOverlay>& overlays,
                      ListExercisesReply& reply) {
  std::map<std::string, const core::MasterExercise*> master_by_id;
  for (const auto& master : masters) {
    master_by_id.emplace(master.id, &master);
  }
  std::map<std::string, const core::UserExerciseOverlay*> overlay_by_ref;
  for (const auto& overlay : overlays) {
    overlay_by_ref.emplace(overlay.exercise_ref_id, &overlay);
  }

  for (const auto& master : masters) {
    const auto it = overlay_by_ref.find(master.id);
    const core::UserExerciseOverlay* overlay = it != overlay_by_ref.end() ? it->second : nullptr;
    const bool hidden = !request.include_archived && overlay != nullptr && overlay->is_archived;
    if (!hidden && matches_filters(request, &master, overlay)) {
      reply.master_exercises.push_back(master);
    }
  }
  for (const auto& overlay : overlays) {
    if (!request.include_archived && overlay.is_archived) {
      continue;
    }
    const core::MasterExercise* master = nullptr;
    if (!overlay.is_custom) {
      const auto it =
          master_by_id.find(overlay.master_exercise_id.value_or(overlay.exercise_ref_id));
      master = it != master_by_id.end() ? it->second : nullptr;
    }
    if (matches_filters(request, master, &overlay)) {
      reply.overlays.push_back(overlay);
    }
  }
}

[[nodiscard]] std::set<std::string> muscle_id_set(const std::vector<core::MuscleGroup>& groups) {
  std::set<std::string> ids;
  for (const auto& mg : groups) {
    ids.insert(mg.id);
  }
  return ids;
}

// Unknown or conflicting muscle groups named by an overlay.
[[nodiscard]] ws::Result<std::vector<FieldValidationIssue>, CatalogErrorCode> overlay_muscle_issues(
    ws::Bus& bus, std::uint32_t timeout_ms, const core::UserExerciseOverlay& overlay,
    std::string effective_primary_id) {
  std::vector<FieldValidationIssue> issues;
  if (!overlay.custom_primary_muscle_id.has_value() && overlay.custom_secondary_muscles.empty()) {
    return issues;
  }
  auto mg_res = send_persistence_request<persistence::ListMuscleGroupsReply>(
      bus, timeout_ms, persistence::ListMuscleGroupsRequest{});
  if (!mg_res.has_value()) {
    return ws::unexpected_error(std::move(mg_res.error()));
  }
  const std::set<std::string> valid_muscles = muscle_id_set(mg_res->muscle_groups);

  if (overlay.custom_primary_muscle_id.has_value()) {
    const std::string& custom_primary = *overlay.custom_primary_muscle_id;
    if (is_blank(custom_primary) || !valid_muscles.contains(custom_primary)) {
      issues.push_back(FieldValidationIssue{
          .field_path = "user_exercise_overlay.custom_primary_muscle_id",
          .code = "unknown_muscle_group",
          .message = "custom_primary_muscle_id '" + custom_primary + "' does not exist",
      });
    } else {
      effective_primary_id = custom_primary;
    }
  }

  validate_secondary_muscle_list(overlay.custom_secondary_muscles, effective_primary_id,
                                 valid_muscles, "user_exercise_overlay.custom_secondary_muscles",
                                 issues);
  return issues;
}

}  // namespace

CatalogProgramSystem::CatalogProgramSystem(std::shared_ptr<ws::Bus> bus,
                                           CatalogProgramOptions options)
    : bus_(std::move(bus)), options_(std::move(options)) {}

CatalogProgramSystem::~CatalogProgramSystem() { [[maybe_unused]] const auto stopped = stop(); }

template <typename RequestT, typename HandlerT>
SystemResult<void> CatalogProgramSystem::register_handler(std::string_view request_name,
                                                          HandlerT&& handler) {
  auto reg_res =
      bus_->register_request_handler<RequestT>(endpoint_, std::forward<HandlerT>(handler));
  if (!reg_res.has_value()) {
    return ws::unexpected_error(SystemErrorCode::BusError,
                                "failed to register " + std::string(request_name) + ": " +
                                    ws::format_bus_error(reg_res.error()),
                                std::string(kSystemSource));
  }
  registrations_.push_back(std::move(*reg_res));
  return {};
}

template <typename EventT>
void CatalogProgramSystem::publish_event(EventT&& event) const noexcept {
  try {
    if (bus_ != nullptr && !bus_->is_stopped()) {
      [[maybe_unused]] const auto published = bus_->publish(
          std::forward<EventT>(event), ws::MessageContext{.source = std::string(kSystemSource)});
    }
  } catch (...) {
    return;
  }
}

void CatalogProgramSystem::publish_validation_failed(
    std::string operation, std::string user_id, CatalogErrorCode error_code, std::string message,
    std::vector<FieldValidationIssue> field_errors) const noexcept {
  publish_event(CatalogValidationFailed{
      .operation = std::move(operation),
      .user_id = std::move(user_id),
      .error_code = error_code,
      .message = std::move(message),
      .field_errors = std::move(field_errors),
  });
}

void CatalogProgramSystem::teardown_bus_registrations() noexcept {
  try {
    for (auto& reg : registrations_) {
      reg.unsubscribe();
    }
    registrations_.clear();
    if (endpoint_ != nullptr) {
      if (!endpoint_->stopped()) {
        [[maybe_unused]] const auto drained = endpoint_->stop_and_drain();
      }
      endpoint_.reset();
    }
  } catch (...) {
    return;
  }
}

SystemResult<CatalogProgramSystem::SeedOutcome> CatalogProgramSystem::seed_master_catalog() {
  auto parsed_res = load_seed_file(options_.seed_file_path);
  if (!parsed_res.has_value()) {
    return ws::unexpected_error(std::move(parsed_res.error()));
  }

  auto mg_reply = send_persistence_request<persistence::SeedMuscleGroupsReply>(
      *bus_, options_.bus_request_timeout_ms,
      persistence::SeedMuscleGroupsRequest{.muscle_groups = std::move(parsed_res->muscle_groups)});
  if (!mg_reply.has_value()) {
    return ws::unexpected_error(SystemErrorCode::BusError,
                                mg_reply.error().message.value_or("failed to seed muscle groups"),
                                std::string(kSystemSource));
  }

  auto ex_reply = send_persistence_request<persistence::SeedMasterExercisesReply>(
      *bus_, options_.bus_request_timeout_ms,
      persistence::SeedMasterExercisesRequest{.exercises =
                                                  std::move(parsed_res->master_exercises)});
  if (!ex_reply.has_value()) {
    return ws::unexpected_error(
        SystemErrorCode::BusError,
        ex_reply.error().message.value_or("failed to seed master exercises"),
        std::string(kSystemSource));
  }

  for (const auto& id : ex_reply->conflicting_ids) {
    std::cerr << "catalog_program: seed entry for master exercise '" << id
              << "' differs from the stored append-only row; keeping the stored row\n";
  }

  return SeedOutcome{
      .event =
          MasterCatalogSeeded{
              .seed_file_path = options_.seed_file_path.string(),
              .muscle_groups_inserted = mg_reply->inserted_count,
              .muscle_groups_total = mg_reply->total_count,
              .exercises_inserted = ex_reply->inserted_count,
              .exercises_skipped = ex_reply->skipped_count,
              .exercises_total = ex_reply->total_count,
              .muscle_groups_updated = mg_reply->updated_count,
              .conflicting_exercise_ids = std::move(ex_reply->conflicting_ids),
          },
  };
}

SystemResult<void> CatalogProgramSystem::register_catalog_handlers() {
  if (auto r = register_handler<ListMuscleGroupsRequest>(
          "ListMuscleGroupsRequest",
          [this](const ListMuscleGroupsRequest& req) {
            return invoke_noexcept_reply<ListMuscleGroupsReply>(
                [&] { return handle_list_muscle_groups(req); });
          });
      !r.has_value()) {
    return r;
  }
  if (auto r =
          register_handler<ListExercisesRequest>("ListExercisesRequest",
                                                 [this](const ListExercisesRequest& req) {
                                                   return invoke_noexcept_reply<ListExercisesReply>(
                                                       [&] { return handle_list_exercises(req); });
                                                 });
      !r.has_value()) {
    return r;
  }
  if (auto r = register_handler<AppendMasterExerciseRequest>(
          "AppendMasterExerciseRequest",
          [this](const AppendMasterExerciseRequest& req) {
            return invoke_noexcept_reply<AppendMasterExerciseReply>(
                [&] { return handle_append_master_exercise(req); });
          });
      !r.has_value()) {
    return r;
  }
  if (auto r = register_handler<UpsertUserExerciseOverlayRequest>(
          "UpsertUserExerciseOverlayRequest",
          [this](const UpsertUserExerciseOverlayRequest& req) {
            return invoke_noexcept_reply<UpsertUserExerciseOverlayReply>(
                [&] { return handle_upsert_user_exercise_overlay(req); });
          });
      !r.has_value()) {
    return r;
  }
  if (auto r = register_handler<SaveEquipmentSetupProfileRequest>(
          "SaveEquipmentSetupProfileRequest",
          [this](const SaveEquipmentSetupProfileRequest& req) {
            return invoke_noexcept_reply<SaveEquipmentSetupProfileReply>(
                [&] { return handle_save_equipment_setup_profile(req); });
          });
      !r.has_value()) {
    return r;
  }
  if (auto r = register_handler<UpsertPinnedNoteRequest>(
          "UpsertPinnedNoteRequest",
          [this](const UpsertPinnedNoteRequest& req) {
            return invoke_noexcept_reply<UpsertPinnedNoteReply>(
                [&] { return handle_upsert_pinned_note(req); });
          });
      !r.has_value()) {
    return r;
  }
  if (auto r = register_handler<DismissPinnedNoteRequest>(
          "DismissPinnedNoteRequest",
          [this](const DismissPinnedNoteRequest& req) {
            return invoke_noexcept_reply<DismissPinnedNoteReply>(
                [&] { return handle_dismiss_pinned_note(req); });
          });
      !r.has_value()) {
    return r;
  }
  return {};
}

SystemResult<void> CatalogProgramSystem::register_program_handlers() {
  if (auto r =
          register_handler<ListProgramsRequest>("ListProgramsRequest",
                                                [this](const ListProgramsRequest& req) {
                                                  return invoke_noexcept_reply<ListProgramsReply>(
                                                      [&] { return handle_list_programs(req); });
                                                });
      !r.has_value()) {
    return r;
  }
  if (auto r = register_handler<GetProgramRequest>("GetProgramRequest",
                                                   [this](const GetProgramRequest& req) {
                                                     return invoke_noexcept_reply<GetProgramReply>(
                                                         [&] { return handle_get_program(req); });
                                                   });
      !r.has_value()) {
    return r;
  }
  if (auto r = register_handler<CreateOrUpdateProgramRequest>(
          "CreateOrUpdateProgramRequest",
          [this](const CreateOrUpdateProgramRequest& req) {
            return invoke_noexcept_reply<CreateOrUpdateProgramReply>(
                [&] { return handle_create_or_update_program(req); });
          });
      !r.has_value()) {
    return r;
  }
  if (auto r =
          register_handler<DeleteProgramRequest>("DeleteProgramRequest",
                                                 [this](const DeleteProgramRequest& req) {
                                                   return invoke_noexcept_reply<DeleteProgramReply>(
                                                       [&] { return handle_delete_program(req); });
                                                 });
      !r.has_value()) {
    return r;
  }
  if (auto r = register_handler<AdvanceMesocyclePhaseRequest>(
          "AdvanceMesocyclePhaseRequest",
          [this](const AdvanceMesocyclePhaseRequest& req) {
            return invoke_noexcept_reply<AdvanceMesocyclePhaseReply>(
                [&] { return handle_advance_mesocycle_phase(req); });
          });
      !r.has_value()) {
    return r;
  }
  if (auto r = register_handler<PreviewProgramBalanceRequest>(
          "PreviewProgramBalanceRequest",
          [this](const PreviewProgramBalanceRequest& req) {
            return invoke_noexcept_reply<PreviewProgramBalanceReply>(
                [&] { return handle_preview_program_balance(req); });
          });
      !r.has_value()) {
    return r;
  }
  return {};
}

SystemResult<void> CatalogProgramSystem::register_all_handlers() {
  if (auto r = register_catalog_handlers(); !r.has_value()) {
    return r;
  }
  return register_program_handlers();
}

SystemResult<void> CatalogProgramSystem::start() {
  try {
    if (bus_ == nullptr) {
      return ws::unexpected_error(SystemErrorCode::InvalidConfig, "bus must not be null",
                                  std::string(kSystemSource));
    }

    {
      std::scoped_lock lock(state_mutex_);
      if (running_) {
        return ws::unexpected_error(SystemErrorCode::InvalidState,
                                    "catalog_program system already running",
                                    std::string(kSystemSource));
      }
      health_ = Health{.status = HealthStatus::Starting, .detail = "starting catalog_program"};
    }

    auto fail_start = [this](SystemError err) -> SystemResult<void> {
      teardown_bus_registrations();
      const std::string detail = err.message.value_or(std::string(to_string(err.code)));
      {
        std::scoped_lock lock(state_mutex_);
        running_ = false;
        health_ = Health{.status = HealthStatus::Failed, .detail = detail};
      }
      return ws::unexpected_error(std::move(err));
    };

    std::optional<MasterCatalogSeeded> seeded_event = std::nullopt;
    if (options_.seed_on_start) {
      auto seed_res = seed_master_catalog();
      if (!seed_res.has_value()) {
        return fail_start(std::move(seed_res.error()));
      }
      seeded_event = std::move(seed_res->event);
    }

    auto endpoint_res = bus_->create_endpoint(ws::EndpointConfig{
        .name = std::string(kSystemSource), .queue_capacity = kCatalogEndpointQueueCapacity});
    if (!endpoint_res.has_value()) {
      return fail_start(SystemError{
          .code = SystemErrorCode::BusError,
          .message = ws::format_bus_error(endpoint_res.error()),
          .source = std::string(kSystemSource),
      });
    }
    endpoint_ = std::move(*endpoint_res);

    if (auto reg_res = register_all_handlers(); !reg_res.has_value()) {
      return fail_start(std::move(reg_res.error()));
    }

    {
      std::scoped_lock lock(state_mutex_);
      running_ = true;
      health_ = Health{.status = HealthStatus::Healthy, .detail = "ready"};
    }

    auto worker_res = endpoint_->start_worker();
    if (!worker_res.has_value()) {
      return fail_start(SystemError{
          .code = SystemErrorCode::BusError,
          .message = ws::format_bus_error(worker_res.error()),
          .source = std::string(kSystemSource),
      });
    }

    if (seeded_event.has_value()) {
      publish_event(std::move(*seeded_event));
    }

    return {};
  } catch (const std::exception& ex) {
    teardown_bus_registrations();
    std::scoped_lock lock(state_mutex_);
    running_ = false;
    health_ = Health{.status = HealthStatus::Failed, .detail = ex.what()};
    return ws::unexpected_error(SystemErrorCode::InternalError, ex.what(),
                                std::string(kSystemSource));
  } catch (...) {
    teardown_bus_registrations();
    std::scoped_lock lock(state_mutex_);
    running_ = false;
    health_ = Health{.status = HealthStatus::Failed, .detail = "unknown startup error"};
    return ws::unexpected_error(SystemErrorCode::InternalError, "unknown startup error",
                                std::string(kSystemSource));
  }
}

SystemResult<void> CatalogProgramSystem::stop() {
  bool was_running = false;
  {
    std::scoped_lock lock(state_mutex_);
    was_running = running_;
    running_ = false;
  }

  teardown_bus_registrations();

  if (was_running) {
    std::scoped_lock lock(state_mutex_);
    health_ = Health{.status = HealthStatus::Stopped, .detail = "stopped"};
  }
  return {};
}

Health CatalogProgramSystem::health() const {
  std::scoped_lock lock(state_mutex_);
  return health_;
}

// =============================================================================
// Request Handlers
// =============================================================================

ListMuscleGroupsReply CatalogProgramSystem::handle_list_muscle_groups(
    const ListMuscleGroupsRequest& /*request*/) {
  auto mg_res = send_persistence_request<persistence::ListMuscleGroupsReply>(
      *bus_, options_.bus_request_timeout_ms, persistence::ListMuscleGroupsRequest{});
  if (!mg_res.has_value()) {
    return make_error_reply<ListMuscleGroupsReply>(
        mg_res.error().code,
        mg_res.error().message.value_or(std::string(to_string(mg_res.error().code))));
  }
  return ListMuscleGroupsReply{
      .ok = true,
      .error_code = CatalogErrorCode::kNone,
      .error_message = {},
      .field_errors = {},
      .muscle_groups = std::move(mg_res->muscle_groups),
  };
}

ListExercisesReply CatalogProgramSystem::handle_list_exercises(
    const ListExercisesRequest& request) {
  if (is_blank(request.user_id)) {
    std::vector<FieldValidationIssue> issues{
        FieldValidationIssue{
            .field_path = "user_id",
            .code = "invalid_argument",
            .message = "user_id must be non-empty",
        },
    };
    publish_validation_failed("ListExercises", request.user_id, CatalogErrorCode::kInvalidArgument,
                              "user_id must be non-empty", issues);
    return make_error_reply<ListExercisesReply>(CatalogErrorCode::kInvalidArgument,
                                                "user_id must be non-empty", std::move(issues));
  }

  // Filtering happens here: it needs the user's overlays as well as the master rows.
  auto master_res = send_persistence_request<persistence::ListMasterExercisesReply>(
      *bus_, options_.bus_request_timeout_ms, persistence::ListMasterExercisesRequest{});
  if (!master_res.has_value()) {
    return make_error_reply<ListExercisesReply>(
        master_res.error().code,
        master_res.error().message.value_or(std::string(to_string(master_res.error().code))));
  }

  auto overlay_res = send_persistence_request<persistence::ListUserExerciseOverlaysReply>(
      *bus_, options_.bus_request_timeout_ms,
      persistence::ListUserExerciseOverlaysRequest{
          .user_id = request.user_id,
          .include_archived = true,
      });
  if (!overlay_res.has_value()) {
    return make_error_reply<ListExercisesReply>(
        overlay_res.error().code,
        overlay_res.error().message.value_or(std::string(to_string(overlay_res.error().code))));
  }

  auto prof_res = send_persistence_request<persistence::ListEquipmentSetupProfilesReply>(
      *bus_, options_.bus_request_timeout_ms,
      persistence::ListEquipmentSetupProfilesRequest{
          .user_id = request.user_id,
          .exercise_ref_id = std::nullopt,
      });
  if (!prof_res.has_value()) {
    return make_error_reply<ListExercisesReply>(
        prof_res.error().code,
        prof_res.error().message.value_or(std::string(to_string(prof_res.error().code))));
  }

  auto notes_res = send_persistence_request<persistence::ListPinnedNotesReply>(
      *bus_, options_.bus_request_timeout_ms,
      persistence::ListPinnedNotesRequest{
          .user_id = request.user_id,
          .exercise_ref_id = std::nullopt,
          .include_dismissed = false,
      });
  if (!notes_res.has_value()) {
    return make_error_reply<ListExercisesReply>(
        notes_res.error().code,
        notes_res.error().message.value_or(std::string(to_string(notes_res.error().code))));
  }

  ListExercisesReply reply{};
  reply.ok = true;
  reply.equipment_profiles = std::move(prof_res->profiles);
  reply.pinned_notes = std::move(notes_res->notes);
  select_exercises(request, master_res->exercises, overlay_res->overlays, reply);
  return reply;
}

AppendMasterExerciseReply CatalogProgramSystem::handle_append_master_exercise(
    const AppendMasterExerciseRequest& request) {
  if (auto valid = core::validate_master_exercise(request.exercise); !valid.has_value()) {
    const CatalogErrorCode code = map_core_error(valid.error().code);
    FieldValidationIssue issue = issue_from_core_error(valid.error());
    std::string msg = issue.message;
    std::vector<FieldValidationIssue> issues{std::move(issue)};
    publish_validation_failed("AppendMasterExercise", {}, code, msg, issues);
    return make_error_reply<AppendMasterExerciseReply>(code, std::move(msg), std::move(issues));
  }

  auto mg_res = send_persistence_request<persistence::ListMuscleGroupsReply>(
      *bus_, options_.bus_request_timeout_ms, persistence::ListMuscleGroupsRequest{});
  if (!mg_res.has_value()) {
    return make_error_reply<AppendMasterExerciseReply>(
        mg_res.error().code,
        mg_res.error().message.value_or(std::string(to_string(mg_res.error().code))));
  }

  const std::set<std::string> valid_muscles = muscle_id_set(mg_res->muscle_groups);
  std::vector<FieldValidationIssue> issues;
  if (!valid_muscles.contains(request.exercise.primary_muscle_group_id)) {
    issues.push_back(FieldValidationIssue{
        .field_path = "master_exercise.primary_muscle_group_id",
        .code = "unknown_muscle_group",
        .message = "primary_muscle_group_id '" + request.exercise.primary_muscle_group_id +
                   "' does not exist",
    });
  }
  for (std::size_t idx = 0; idx < request.exercise.secondary_muscles.size(); ++idx) {
    const auto& sec = request.exercise.secondary_muscles[idx];
    if (!valid_muscles.contains(sec.muscle_group_id)) {
      issues.push_back(FieldValidationIssue{
          .field_path = indexed_field("master_exercise.secondary_muscles", idx, "muscle_group_id"),
          .code = "unknown_muscle_group",
          .message = "secondary muscle_group_id '" + sec.muscle_group_id + "' does not exist",
      });
    }
  }
  if (!issues.empty()) {
    std::string msg = issues.front().message;
    publish_validation_failed("AppendMasterExercise", {}, CatalogErrorCode::kValidationFailed, msg,
                              issues);
    return make_error_reply<AppendMasterExerciseReply>(CatalogErrorCode::kValidationFailed,
                                                       std::move(msg), std::move(issues));
  }

  auto append_res = send_persistence_request<persistence::MasterExerciseReply>(
      *bus_, options_.bus_request_timeout_ms,
      persistence::AppendMasterExerciseRequest{.exercise = request.exercise});
  if (!append_res.has_value()) {
    const CatalogErrorCode code = append_res.error().code;
    std::string msg = append_res.error().message.value_or(std::string(to_string(code)));
    if (code == CatalogErrorCode::kImmutableViolation || code == CatalogErrorCode::kAlreadyExists) {
      std::vector<FieldValidationIssue> imm_issues{
          FieldValidationIssue{
              .field_path = "master_exercise.id",
              .code = std::string(to_string(code)),
              .message = msg,
          },
      };
      publish_validation_failed("AppendMasterExercise", {}, code, msg, imm_issues);
      return make_error_reply<AppendMasterExerciseReply>(code, std::move(msg),
                                                         std::move(imm_issues));
    }
    return make_error_reply<AppendMasterExerciseReply>(code, std::move(msg));
  }

  if (append_res->exercise.has_value()) {
    const auto& appended = *append_res->exercise;
    publish_event(MasterExerciseAppended{
        .exercise_id = appended.id,
        .canonical_name = appended.canonical_name,
        .primary_muscle_group_id = appended.primary_muscle_group_id,
        .is_benchmark_eligible = appended.is_benchmark_eligible,
    });
  }

  return AppendMasterExerciseReply{
      .ok = true,
      .error_code = CatalogErrorCode::kNone,
      .error_message = {},
      .field_errors = {},
      .exercise = std::move(append_res->exercise),
  };
}

UpsertUserExerciseOverlayReply CatalogProgramSystem::handle_upsert_user_exercise_overlay(
    const UpsertUserExerciseOverlayRequest& request) {
  const auto& overlay = request.overlay;
  std::vector<FieldValidationIssue> issues = validate_overlay_basic_fields(overlay);
  if (!issues.empty()) {
    std::string msg = issues.front().message;
    publish_validation_failed("UpsertUserExerciseOverlay", overlay.user_id,
                              CatalogErrorCode::kValidationFailed, msg, issues);
    return make_error_reply<UpsertUserExerciseOverlayReply>(CatalogErrorCode::kValidationFailed,
                                                            std::move(msg), std::move(issues));
  }

  if (overlay.is_custom) {
    auto reused = reused_master_id_issues(*bus_, options_.bus_request_timeout_ms, overlay);
    if (!reused.has_value()) {
      return make_error_reply<UpsertUserExerciseOverlayReply>(
          reused.error().code,
          reused.error().message.value_or(std::string(to_string(reused.error().code))));
    }
    if (!reused->empty()) {
      std::string msg = reused->front().message;
      publish_validation_failed("UpsertUserExerciseOverlay", overlay.user_id,
                                CatalogErrorCode::kValidationFailed, msg, *reused);
      return make_error_reply<UpsertUserExerciseOverlayReply>(CatalogErrorCode::kValidationFailed,
                                                              std::move(msg), std::move(*reused));
    }
  }

  std::string effective_primary_id;
  if (!overlay.is_custom) {
    const std::string master_id = overlay.master_exercise_id.value_or(std::string{});
    auto master_res = send_persistence_request<persistence::MasterExerciseReply>(
        *bus_, options_.bus_request_timeout_ms,
        persistence::GetMasterExerciseRequest{.exercise_id = master_id});
    if (!master_res.has_value()) {
      const CatalogErrorCode code = master_res.error().code;
      std::string msg = master_res.error().message.value_or(std::string(to_string(code)));
      if (code == CatalogErrorCode::kNotFound) {
        std::vector<FieldValidationIssue> ref_issues{
            FieldValidationIssue{
                .field_path = "user_exercise_overlay.master_exercise_id",
                .code = "not_found",
                .message = "master_exercise_id '" + master_id + "' does not exist",
            },
        };
        publish_validation_failed("UpsertUserExerciseOverlay", overlay.user_id, code, msg,
                                  ref_issues);
        return make_error_reply<UpsertUserExerciseOverlayReply>(code, std::move(msg),
                                                                std::move(ref_issues));
      }
      return make_error_reply<UpsertUserExerciseOverlayReply>(code, std::move(msg));
    }
    if (master_res->exercise.has_value()) {
      effective_primary_id = master_res->exercise->primary_muscle_group_id;
    }
  }

  auto muscle_issues = overlay_muscle_issues(*bus_, options_.bus_request_timeout_ms, overlay,
                                             std::move(effective_primary_id));
  if (!muscle_issues.has_value()) {
    return make_error_reply<UpsertUserExerciseOverlayReply>(
        muscle_issues.error().code,
        muscle_issues.error().message.value_or(std::string(to_string(muscle_issues.error().code))));
  }
  if (!muscle_issues->empty()) {
    std::string msg = muscle_issues->front().message;
    publish_validation_failed("UpsertUserExerciseOverlay", overlay.user_id,
                              CatalogErrorCode::kValidationFailed, msg, *muscle_issues);
    return make_error_reply<UpsertUserExerciseOverlayReply>(
        CatalogErrorCode::kValidationFailed, std::move(msg), std::move(*muscle_issues));
  }

  auto save_res = send_persistence_request<persistence::UserExerciseOverlayReply>(
      *bus_, options_.bus_request_timeout_ms,
      persistence::UpsertUserExerciseOverlayRequest{.overlay = overlay});
  if (!save_res.has_value()) {
    return make_error_reply<UpsertUserExerciseOverlayReply>(
        save_res.error().code,
        save_res.error().message.value_or(std::string(to_string(save_res.error().code))));
  }

  if (save_res->overlay.has_value() && !save_res->kept_newer) {
    const auto& saved = *save_res->overlay;
    publish_event(UserOverlayUpdated{
        .user_id = saved.user_id,
        .exercise_ref_id = saved.exercise_ref_id,
        .is_custom = saved.is_custom,
        .is_archived = saved.is_archived,
        .version = saved.version,
    });
  }

  return UpsertUserExerciseOverlayReply{
      .ok = true,
      .error_code = CatalogErrorCode::kNone,
      .error_message = {},
      .field_errors = {},
      .overlay = std::move(save_res->overlay),
      .kept_newer = save_res->kept_newer,
  };
}

SaveEquipmentSetupProfileReply CatalogProgramSystem::handle_save_equipment_setup_profile(
    const SaveEquipmentSetupProfileRequest& request) {
  const auto& profile = request.profile;
  std::vector<FieldValidationIssue> issues;

  if (is_blank(profile.id)) {
    issues.push_back(FieldValidationIssue{
        .field_path = "equipment_setup_profile.id",
        .code = "invalid_field",
        .message = "equipment_setup_profile.id must be non-empty",
    });
  }
  if (is_blank(profile.user_id)) {
    issues.push_back(FieldValidationIssue{
        .field_path = "equipment_setup_profile.user_id",
        .code = "invalid_field",
        .message = "equipment_setup_profile.user_id must be non-empty",
    });
  }
  if (is_blank(profile.exercise_ref_id)) {
    issues.push_back(FieldValidationIssue{
        .field_path = "equipment_setup_profile.exercise_ref_id",
        .code = "invalid_field",
        .message = "equipment_setup_profile.exercise_ref_id must be non-empty",
    });
  }
  if (is_blank(profile.profile_name)) {
    issues.push_back(FieldValidationIssue{
        .field_path = "equipment_setup_profile.profile_name",
        .code = "invalid_field",
        .message = "equipment_setup_profile.profile_name must be non-empty",
    });
  }
  if (!std::isfinite(profile.load_increment_kg) || profile.load_increment_kg <= 0.0 ||
      profile.load_increment_kg > core::kMaxLoadIncrementKg) {
    issues.push_back(FieldValidationIssue{
        .field_path = "equipment_setup_profile.load_increment_kg",
        .code = "invalid_field",
        .message = "equipment_setup_profile.load_increment_kg must be finite, > 0.0 and <= 100.0",
    });
  }
  if (profile.attributes.bench_angle_deg.has_value()) {
    const double angle = *profile.attributes.bench_angle_deg;
    if (!std::isfinite(angle) || angle < kMinBenchAngleDeg || angle > kMaxBenchAngleDeg) {
      issues.push_back(FieldValidationIssue{
          .field_path = "equipment_setup_profile.attributes.bench_angle_deg",
          .code = "invalid_field",
          .message = "bench_angle_deg must be finite and within [-90.0, 90.0]",
      });
    }
  }

  if (!issues.empty()) {
    std::string msg = issues.front().message;
    publish_validation_failed("SaveEquipmentSetupProfile", profile.user_id,
                              CatalogErrorCode::kValidationFailed, msg, issues);
    return make_error_reply<SaveEquipmentSetupProfileReply>(CatalogErrorCode::kValidationFailed,
                                                            std::move(msg), std::move(issues));
  }

  auto known = exercise_is_known(*bus_, options_.bus_request_timeout_ms, profile.user_id,
                                 profile.exercise_ref_id);
  if (!known.has_value()) {
    return make_error_reply<SaveEquipmentSetupProfileReply>(
        known.error().code,
        known.error().message.value_or(std::string(to_string(known.error().code))));
  }
  if (!*known) {
    issues.push_back(unknown_exercise_issue("equipment_setup_profile", profile.exercise_ref_id));
    std::string msg = issues.front().message;
    publish_validation_failed("SaveEquipmentSetupProfile", profile.user_id,
                              CatalogErrorCode::kValidationFailed, msg, issues);
    return make_error_reply<SaveEquipmentSetupProfileReply>(CatalogErrorCode::kValidationFailed,
                                                            std::move(msg), std::move(issues));
  }

  auto save_res = send_persistence_request<persistence::EquipmentSetupProfileReply>(
      *bus_, options_.bus_request_timeout_ms,
      persistence::SaveEquipmentSetupProfileRequest{.profile = profile});
  if (!save_res.has_value()) {
    return make_error_reply<SaveEquipmentSetupProfileReply>(
        save_res.error().code,
        save_res.error().message.value_or(std::string(to_string(save_res.error().code))),
        issues_from_store_error(save_res.error()));
  }

  if (save_res->profile.has_value() && !save_res->kept_newer) {
    const auto& saved = *save_res->profile;
    publish_event(EquipmentProfileSaved{
        .user_id = saved.user_id,
        .profile_id = saved.id,
        .exercise_ref_id = saved.exercise_ref_id,
        .is_default = saved.is_default,
        .version = saved.version,
    });
  }

  return SaveEquipmentSetupProfileReply{
      .ok = true,
      .error_code = CatalogErrorCode::kNone,
      .error_message = {},
      .field_errors = {},
      .profile = std::move(save_res->profile),
      .kept_newer = save_res->kept_newer,
  };
}

UpsertPinnedNoteReply CatalogProgramSystem::handle_upsert_pinned_note(
    const UpsertPinnedNoteRequest& request) {
  core::PinnedNote note = request.note;
  std::vector<FieldValidationIssue> issues;

  if (is_blank(note.id)) {
    issues.push_back(FieldValidationIssue{
        .field_path = "pinned_note.id",
        .code = "invalid_field",
        .message = "pinned_note.id must be non-empty",
    });
  }
  if (is_blank(note.user_id)) {
    issues.push_back(FieldValidationIssue{
        .field_path = "pinned_note.user_id",
        .code = "invalid_field",
        .message = "pinned_note.user_id must be non-empty",
    });
  }
  if (is_blank(note.exercise_ref_id)) {
    issues.push_back(FieldValidationIssue{
        .field_path = "pinned_note.exercise_ref_id",
        .code = "invalid_field",
        .message = "pinned_note.exercise_ref_id must be non-empty",
    });
  }
  if (note.program_id.has_value() && is_blank(*note.program_id)) {
    issues.push_back(FieldValidationIssue{
        .field_path = "pinned_note.program_id",
        .code = "invalid_field",
        .message = "pinned_note.program_id must be non-empty when set",
    });
  }
  if (is_blank(note.content)) {
    issues.push_back(FieldValidationIssue{
        .field_path = "pinned_note.content",
        .code = "invalid_field",
        .message = "pinned_note.content must be non-empty",
    });
  }

  if (!issues.empty()) {
    std::string msg = issues.front().message;
    publish_validation_failed("UpsertPinnedNote", note.user_id, CatalogErrorCode::kValidationFailed,
                              msg, issues);
    return make_error_reply<UpsertPinnedNoteReply>(CatalogErrorCode::kValidationFailed,
                                                   std::move(msg), std::move(issues));
  }

  if (note.status == core::PinnedNoteStatus::kUnspecified) {
    note.status = core::PinnedNoteStatus::kActive;
  }

  auto known =
      exercise_is_known(*bus_, options_.bus_request_timeout_ms, note.user_id, note.exercise_ref_id);
  if (!known.has_value()) {
    return make_error_reply<UpsertPinnedNoteReply>(
        known.error().code,
        known.error().message.value_or(std::string(to_string(known.error().code))));
  }
  if (!*known) {
    issues.push_back(unknown_exercise_issue("pinned_note", note.exercise_ref_id));
    std::string msg = issues.front().message;
    publish_validation_failed("UpsertPinnedNote", note.user_id, CatalogErrorCode::kValidationFailed,
                              msg, issues);
    return make_error_reply<UpsertPinnedNoteReply>(CatalogErrorCode::kValidationFailed,
                                                   std::move(msg), std::move(issues));
  }

  auto save_res = send_persistence_request<persistence::PinnedNoteReply>(
      *bus_, options_.bus_request_timeout_ms,
      persistence::UpsertPinnedNoteRequest{.note = std::move(note)});
  if (!save_res.has_value()) {
    return make_error_reply<UpsertPinnedNoteReply>(
        save_res.error().code,
        save_res.error().message.value_or(std::string(to_string(save_res.error().code))),
        issues_from_store_error(save_res.error()));
  }

  if (save_res->note.has_value() && !save_res->kept_newer) {
    const auto& saved = *save_res->note;
    publish_event(PinnedNoteUpdated{
        .user_id = saved.user_id,
        .note_id = saved.id,
        .exercise_ref_id = saved.exercise_ref_id,
        .status = saved.status,
        .version = saved.version,
    });
  }

  return UpsertPinnedNoteReply{
      .ok = true,
      .error_code = CatalogErrorCode::kNone,
      .error_message = {},
      .field_errors = {},
      .note = std::move(save_res->note),
      .kept_newer = save_res->kept_newer,
  };
}

DismissPinnedNoteReply CatalogProgramSystem::handle_dismiss_pinned_note(
    const DismissPinnedNoteRequest& request) {
  std::vector<FieldValidationIssue> issues;
  if (is_blank(request.user_id)) {
    issues.push_back(FieldValidationIssue{
        .field_path = "user_id",
        .code = "invalid_argument",
        .message = "user_id must be non-empty",
    });
  }
  if (is_blank(request.note_id)) {
    issues.push_back(FieldValidationIssue{
        .field_path = "note_id",
        .code = "invalid_argument",
        .message = "note_id must be non-empty",
    });
  }
  if (!issues.empty()) {
    std::string msg = issues.front().message;
    publish_validation_failed("DismissPinnedNote", request.user_id,
                              CatalogErrorCode::kInvalidArgument, msg, issues);
    return make_error_reply<DismissPinnedNoteReply>(CatalogErrorCode::kInvalidArgument,
                                                    std::move(msg), std::move(issues));
  }

  auto dismiss_res = send_persistence_request<persistence::PinnedNoteReply>(
      *bus_, options_.bus_request_timeout_ms,
      persistence::DismissPinnedNoteRequest{
          .user_id = request.user_id,
          .note_id = request.note_id,
          .updated_at_epoch_ms = request.updated_at_epoch_ms,
      });
  if (!dismiss_res.has_value()) {
    return make_error_reply<DismissPinnedNoteReply>(
        dismiss_res.error().code,
        dismiss_res.error().message.value_or(std::string(to_string(dismiss_res.error().code))));
  }

  if (dismiss_res->note.has_value()) {
    const auto& dismissed = *dismiss_res->note;
    publish_event(PinnedNoteUpdated{
        .user_id = dismissed.user_id,
        .note_id = dismissed.id,
        .exercise_ref_id = dismissed.exercise_ref_id,
        .status = dismissed.status,
        .version = dismissed.version,
    });
  }

  return DismissPinnedNoteReply{
      .ok = true,
      .error_code = CatalogErrorCode::kNone,
      .error_message = {},
      .field_errors = {},
      .note = std::move(dismiss_res->note),
  };
}

ListProgramsReply CatalogProgramSystem::handle_list_programs(const ListProgramsRequest& request) {
  if (is_blank(request.user_id)) {
    std::vector<FieldValidationIssue> issues{
        FieldValidationIssue{
            .field_path = "user_id",
            .code = "invalid_argument",
            .message = "user_id must be non-empty",
        },
    };
    publish_validation_failed("ListPrograms", request.user_id, CatalogErrorCode::kInvalidArgument,
                              "user_id must be non-empty", issues);
    return make_error_reply<ListProgramsReply>(CatalogErrorCode::kInvalidArgument,
                                               "user_id must be non-empty", std::move(issues));
  }

  auto list_res = send_persistence_request<persistence::ListProgramsReply>(
      *bus_, options_.bus_request_timeout_ms,
      persistence::ListProgramsRequest{
          .user_id = request.user_id,
          .include_archived = request.include_archived,
      });
  if (!list_res.has_value()) {
    return make_error_reply<ListProgramsReply>(
        list_res.error().code,
        list_res.error().message.value_or(std::string(to_string(list_res.error().code))));
  }

  return ListProgramsReply{
      .ok = true,
      .error_code = CatalogErrorCode::kNone,
      .error_message = {},
      .field_errors = {},
      .programs = std::move(list_res->programs),
  };
}

GetProgramReply CatalogProgramSystem::handle_get_program(const GetProgramRequest& request) {
  std::vector<FieldValidationIssue> issues;
  if (is_blank(request.user_id)) {
    issues.push_back(FieldValidationIssue{
        .field_path = "user_id",
        .code = "invalid_argument",
        .message = "user_id must be non-empty",
    });
  }
  if (is_blank(request.program_id)) {
    issues.push_back(FieldValidationIssue{
        .field_path = "program_id",
        .code = "invalid_argument",
        .message = "program_id must be non-empty",
    });
  }
  if (!issues.empty()) {
    std::string msg = issues.front().message;
    publish_validation_failed("GetProgram", request.user_id, CatalogErrorCode::kInvalidArgument,
                              msg, issues);
    return make_error_reply<GetProgramReply>(CatalogErrorCode::kInvalidArgument, std::move(msg),
                                             std::move(issues));
  }

  auto get_res =
      send_persistence_request<persistence::ProgramReply>(*bus_, options_.bus_request_timeout_ms,
                                                          persistence::GetProgramRequest{
                                                              .user_id = request.user_id,
                                                              .program_id = request.program_id,
                                                          });
  if (!get_res.has_value()) {
    return make_error_reply<GetProgramReply>(
        get_res.error().code,
        get_res.error().message.value_or(std::string(to_string(get_res.error().code))));
  }
  if (!get_res->program.has_value()) {
    return make_error_reply<GetProgramReply>(CatalogErrorCode::kNotFound, "program not found");
  }

  auto catalog_res =
      load_effective_catalog(*bus_, options_.bus_request_timeout_ms, request.user_id, false);
  if (!catalog_res.has_value()) {
    return make_error_reply<GetProgramReply>(
        catalog_res.error().code,
        catalog_res.error().message.value_or(std::string(to_string(catalog_res.error().code))));
  }

  auto balance_res = compute_balance_for_program(*get_res->program, *catalog_res);
  if (!balance_res.has_value()) {
    FieldValidationIssue issue = issue_from_core_error(balance_res.error());
    std::string msg = issue.message;
    return make_error_reply<GetProgramReply>(CatalogErrorCode::kValidationFailed, std::move(msg),
                                             {std::move(issue)});
  }

  return GetProgramReply{
      .ok = true,
      .error_code = CatalogErrorCode::kNone,
      .error_message = {},
      .field_errors = {},
      .program = std::move(get_res->program),
      .planned_balance = std::move(*balance_res),
      .mesocycles = std::move(get_res->mesocycles),
  };
}

CreateOrUpdateProgramReply CatalogProgramSystem::handle_create_or_update_program(
    const CreateOrUpdateProgramRequest& request) {
  if (is_blank(request.program.user_id)) {
    std::vector<FieldValidationIssue> issues{
        FieldValidationIssue{
            .field_path = "program.user_id",
            .code = "invalid_field",
            .message = "program.user_id must be non-empty",
        },
    };
    publish_validation_failed("CreateOrUpdateProgram", request.program.user_id,
                              CatalogErrorCode::kValidationFailed,
                              "program.user_id must be non-empty", issues);
    return make_error_reply<CreateOrUpdateProgramReply>(CatalogErrorCode::kValidationFailed,
                                                        "program.user_id must be non-empty",
                                                        std::move(issues));
  }

  auto catalog_res =
      load_effective_catalog(*bus_, options_.bus_request_timeout_ms, request.program.user_id, true);
  if (!catalog_res.has_value()) {
    return make_error_reply<CreateOrUpdateProgramReply>(
        catalog_res.error().code,
        catalog_res.error().message.value_or(std::string(to_string(catalog_res.error().code))));
  }

  core::Program resolved_program = request.program;
  resolve_equipment_profiles(resolved_program, *catalog_res);

  if (auto valid = core::validate_program(resolved_program, catalog_res->benchmark_eligibility);
      !valid.has_value()) {
    const CatalogErrorCode code = map_core_error(valid.error().code);
    FieldValidationIssue issue = issue_from_core_error(valid.error());
    std::string msg = issue.message;
    std::vector<FieldValidationIssue> issues{std::move(issue)};
    publish_validation_failed("CreateOrUpdateProgram", resolved_program.user_id, code, msg, issues);
    return make_error_reply<CreateOrUpdateProgramReply>(code, std::move(msg), std::move(issues));
  }

  if (auto ref_issues = validate_program_references(resolved_program, *catalog_res);
      !ref_issues.empty()) {
    std::string msg = ref_issues.front().message;
    publish_validation_failed("CreateOrUpdateProgram", resolved_program.user_id,
                              CatalogErrorCode::kValidationFailed, msg, ref_issues);
    return make_error_reply<CreateOrUpdateProgramReply>(CatalogErrorCode::kValidationFailed,
                                                        std::move(msg), std::move(ref_issues));
  }

  auto balance_res = compute_balance_for_program(resolved_program, *catalog_res);
  if (!balance_res.has_value()) {
    const CatalogErrorCode code = map_core_error(balance_res.error().code);
    FieldValidationIssue issue = issue_from_core_error(balance_res.error());
    std::string msg = issue.message;
    std::vector<FieldValidationIssue> issues{std::move(issue)};
    publish_validation_failed("CreateOrUpdateProgram", resolved_program.user_id, code, msg, issues);
    return make_error_reply<CreateOrUpdateProgramReply>(code, std::move(msg), std::move(issues));
  }

  auto save_res = send_persistence_request<persistence::ProgramReply>(
      *bus_, options_.bus_request_timeout_ms,
      persistence::SaveProgramRequest{.program = std::move(resolved_program)});
  if (!save_res.has_value()) {
    const CatalogErrorCode code = save_res.error().code;
    std::string msg = save_res.error().message.value_or(std::string(to_string(code)));
    std::vector<FieldValidationIssue> issues = issues_from_store_error(save_res.error());
    if (!issues.empty()) {
      publish_validation_failed("CreateOrUpdateProgram", request.program.user_id, code, msg,
                                issues);
    }
    return make_error_reply<CreateOrUpdateProgramReply>(code, std::move(msg), std::move(issues));
  }

  if (save_res->program.has_value()) {
    const auto& saved = *save_res->program;
    publish_event(ProgramUpdated{
        .user_id = saved.user_id,
        .program_id = saved.id,
        .name = saved.name,
        .status = saved.status,
        .split_day_count = saved.split_days.size(),
    });
  }

  return CreateOrUpdateProgramReply{
      .ok = true,
      .error_code = CatalogErrorCode::kNone,
      .error_message = {},
      .field_errors = {},
      .program = std::move(save_res->program),
      .planned_balance = std::move(*balance_res),
      .mesocycles = std::move(save_res->mesocycles),
  };
}

DeleteProgramReply CatalogProgramSystem::handle_delete_program(
    const DeleteProgramRequest& request) {
  std::vector<FieldValidationIssue> issues;
  if (is_blank(request.user_id)) {
    issues.push_back(FieldValidationIssue{
        .field_path = "user_id",
        .code = "invalid_field",
        .message = "user_id must be non-empty",
    });
  }
  if (is_blank(request.program_id)) {
    issues.push_back(FieldValidationIssue{
        .field_path = "program_id",
        .code = "invalid_field",
        .message = "program_id must be non-empty",
    });
  }
  if (request.version < 1) {
    issues.push_back(FieldValidationIssue{
        .field_path = "version",
        .code = "invalid_field",
        .message = "version must be at least 1",
    });
  }
  if (!issues.empty()) {
    std::string msg = issues.front().message;
    publish_validation_failed("DeleteProgram", request.user_id, CatalogErrorCode::kValidationFailed,
                              msg, issues);
    return make_error_reply<DeleteProgramReply>(CatalogErrorCode::kValidationFailed, std::move(msg),
                                                std::move(issues));
  }

  auto del_res = send_persistence_request<persistence::DeleteProgramReply>(
      *bus_, options_.bus_request_timeout_ms,
      persistence::DeleteProgramRequest{
          .user_id = request.user_id,
          .program_id = request.program_id,
          .version = request.version,
      });
  if (!del_res.has_value()) {
    return make_error_reply<DeleteProgramReply>(
        del_res.error().code,
        del_res.error().message.value_or(std::string(to_string(del_res.error().code))));
  }

  publish_event(ProgramDeleted{.user_id = request.user_id, .program_id = request.program_id});

  return DeleteProgramReply{
      .ok = true,
      .error_code = CatalogErrorCode::kNone,
      .error_message = {},
      .field_errors = {},
      .program_id = std::move(del_res->program_id),
  };
}

AdvanceMesocyclePhaseReply CatalogProgramSystem::handle_advance_mesocycle_phase(
    const AdvanceMesocyclePhaseRequest& request) {
  std::vector<FieldValidationIssue> issues;
  if (is_blank(request.user_id)) {
    issues.push_back(FieldValidationIssue{
        .field_path = "user_id",
        .code = "invalid_field",
        .message = "user_id must be non-empty",
    });
  }
  if (is_blank(request.program_id)) {
    issues.push_back(FieldValidationIssue{
        .field_path = "program_id",
        .code = "invalid_field",
        .message = "program_id must be non-empty",
    });
  }
  if (is_blank(request.mesocycle_id)) {
    issues.push_back(FieldValidationIssue{
        .field_path = "mesocycle_id",
        .code = "invalid_field",
        .message = "mesocycle_id must be non-empty",
    });
  }
  if (request.next_phase == core::MesocyclePhase::kUnspecified) {
    issues.push_back(FieldValidationIssue{
        .field_path = "next_phase",
        .code = "invalid_field",
        .message = "next_phase must not be unspecified",
    });
  }
  if (!issues.empty()) {
    std::string msg = issues.front().message;
    publish_validation_failed("AdvanceMesocyclePhase", request.user_id,
                              CatalogErrorCode::kValidationFailed, msg, issues);
    return make_error_reply<AdvanceMesocyclePhaseReply>(CatalogErrorCode::kValidationFailed,
                                                        std::move(msg), std::move(issues));
  }

  auto get_res =
      send_persistence_request<persistence::ProgramReply>(*bus_, options_.bus_request_timeout_ms,
                                                          persistence::GetProgramRequest{
                                                              .user_id = request.user_id,
                                                              .program_id = request.program_id,
                                                          });
  if (!get_res.has_value()) {
    return make_error_reply<AdvanceMesocyclePhaseReply>(
        get_res.error().code,
        get_res.error().message.value_or(std::string(to_string(get_res.error().code))));
  }
  if (!get_res->program.has_value()) {
    return make_error_reply<AdvanceMesocyclePhaseReply>(CatalogErrorCode::kNotFound,
                                                        "program not found");
  }
  const auto& program = *get_res->program;
  if (!program.active_mesocycle.has_value()) {
    std::vector<FieldValidationIssue> meso_issues{
        FieldValidationIssue{
            .field_path = "mesocycle_id",
            .code = "not_found",
            .message = "program has no active mesocycle",
        },
    };
    return make_error_reply<AdvanceMesocyclePhaseReply>(
        CatalogErrorCode::kNotFound, "program has no active mesocycle", std::move(meso_issues));
  }

  const auto& active_meso = *program.active_mesocycle;
  if (active_meso.id != request.mesocycle_id) {
    std::vector<FieldValidationIssue> meso_issues{
        FieldValidationIssue{
            .field_path = "mesocycle_id",
            .code = "not_found",
            .message =
                "mesocycle_id '" + request.mesocycle_id + "' does not match active mesocycle",
        },
    };
    return make_error_reply<AdvanceMesocyclePhaseReply>(
        CatalogErrorCode::kNotFound, "mesocycle_id does not match active mesocycle",
        std::move(meso_issues));
  }

  const core::MesocyclePhase previous_phase = active_meso.current_phase;
  const core::MesocyclePhase expected = expected_next_phase(previous_phase);
  if (request.next_phase != expected) {
    std::string msg = "invalid mesocycle phase transition from '" +
                      std::string(phase_name(previous_phase)) + "' to '" +
                      std::string(phase_name(request.next_phase)) + "' (expected '" +
                      std::string(phase_name(expected)) + "')";
    std::vector<FieldValidationIssue> trans_issues{
        FieldValidationIssue{
            .field_path = "next_phase",
            .code = "invalid_phase_transition",
            .message = msg,
        },
    };
    publish_validation_failed("AdvanceMesocyclePhase", request.user_id,
                              CatalogErrorCode::kValidationFailed, msg, trans_issues);
    return make_error_reply<AdvanceMesocyclePhaseReply>(CatalogErrorCode::kValidationFailed,
                                                        std::move(msg), std::move(trans_issues));
  }

  auto adv_res = send_persistence_request<persistence::MesocycleReply>(
      *bus_, options_.bus_request_timeout_ms,
      persistence::AdvanceMesocyclePhaseRequest{
          .user_id = request.user_id,
          .program_id = request.program_id,
          .mesocycle_id = request.mesocycle_id,
          .next_phase = request.next_phase,
          .updated_at_epoch_ms = request.updated_at_epoch_ms,
      });
  if (!adv_res.has_value()) {
    return make_error_reply<AdvanceMesocyclePhaseReply>(
        adv_res.error().code,
        adv_res.error().message.value_or(std::string(to_string(adv_res.error().code))));
  }

  // On benchmark -> initial this is the new cycle's id.
  publish_event(MesocyclePhaseAdvanced{
      .user_id = request.user_id,
      .program_id = request.program_id,
      .mesocycle_id =
          adv_res->mesocycle.has_value() ? adv_res->mesocycle->id : request.mesocycle_id,
      .previous_phase = previous_phase,
      .next_phase = request.next_phase,
  });

  return AdvanceMesocyclePhaseReply{
      .ok = true,
      .error_code = CatalogErrorCode::kNone,
      .error_message = {},
      .field_errors = {},
      .mesocycle = std::move(adv_res->mesocycle),
      .program_version = adv_res->program_version,
  };
}

PreviewProgramBalanceReply CatalogProgramSystem::handle_preview_program_balance(
    const PreviewProgramBalanceRequest& request) {
  if (is_blank(request.program.user_id)) {
    std::vector<FieldValidationIssue> issues{
        FieldValidationIssue{
            .field_path = "program.user_id",
            .code = "invalid_field",
            .message = "program.user_id must be non-empty",
        },
    };
    publish_validation_failed("PreviewProgramBalance", request.program.user_id,
                              CatalogErrorCode::kValidationFailed,
                              "program.user_id must be non-empty", issues);
    return make_error_reply<PreviewProgramBalanceReply>(CatalogErrorCode::kValidationFailed,
                                                        "program.user_id must be non-empty",
                                                        std::move(issues));
  }

  auto catalog_res =
      load_effective_catalog(*bus_, options_.bus_request_timeout_ms, request.program.user_id, true);
  if (!catalog_res.has_value()) {
    return make_error_reply<PreviewProgramBalanceReply>(
        catalog_res.error().code,
        catalog_res.error().message.value_or(std::string(to_string(catalog_res.error().code))));
  }

  core::Program resolved_program = request.program;
  resolve_equipment_profiles(resolved_program, *catalog_res);

  if (auto valid = core::validate_program(resolved_program, catalog_res->benchmark_eligibility);
      !valid.has_value()) {
    const CatalogErrorCode code = map_core_error(valid.error().code);
    FieldValidationIssue issue = issue_from_core_error(valid.error());
    std::string msg = issue.message;
    std::vector<FieldValidationIssue> issues{std::move(issue)};
    publish_validation_failed("PreviewProgramBalance", resolved_program.user_id, code, msg, issues);
    return make_error_reply<PreviewProgramBalanceReply>(code, std::move(msg), std::move(issues));
  }

  if (auto ref_issues = validate_program_references(resolved_program, *catalog_res);
      !ref_issues.empty()) {
    std::string msg = ref_issues.front().message;
    publish_validation_failed("PreviewProgramBalance", resolved_program.user_id,
                              CatalogErrorCode::kValidationFailed, msg, ref_issues);
    return make_error_reply<PreviewProgramBalanceReply>(CatalogErrorCode::kValidationFailed,
                                                        std::move(msg), std::move(ref_issues));
  }

  auto balance_res = compute_balance_for_program(resolved_program, *catalog_res);
  if (!balance_res.has_value()) {
    const CatalogErrorCode code = map_core_error(balance_res.error().code);
    FieldValidationIssue issue = issue_from_core_error(balance_res.error());
    std::string msg = issue.message;
    std::vector<FieldValidationIssue> issues{std::move(issue)};
    publish_validation_failed("PreviewProgramBalance", resolved_program.user_id, code, msg, issues);
    return make_error_reply<PreviewProgramBalanceReply>(code, std::move(msg), std::move(issues));
  }

  return PreviewProgramBalanceReply{
      .ok = true,
      .error_code = CatalogErrorCode::kNone,
      .error_message = {},
      .field_errors = {},
      .planned_balance = std::move(*balance_res),
  };
}

}  // namespace lift_lab::catalog_program
