#include <ws/bus/bus.h>
#include <ws/config/config_loader.h>
#include <ws/error/error.h>

#include <catch2/catch_test_macros.hpp>
#include <cstdint>
#include <nlohmann/json.hpp>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

namespace {

enum class DemoErrorCode : std::uint8_t {
  InvalidInput,
  NotFound,
};

[[nodiscard]] constexpr std::string_view to_string(DemoErrorCode code) noexcept {
  switch (code) {
    case DemoErrorCode::InvalidInput:
      return "INVALID_INPUT";
    case DemoErrorCode::NotFound:
      return "NOT_FOUND";
  }
  return "UNKNOWN";
}

struct MetricTickEvent {
  int value = 0;
};

struct ApplySettingCommand {
  std::string key;
  int value = 0;
};

[[nodiscard]] ws::ConfigSchema make_demo_schema() {
  auto schema_res = ws::ConfigSchema::create({
      ws::FieldSpec{
          .key = "server.port",
          .type = ws::ValueType::Int,
          .default_value = 8080,
          .user_whitelisted = false,
          .requires_restart = true,
          .validator = ws::make_validator(
              [](const nlohmann::json& val) {
                const auto port = val.get<std::int64_t>();
                return port >= 1 && port <= 65535;
              },
              "port must be in [1, 65535]"),
      },
      ws::FieldSpec{
          .key = "ui.theme",
          .type = ws::ValueType::String,
          .default_value = "dark",
          .user_whitelisted = true,
          .requires_restart = false,
          .validator = nullptr,
      },
  });
  return std::move(schema_res).value();
}

}  // namespace

TEST_CASE("Promoted ws::error typed Result and formatting", "[base-libs][error]") {
  const ws::Result<int, DemoErrorCode> ok_result = 123;
  REQUIRE(ok_result.has_value());
  CHECK(*ok_result == 123);

  const ws::Result<int, DemoErrorCode> err_result =
      ws::unexpected_error(DemoErrorCode::InvalidInput, "value must be positive", "smoke.validate");
  REQUIRE(!err_result.has_value());
  CHECK(err_result.error().code == DemoErrorCode::InvalidInput);
  CHECK(ws::format_error(err_result.error(), to_string) ==
        "INVALID_INPUT: value must be positive [smoke.validate]");
}

TEST_CASE("Promoted ws::bus event broadcast", "[base-libs][bus]") {
  ws::Bus bus;
  auto consumer =
      bus.create_endpoint(ws::EndpointConfig{.name = "consumer", .queue_capacity = 16}).value();

  std::vector<int> received_events;
  auto sub = bus.subscribe<MetricTickEvent>(consumer,
                                            [&received_events](const MetricTickEvent& evt) {
                                              received_events.push_back(evt.value);
                                            })
                 .value();

  const bool published = bus.publish(MetricTickEvent{.value = 7}).has_value() &&
                         bus.publish(MetricTickEvent{.value = 9}).has_value();
  const auto drained = bus.drain_all();
  const auto stopped = bus.stop_and_drain();

  CHECK(published);
  CHECK(drained.value_or(0) == 2);
  CHECK(received_events == std::vector<int>{7, 9});
  CHECK(stopped.has_value());
}

TEST_CASE("Promoted ws::bus directed command correlation", "[base-libs][bus]") {
  ws::Bus bus;
  auto worker =
      bus.create_endpoint(ws::EndpointConfig{.name = "worker", .queue_capacity = 16}).value();

  ws::CorrelationId received_corr = ws::kNoCorrelationId;
  std::string received_key;
  int received_value = 0;
  auto reg = bus.register_command_handler<ApplySettingCommand>(
                    worker,
                    [&](const ApplySettingCommand& cmd, ws::CorrelationId corr_id) {
                      received_corr = corr_id;
                      received_key = cmd.key;
                      received_value = cmd.value;
                    },
                    "settings")
                 .value();

  const auto sent_corr = bus.send_command(
      ApplySettingCommand{.key = "ui.density", .value = 2},
      ws::CommandOptions{.target = "settings", .correlation_id = ws::kNoCorrelationId});
  const auto drained = bus.drain_all();
  const auto stopped = bus.stop_and_drain();

  REQUIRE(sent_corr.has_value());
  CHECK(*sent_corr != ws::kNoCorrelationId);
  CHECK(drained.value_or(0) == 1);
  CHECK(received_corr == *sent_corr);
  CHECK((received_key == "ui.density" && received_value == 2 && stopped.has_value()));
}

TEST_CASE("Promoted ws::config three-tier load and whitelist enforcement", "[base-libs][config]") {
  const ws::ConfigSchema schema = make_demo_schema();
  const std::optional<nlohmann::json> system_cfg = nlohmann::json{{"server", {{"port", 20600}}}};
  const std::optional<nlohmann::json> user_cfg = nlohmann::json{{"ui", {{"theme", "light"}}}};

  const auto initial = ws::load_from_json(schema, system_cfg, user_cfg);
  REQUIRE(initial.has_value());
  CHECK(initial->get_int("server.port").value_or(-1) == 20600);
  CHECK(initial->get_string("ui.theme").value_or("") == "light");
  CHECK((initial->tier_of("server.port").value_or(ws::ConfigTier::Default) ==
             ws::ConfigTier::System &&
         initial->tier_of("ui.theme").value_or(ws::ConfigTier::Default) == ws::ConfigTier::User));

  const std::optional<nlohmann::json> forbidden_user = nlohmann::json{{"server", {{"port", 9999}}}};
  const auto rejected = ws::load_from_json(schema, system_cfg, forbidden_user);
  CHECK((!rejected.has_value() && rejected.error().code == ws::ConfigErrorCode::NotWhitelisted));
}

TEST_CASE("Promoted ws::config hot-reload diff splits hot and restart fields",
          "[base-libs][config]") {
  const ws::ConfigSchema schema = make_demo_schema();
  const std::optional<nlohmann::json> system_cfg = nlohmann::json{{"server", {{"port", 20600}}}};
  const std::optional<nlohmann::json> user_cfg = nlohmann::json{{"ui", {{"theme", "light"}}}};
  const ws::Config initial = ws::load_from_json(schema, system_cfg, user_cfg).value();

  const std::optional<nlohmann::json> next_system = nlohmann::json{{"server", {{"port", 20601}}}};
  const std::optional<nlohmann::json> next_user = nlohmann::json{{"ui", {{"theme", "system"}}}};
  const auto reload = ws::reload_from_json(initial, schema, next_system, next_user);

  REQUIRE(reload.has_value());
  CHECK((reload->diff.hot_updates.size() == 1 && reload->diff.hot_updates[0].key == "ui.theme"));
  CHECK((reload->diff.restart_required.size() == 1 &&
         reload->diff.restart_required[0].key == "server.port"));
  CHECK(reload->diff.needs_restart());
}
