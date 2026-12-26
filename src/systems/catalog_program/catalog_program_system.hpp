#ifndef LIFT_LAB_SYSTEMS_CATALOG_PROGRAM_CATALOG_PROGRAM_SYSTEM_HPP_
#define LIFT_LAB_SYSTEMS_CATALOG_PROGRAM_CATALOG_PROGRAM_SYSTEM_HPP_

#include <ws/bus/bus.h>

#include <memory>
#include <mutex>
#include <string>
#include <string_view>
#include <vector>

#include "system/isystem.hpp"
#include "systems/catalog_program/catalog_program_types.hpp"

namespace lift_lab::catalog_program {

class CatalogProgramSystem final : public ISystem {
 public:
  explicit CatalogProgramSystem(std::shared_ptr<ws::Bus> bus, CatalogProgramOptions options = {});
  ~CatalogProgramSystem() override;

  CatalogProgramSystem(const CatalogProgramSystem&) = delete;
  CatalogProgramSystem& operator=(const CatalogProgramSystem&) = delete;
  CatalogProgramSystem(CatalogProgramSystem&&) = delete;
  CatalogProgramSystem& operator=(CatalogProgramSystem&&) = delete;

  [[nodiscard]] std::string_view name() const noexcept override { return "catalog_program"; }
  [[nodiscard]] SystemResult<void> start() override;
  [[nodiscard]] SystemResult<void> stop() override;
  [[nodiscard]] Health health() const override;

  [[nodiscard]] const CatalogProgramOptions& options() const noexcept { return options_; }

 private:
  struct SeedOutcome {
    MasterCatalogSeeded event{};
  };

  template <typename RequestT, typename HandlerT>
  [[nodiscard]] SystemResult<void> register_handler(std::string_view request_name,
                                                    HandlerT&& handler);

  [[nodiscard]] SystemResult<void> register_catalog_handlers();
  [[nodiscard]] SystemResult<void> register_program_handlers();
  [[nodiscard]] SystemResult<void> register_all_handlers();

  [[nodiscard]] SystemResult<SeedOutcome> seed_master_catalog();

  [[nodiscard]] ListMuscleGroupsReply handle_list_muscle_groups(
      const ListMuscleGroupsRequest& request);
  [[nodiscard]] ListExercisesReply handle_list_exercises(const ListExercisesRequest& request);
  [[nodiscard]] AppendMasterExerciseReply handle_append_master_exercise(
      const AppendMasterExerciseRequest& request);
  [[nodiscard]] UpsertUserExerciseOverlayReply handle_upsert_user_exercise_overlay(
      const UpsertUserExerciseOverlayRequest& request);
  [[nodiscard]] SaveEquipmentSetupProfileReply handle_save_equipment_setup_profile(
      const SaveEquipmentSetupProfileRequest& request);
  [[nodiscard]] UpsertPinnedNoteReply handle_upsert_pinned_note(
      const UpsertPinnedNoteRequest& request);
  [[nodiscard]] DismissPinnedNoteReply handle_dismiss_pinned_note(
      const DismissPinnedNoteRequest& request);
  [[nodiscard]] ListProgramsReply handle_list_programs(const ListProgramsRequest& request);
  [[nodiscard]] GetProgramReply handle_get_program(const GetProgramRequest& request);
  [[nodiscard]] CreateOrUpdateProgramReply handle_create_or_update_program(
      const CreateOrUpdateProgramRequest& request);
  [[nodiscard]] DeleteProgramReply handle_delete_program(const DeleteProgramRequest& request);
  [[nodiscard]] AdvanceMesocyclePhaseReply handle_advance_mesocycle_phase(
      const AdvanceMesocyclePhaseRequest& request);
  [[nodiscard]] PreviewProgramBalanceReply handle_preview_program_balance(
      const PreviewProgramBalanceRequest& request);

  void publish_validation_failed(std::string operation, std::string user_id,
                                 CatalogErrorCode error_code, std::string message,
                                 std::vector<FieldValidationIssue> field_errors) const noexcept;

  template <typename EventT>
  void publish_event(EventT&& event) const noexcept;

  void teardown_bus_registrations() noexcept;

  std::shared_ptr<ws::Bus> bus_;
  CatalogProgramOptions options_;

  std::shared_ptr<ws::Endpoint> endpoint_;
  std::vector<ws::RegistrationHandle> registrations_;

  mutable std::mutex state_mutex_;
  bool running_ = false;
  Health health_{.status = HealthStatus::Stopped, .detail = "not started"};
};

}  // namespace lift_lab::catalog_program

#endif  // LIFT_LAB_SYSTEMS_CATALOG_PROGRAM_CATALOG_PROGRAM_SYSTEM_HPP_
