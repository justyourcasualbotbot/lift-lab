#include "systems/persistence/sqlite_store.hpp"

#include <sqlite3.h>

#include <algorithm>
#include <array>
#include <cctype>
#include <chrono>
#include <cstdint>
#include <exception>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <lift_core/validators.hpp>
#include <limits>
#include <nlohmann/json.hpp>
#include <optional>
#include <string>
#include <string_view>
#include <system_error>
#include <tuple>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <variant>
#include <vector>

namespace lift_lab::persistence {

namespace {

constexpr std::string_view kErrorSource = "persistence";
constexpr int kBusyTimeoutMs = 5000;

[[nodiscard]] core::TimestampMs current_epoch_ms() noexcept {
  const auto now = std::chrono::system_clock::now();
  return std::chrono::duration_cast<std::chrono::milliseconds>(now.time_since_epoch()).count();
}

[[nodiscard]] PersistenceErrorCode map_sqlite_error(int rc, int extended_rc,
                                                    std::string_view message) noexcept {
  if (rc == SQLITE_OK || rc == SQLITE_DONE || rc == SQLITE_ROW) {
    return PersistenceErrorCode::kNone;
  }
  if (extended_rc == SQLITE_CONSTRAINT_TRIGGER &&
      message.find("append-only") != std::string_view::npos) {
    return PersistenceErrorCode::kImmutableViolation;
  }
  if (extended_rc == SQLITE_CONSTRAINT_PRIMARYKEY || extended_rc == SQLITE_CONSTRAINT_UNIQUE) {
    return PersistenceErrorCode::kAlreadyExists;
  }
  if (rc == SQLITE_CONSTRAINT) {
    return PersistenceErrorCode::kConstraintViolation;
  }
  if (rc == SQLITE_CANTOPEN || rc == SQLITE_IOERR || rc == SQLITE_FULL || rc == SQLITE_READONLY) {
    return PersistenceErrorCode::kIoError;
  }
  return PersistenceErrorCode::kDatabaseError;
}

[[nodiscard]] PersistenceError make_sqlite_error(sqlite3* db, int rc, std::string_view context) {
  const int extended_rc = db != nullptr ? sqlite3_extended_errcode(db) : rc;
  const char* raw_msg = db != nullptr ? sqlite3_errmsg(db) : sqlite3_errstr(rc);
  const std::string detail = raw_msg != nullptr ? std::string(raw_msg) : std::string("unknown");
  const PersistenceErrorCode code = map_sqlite_error(rc, extended_rc, detail);
  return PersistenceError{
      .code = code,
      .message = std::string(context) + ": " + detail,
      .source = std::string(kErrorSource),
  };
}

template <typename ReplyT>
[[nodiscard]] ReplyT make_error_reply(PersistenceErrorCode code, std::string message) {
  ReplyT reply{};
  reply.ok = false;
  reply.error_code = code;
  reply.error_message = std::move(message);
  return reply;
}

template <typename ReplyT>
[[nodiscard]] ReplyT make_error_reply(const PersistenceError& err) {
  return make_error_reply<ReplyT>(err.code, err.message.value_or(std::string(to_string(err.code))));
}

template <typename ReplyT>
[[nodiscard]] ReplyT make_field_error_reply(std::string field_path, std::string field_code,
                                            std::string message) {
  auto reply =
      make_error_reply<ReplyT>(PersistenceErrorCode::kValidationFailed, std::move(message));
  reply.error_field_path = std::move(field_path);
  reply.error_field_code = std::move(field_code);
  return reply;
}

// LWW ordering of user-owned rows: greater (version, updated_at) is newer.
template <typename RowT>
[[nodiscard]] bool is_newer_than(const RowT& stored, const RowT& incoming) noexcept {
  return std::tie(stored.version, stored.updated_at_epoch_ms) >
         std::tie(incoming.version, incoming.updated_at_epoch_ms);
}

// Random (version 4) UUID from SQLite's OS-seeded generator.
[[nodiscard]] std::string make_uuid_v4() {
  std::array<unsigned char, 16> bytes{};
  sqlite3_randomness(static_cast<int>(bytes.size()), bytes.data());
  bytes[6] = static_cast<unsigned char>((bytes[6] & 0x0FU) | 0x40U);
  bytes[8] = static_cast<unsigned char>((bytes[8] & 0x3FU) | 0x80U);

  constexpr std::string_view kHex = "0123456789abcdef";
  std::string out;
  out.reserve(36);
  for (std::size_t i = 0; i < bytes.size(); ++i) {
    if (i == 4 || i == 6 || i == 8 || i == 10) {
      out.push_back('-');
    }
    out.push_back(kHex[bytes[i] >> 4U]);
    out.push_back(kHex[bytes[i] & 0x0FU]);
  }
  return out;
}

class StatementGuard {
 public:
  StatementGuard() = default;
  explicit StatementGuard(sqlite3_stmt* stmt) noexcept : stmt_(stmt) {}
  ~StatementGuard() { reset(); }

  StatementGuard(const StatementGuard&) = delete;
  StatementGuard& operator=(const StatementGuard&) = delete;

  StatementGuard(StatementGuard&& other) noexcept : stmt_(other.stmt_) { other.stmt_ = nullptr; }
  StatementGuard& operator=(StatementGuard&& other) noexcept {
    if (this != &other) {
      reset();
      stmt_ = other.stmt_;
      other.stmt_ = nullptr;
    }
    return *this;
  }

  void reset(sqlite3_stmt* next = nullptr) noexcept {
    if (stmt_ != nullptr) {
      sqlite3_finalize(stmt_);
    }
    stmt_ = next;
  }

  [[nodiscard]] sqlite3_stmt* get() const noexcept { return stmt_; }

 private:
  sqlite3_stmt* stmt_ = nullptr;
};

[[nodiscard]] PersistenceResult<StatementGuard> prepare_stmt(sqlite3* db, std::string_view sql) {
  sqlite3_stmt* raw_stmt = nullptr;
  const int rc =
      sqlite3_prepare_v2(db, sql.data(), static_cast<int>(sql.size()), &raw_stmt, nullptr);
  if (rc != SQLITE_OK) {
    return ws::unexpected_error(make_sqlite_error(db, rc, "sqlite3_prepare_v2 failed"));
  }
  return StatementGuard(raw_stmt);
}

[[nodiscard]] PersistenceResult<void> exec_raw(sqlite3* db, const std::string& sql) {
  char* err_msg = nullptr;
  const int rc = sqlite3_exec(db, sql.c_str(), nullptr, nullptr, &err_msg);
  if (rc != SQLITE_OK) {
    const int ext_rc = sqlite3_extended_errcode(db);
    std::string detail;
    if (err_msg != nullptr) {
      detail = err_msg;
      sqlite3_free(err_msg);
    } else {
      detail = sqlite3_errmsg(db);
    }
    return ws::unexpected_error(map_sqlite_error(rc, ext_rc, detail),
                                "sqlite3_exec failed: " + detail, std::string(kErrorSource));
  }
  return {};
}

class TransactionGuard {
 public:
  explicit TransactionGuard(sqlite3* db) noexcept : db_(db) {}
  ~TransactionGuard() {
    if (active_ && db_ != nullptr) {
      [[maybe_unused]] const auto rolled_back = exec_raw(db_, "ROLLBACK;");
    }
  }

  TransactionGuard(const TransactionGuard&) = delete;
  TransactionGuard& operator=(const TransactionGuard&) = delete;

  [[nodiscard]] PersistenceResult<void> begin() { return begin_with("BEGIN IMMEDIATE;"); }

  // Deferred transaction: one consistent snapshot across several reads.
  [[nodiscard]] PersistenceResult<void> begin_read() { return begin_with("BEGIN;"); }

  [[nodiscard]] PersistenceResult<void> commit() {
    if (!active_) {
      return {};
    }
    auto res = exec_raw(db_, "COMMIT;");
    if (res.has_value()) {
      active_ = false;
    }
    return res;
  }

 private:
  [[nodiscard]] PersistenceResult<void> begin_with(const std::string& sql) {
    auto res = exec_raw(db_, sql);
    if (res.has_value()) {
      active_ = true;
    }
    return res;
  }

  sqlite3* db_ = nullptr;
  bool active_ = false;
};

[[nodiscard]] PersistenceResult<void> step_done(sqlite3* db, sqlite3_stmt* stmt,
                                                std::string_view context) {
  const int rc = sqlite3_step(stmt);
  if (rc != SQLITE_DONE) {
    return ws::unexpected_error(make_sqlite_error(db, rc, context));
  }
  return {};
}

class StmtBinder {
 public:
  StmtBinder(sqlite3* db, sqlite3_stmt* stmt, bool reset_first = false) noexcept
      : db_(db), stmt_(stmt) {
    if (reset_first && stmt_ != nullptr) {
      sqlite3_reset(stmt_);
      sqlite3_clear_bindings(stmt_);
    }
  }

  StmtBinder& text(std::string_view value) {
    if (!err_.has_value()) {
      record(sqlite3_bind_text(stmt_, next_idx_++, value.data(), static_cast<int>(value.size()),
                               SQLITE_TRANSIENT),
             "sqlite3_bind_text failed");
    }
    return *this;
  }

  StmtBinder& opt_text(const std::optional<std::string>& value) {
    if (!value.has_value()) {
      return bind_null();
    }
    return text(*value);
  }

  StmtBinder& i32(std::int32_t value) {
    if (!err_.has_value()) {
      record(sqlite3_bind_int(stmt_, next_idx_++, value), "sqlite3_bind_int failed");
    }
    return *this;
  }

  StmtBinder& opt_i32(const std::optional<std::int32_t>& value) {
    if (!value.has_value()) {
      return bind_null();
    }
    return i32(*value);
  }

  StmtBinder& i64(std::int64_t value) {
    if (!err_.has_value()) {
      record(sqlite3_bind_int64(stmt_, next_idx_++, value), "sqlite3_bind_int64 failed");
    }
    return *this;
  }

  StmtBinder& opt_i64(const std::optional<std::int64_t>& value) {
    if (!value.has_value()) {
      return bind_null();
    }
    return i64(*value);
  }

  StmtBinder& f64(double value) {
    if (!err_.has_value()) {
      record(sqlite3_bind_double(stmt_, next_idx_++, value), "sqlite3_bind_double failed");
    }
    return *this;
  }

  StmtBinder& opt_f64(const std::optional<double>& value) {
    if (!value.has_value()) {
      return bind_null();
    }
    return f64(*value);
  }

  StmtBinder& boolean(bool value) { return i32(value ? 1 : 0); }

  StmtBinder& opt_bool(const std::optional<bool>& value) {
    if (!value.has_value()) {
      return bind_null();
    }
    return boolean(*value);
  }

  [[nodiscard]] PersistenceResult<void> status() const {
    if (err_.has_value()) {
      return ws::unexpected_error(*err_);
    }
    return {};
  }

  [[nodiscard]] PersistenceResult<void> finish_step(std::string_view context) const {
    if (err_.has_value()) {
      return ws::unexpected_error(*err_);
    }
    return step_done(db_, stmt_, context);
  }

 private:
  StmtBinder& bind_null() {
    if (!err_.has_value()) {
      record(sqlite3_bind_null(stmt_, next_idx_++), "sqlite3_bind_null failed");
    }
    return *this;
  }

  void record(int rc, std::string_view context) {
    if (rc != SQLITE_OK) {
      err_ = make_sqlite_error(db_, rc, context);
    }
  }

  sqlite3* db_ = nullptr;
  sqlite3_stmt* stmt_ = nullptr;
  int next_idx_ = 1;
  std::optional<PersistenceError> err_ = std::nullopt;
};

[[nodiscard]] std::string_view col_text_view(sqlite3_stmt* stmt, int col) noexcept {
  const auto* raw = sqlite3_column_text(stmt, col);
  if (raw == nullptr) {
    return {};
  }
  const int bytes = sqlite3_column_bytes(stmt, col);
  return {reinterpret_cast<const char*>(raw), static_cast<std::size_t>(bytes)};
}

[[nodiscard]] std::string col_text(sqlite3_stmt* stmt, int col) {
  return std::string(col_text_view(stmt, col));
}

[[nodiscard]] std::optional<std::string> col_optional_text(sqlite3_stmt* stmt, int col) {
  if (sqlite3_column_type(stmt, col) == SQLITE_NULL) {
    return std::nullopt;
  }
  return col_text(stmt, col);
}

[[nodiscard]] std::int32_t col_int(sqlite3_stmt* stmt, int col) noexcept {
  return static_cast<std::int32_t>(sqlite3_column_int(stmt, col));
}

[[nodiscard]] std::optional<std::int32_t> col_optional_int(sqlite3_stmt* stmt, int col) noexcept {
  if (sqlite3_column_type(stmt, col) == SQLITE_NULL) {
    return std::nullopt;
  }
  return col_int(stmt, col);
}

[[nodiscard]] std::int64_t col_int64(sqlite3_stmt* stmt, int col) noexcept {
  return static_cast<std::int64_t>(sqlite3_column_int64(stmt, col));
}

[[nodiscard]] std::optional<std::int64_t> col_optional_int64(sqlite3_stmt* stmt, int col) noexcept {
  if (sqlite3_column_type(stmt, col) == SQLITE_NULL) {
    return std::nullopt;
  }
  return col_int64(stmt, col);
}

[[nodiscard]] double col_double(sqlite3_stmt* stmt, int col) noexcept {
  return sqlite3_column_double(stmt, col);
}

[[nodiscard]] std::optional<double> col_optional_double(sqlite3_stmt* stmt, int col) noexcept {
  if (sqlite3_column_type(stmt, col) == SQLITE_NULL) {
    return std::nullopt;
  }
  return col_double(stmt, col);
}

[[nodiscard]] std::optional<bool> col_optional_bool(sqlite3_stmt* stmt, int col) noexcept {
  if (sqlite3_column_type(stmt, col) == SQLITE_NULL) {
    return std::nullopt;
  }
  return sqlite3_column_int(stmt, col) != 0;
}

template <typename EnumT>
[[nodiscard]] constexpr std::int32_t enum_to_int(EnumT value) noexcept {
  return static_cast<std::int32_t>(value);
}

template <typename EnumT>
[[nodiscard]] constexpr EnumT int_to_enum(std::int32_t value) noexcept {
  return static_cast<EnumT>(value);
}

[[nodiscard]] bool is_valid_migration_filename(std::string_view filename) noexcept {
  if (filename.size() < 10 || !filename.ends_with(".sql")) {
    return false;
  }
  for (std::size_t i = 0; i < 4; ++i) {
    if (std::isdigit(static_cast<unsigned char>(filename[i])) == 0) {
      return false;
    }
  }
  return filename[4] == '_';
}

[[nodiscard]] bool is_safe_pragma_identifier(std::string_view name) noexcept {
  if (name.empty()) {
    return false;
  }
  return std::ranges::all_of(name, [](char ch) {
    const auto uch = static_cast<unsigned char>(ch);
    return std::isalnum(uch) != 0 || ch == '_';
  });
}

// PRAGMA journal_mode reports failure by returning the unchanged mode, not an error.
[[nodiscard]] PersistenceResult<void> require_wal_mode(sqlite3* db) {
  auto stmt = prepare_stmt(db, "PRAGMA journal_mode;");
  if (!stmt.has_value()) {
    return ws::unexpected_error(std::move(stmt.error()));
  }
  const int rc = sqlite3_step(stmt->get());
  if (rc != SQLITE_ROW) {
    return ws::unexpected_error(make_sqlite_error(db, rc, "reading journal_mode failed"));
  }
  const auto* raw = sqlite3_column_text(stmt->get(), 0);
  const std::string mode = raw != nullptr ? reinterpret_cast<const char*>(raw) : "";
  if (mode != "wal") {
    return ws::unexpected_error(PersistenceErrorCode::kIoError,
                                "sqlite journal_mode is '" + mode + "', WAL mode is required",
                                std::string(kErrorSource));
  }
  return {};
}

[[nodiscard]] std::string escape_like_pattern(std::string_view raw) {
  std::string out;
  out.reserve(raw.size() + 2);
  out.push_back('%');
  for (const char ch : raw) {
    if (ch == '%' || ch == '_' || ch == '\\') {
      out.push_back('\\');
    }
    out.push_back(static_cast<char>(std::tolower(static_cast<unsigned char>(ch))));
  }
  out.push_back('%');
  return out;
}

[[nodiscard]] bool master_exercise_immutable_fields_equal(const core::MasterExercise& lhs,
                                                          const core::MasterExercise& rhs) {
  return lhs.id == rhs.id && lhs.canonical_name == rhs.canonical_name &&
         lhs.movement_pattern == rhs.movement_pattern &&
         lhs.equipment_category == rhs.equipment_category &&
         lhs.primary_muscle_group_id == rhs.primary_muscle_group_id &&
         lhs.secondary_muscles == rhs.secondary_muscles &&
         lhs.is_benchmark_eligible == rhs.is_benchmark_eligible &&
         lhs.biomechanical_profile == rhs.biomechanical_profile;
}

[[nodiscard]] PersistenceResult<std::size_t> count_table_rows(sqlite3* db,
                                                              std::string_view table_sql) {
  auto count_stmt = prepare_stmt(db, table_sql);
  if (!count_stmt.has_value()) {
    return ws::unexpected_error(std::move(count_stmt.error()));
  }
  const int rc = sqlite3_step(count_stmt->get());
  if (rc != SQLITE_ROW) {
    return ws::unexpected_error(make_sqlite_error(db, rc, "counting rows failed"));
  }
  return static_cast<std::size_t>(col_int64(count_stmt->get(), 0));
}

// =============================================================================
// Lossless JSON serializers & deserializers
// =============================================================================

[[nodiscard]] nlohmann::json to_json(const core::SecondaryMuscleWeight& item) {
  return nlohmann::json{
      {"muscle_group_id", item.muscle_group_id},
      {"volume_weight", item.volume_weight},
  };
}

[[nodiscard]] nlohmann::json to_json(const std::vector<core::SecondaryMuscleWeight>& items) {
  nlohmann::json arr = nlohmann::json::array();
  for (const auto& item : items) {
    arr.push_back(to_json(item));
  }
  return arr;
}

[[nodiscard]] PersistenceResult<std::vector<core::SecondaryMuscleWeight>>
parse_secondary_muscles_json(std::string_view raw) {
  try {
    const auto parsed = nlohmann::json::parse(raw);
    if (!parsed.is_array()) {
      return ws::unexpected_error(PersistenceErrorCode::kDatabaseError,
                                  "secondary_muscles_json must be a JSON array",
                                  std::string(kErrorSource));
    }
    std::vector<core::SecondaryMuscleWeight> out;
    out.reserve(parsed.size());
    for (const auto& entry : parsed) {
      out.push_back(core::SecondaryMuscleWeight{
          .muscle_group_id = entry.at("muscle_group_id").get<std::string>(),
          .volume_weight = entry.at("volume_weight").get<double>(),
      });
    }
    return out;
  } catch (const std::exception& ex) {
    return ws::unexpected_error(PersistenceErrorCode::kDatabaseError,
                                std::string("failed to parse secondary_muscles_json: ") + ex.what(),
                                std::string(kErrorSource));
  }
}

[[nodiscard]] nlohmann::json to_json(const core::EquipmentSetupAttributes& attrs) {
  nlohmann::json obj = nlohmann::json::object();
  if (attrs.bench_angle_deg.has_value()) {
    obj["bench_angle_deg"] = *attrs.bench_angle_deg;
  }
  if (attrs.j_hook_height.has_value()) {
    obj["j_hook_height"] = *attrs.j_hook_height;
  }
  if (attrs.safety_pin_slot.has_value()) {
    obj["safety_pin_slot"] = *attrs.safety_pin_slot;
  }
  if (attrs.cable_pulley_height.has_value()) {
    obj["cable_pulley_height"] = *attrs.cable_pulley_height;
  }
  if (attrs.seat_slot.has_value()) {
    obj["seat_slot"] = *attrs.seat_slot;
  }
  if (attrs.attachment.has_value()) {
    obj["attachment"] = *attrs.attachment;
  }
  if (attrs.grip_width.has_value()) {
    obj["grip_width"] = *attrs.grip_width;
  }
  nlohmann::json kv = nlohmann::json::object();
  for (const auto& [key, val] : attrs.custom_kv) {
    kv[key] = val;
  }
  obj["custom_kv"] = std::move(kv);
  return obj;
}

[[nodiscard]] PersistenceResult<core::EquipmentSetupAttributes> parse_equipment_attributes_json(
    const nlohmann::json& obj) {
  try {
    if (!obj.is_object()) {
      return ws::unexpected_error(PersistenceErrorCode::kDatabaseError,
                                  "equipment attributes must be a JSON object",
                                  std::string(kErrorSource));
    }
    core::EquipmentSetupAttributes attrs{};
    auto read_opt_str = [&obj](const char* key) -> std::optional<std::string> {
      if (obj.contains(key) && !obj.at(key).is_null()) {
        return obj.at(key).get<std::string>();
      }
      return std::nullopt;
    };
    if (obj.contains("bench_angle_deg") && !obj.at("bench_angle_deg").is_null()) {
      attrs.bench_angle_deg = obj.at("bench_angle_deg").get<double>();
    }
    attrs.j_hook_height = read_opt_str("j_hook_height");
    attrs.safety_pin_slot = read_opt_str("safety_pin_slot");
    attrs.cable_pulley_height = read_opt_str("cable_pulley_height");
    attrs.seat_slot = read_opt_str("seat_slot");
    attrs.attachment = read_opt_str("attachment");
    attrs.grip_width = read_opt_str("grip_width");
    if (obj.contains("custom_kv") && obj.at("custom_kv").is_object()) {
      for (const auto& [key, val] : obj.at("custom_kv").items()) {
        attrs.custom_kv.emplace(key, val.get<std::string>());
      }
    }
    return attrs;
  } catch (const std::exception& ex) {
    return ws::unexpected_error(PersistenceErrorCode::kDatabaseError,
                                std::string("failed to parse equipment attributes: ") + ex.what(),
                                std::string(kErrorSource));
  }
}

[[nodiscard]] nlohmann::json to_json(const core::EquipmentSetupProfile& profile) {
  return nlohmann::json{
      {"id", profile.id},
      {"user_id", profile.user_id},
      {"exercise_ref_id", profile.exercise_ref_id},
      {"profile_name", profile.profile_name},
      {"is_default", profile.is_default},
      {"attributes", to_json(profile.attributes)},
      {"load_increment_kg", profile.load_increment_kg},
      {"updated_at_epoch_ms", profile.updated_at_epoch_ms},
      {"version", profile.version},
  };
}

[[nodiscard]] PersistenceResult<core::EquipmentSetupProfile> parse_equipment_profile_json(
    std::string_view raw) {
  try {
    const auto obj = nlohmann::json::parse(raw);
    auto attrs_res = parse_equipment_attributes_json(obj.at("attributes"));
    if (!attrs_res.has_value()) {
      return ws::unexpected_error(std::move(attrs_res.error()));
    }
    return core::EquipmentSetupProfile{
        .id = obj.at("id").get<std::string>(),
        .user_id = obj.at("user_id").get<std::string>(),
        .exercise_ref_id = obj.at("exercise_ref_id").get<std::string>(),
        .profile_name = obj.at("profile_name").get<std::string>(),
        .is_default = obj.at("is_default").get<bool>(),
        .attributes = std::move(*attrs_res),
        .load_increment_kg = obj.at("load_increment_kg").get<double>(),
        .updated_at_epoch_ms = obj.at("updated_at_epoch_ms").get<core::TimestampMs>(),
        .version = obj.at("version").get<std::int64_t>(),
    };
  } catch (const std::exception& ex) {
    return ws::unexpected_error(
        PersistenceErrorCode::kDatabaseError,
        std::string("failed to parse equipment_profile_snapshot_json: ") + ex.what(),
        std::string(kErrorSource));
  }
}

[[nodiscard]] nlohmann::json to_json(const core::PlannedWarmupSet& warmup) {
  nlohmann::json obj{
      {"sets", warmup.sets},
      {"reps", warmup.reps},
      {"weight_unit", enum_to_int(warmup.weight_unit)},
  };
  obj["weight_kg"] =
      warmup.weight_kg.has_value() ? nlohmann::json(*warmup.weight_kg) : nlohmann::json(nullptr);
  return obj;
}

[[nodiscard]] PersistenceResult<std::vector<core::PlannedWarmupSet>> parse_planned_warmups_json(
    std::string_view raw) {
  try {
    const auto parsed = nlohmann::json::parse(raw);
    if (!parsed.is_array()) {
      return ws::unexpected_error(PersistenceErrorCode::kDatabaseError,
                                  "planned_warmups_json must be a JSON array",
                                  std::string(kErrorSource));
    }
    std::vector<core::PlannedWarmupSet> out;
    out.reserve(parsed.size());
    for (const auto& entry : parsed) {
      core::PlannedWarmupSet item{
          .sets = entry.at("sets").get<std::int32_t>(),
          .reps = entry.at("reps").get<std::int32_t>(),
          .weight_kg = std::nullopt,
          .weight_unit = int_to_enum<core::WeightUnit>(entry.at("weight_unit").get<std::int32_t>()),
      };
      if (entry.contains("weight_kg") && !entry.at("weight_kg").is_null()) {
        item.weight_kg = entry.at("weight_kg").get<double>();
      }
      out.push_back(item);
    }
    return out;
  } catch (const std::exception& ex) {
    return ws::unexpected_error(PersistenceErrorCode::kDatabaseError,
                                std::string("failed to parse planned_warmups_json: ") + ex.what(),
                                std::string(kErrorSource));
  }
}

[[nodiscard]] PersistenceResult<std::vector<std::string>> parse_string_array_json(
    std::string_view raw, std::string_view field_name) {
  if (raw == "[]") {
    return std::vector<std::string>{};
  }
  try {
    const auto parsed = nlohmann::json::parse(raw);
    if (!parsed.is_array()) {
      return ws::unexpected_error(PersistenceErrorCode::kDatabaseError,
                                  std::string(field_name) + " must be a JSON array",
                                  std::string(kErrorSource));
    }
    std::vector<std::string> out;
    out.reserve(parsed.size());
    for (const auto& entry : parsed) {
      out.push_back(entry.get<std::string>());
    }
    return out;
  } catch (const std::exception& ex) {
    return ws::unexpected_error(
        PersistenceErrorCode::kDatabaseError,
        "failed to parse " + std::string(field_name) + ": " + std::string(ex.what()),
        std::string(kErrorSource));
  }
}

[[nodiscard]] nlohmann::json to_json(const core::PrescribedSetTarget& target) {
  return nlohmann::json{
      {"target_weight_kg", target.target_weight_kg},
      {"target_reps", target.target_reps},
      {"target_rir", target.target_rir.has_value() ? nlohmann::json(*target.target_rir)
                                                   : nlohmann::json(nullptr)},
      {"policy_version", target.policy_version},
  };
}

[[nodiscard]] nlohmann::json to_json(const core::FollowupClusterTarget& target) {
  return nlohmann::json{
      {"next_cluster_type", enum_to_int(target.next_cluster_type)},
      {"target_weight_kg", target.target_weight_kg},
      {"target_reps", target.target_reps},
  };
}

[[nodiscard]] nlohmann::json to_json(const core::SetClusterEntry& cluster) {
  nlohmann::json obj{
      {"cluster_index", cluster.cluster_index},
      {"cluster_type", enum_to_int(cluster.cluster_type)},
      {"weight_kg", cluster.weight_kg},
      {"weight_unit", enum_to_int(cluster.weight_unit)},
      {"reps_completed", cluster.reps_completed},
  };
  if (cluster.rir.has_value()) {
    obj["rir"] = *cluster.rir;
  }
  if (cluster.failure_rep_marker.has_value()) {
    obj["failure_rep_marker"] = *cluster.failure_rep_marker;
  }
  if (cluster.predicted_failure_rep.has_value()) {
    obj["predicted_failure_rep"] = *cluster.predicted_failure_rep;
  }
  if (cluster.followup_target.has_value()) {
    obj["followup_target"] = to_json(*cluster.followup_target);
  }
  if (cluster.intra_cluster_rest_sec.has_value()) {
    obj["intra_cluster_rest_sec"] = *cluster.intra_cluster_rest_sec;
  }
  return obj;
}

[[nodiscard]] nlohmann::json to_json(const std::vector<core::SetClusterEntry>& clusters) {
  nlohmann::json arr = nlohmann::json::array();
  for (const auto& cluster : clusters) {
    arr.push_back(to_json(cluster));
  }
  return arr;
}

[[nodiscard]] nlohmann::json to_json(const core::MuscleGroup& mg) {
  return nlohmann::json{
      {"id", mg.id},
      {"name", mg.name},
      {"region", enum_to_int(mg.region)},
      {"default_recovery_hours", mg.default_recovery_hours},
      {"default_min_freq_per_week", mg.default_min_freq_per_week},
      {"default_max_freq_per_week", mg.default_max_freq_per_week},
  };
}

[[nodiscard]] nlohmann::json to_json(const core::MasterExercise& ex) {
  return nlohmann::json{
      {"id", ex.id},
      {"canonical_name", ex.canonical_name},
      {"movement_pattern", enum_to_int(ex.movement_pattern)},
      {"equipment_category", enum_to_int(ex.equipment_category)},
      {"primary_muscle_group_id", ex.primary_muscle_group_id},
      {"secondary_muscles", to_json(ex.secondary_muscles)},
      {"is_benchmark_eligible", ex.is_benchmark_eligible},
      {"biomechanical_profile", ex.biomechanical_profile},
      {"created_at_epoch_ms", ex.created_at_epoch_ms},
  };
}

[[nodiscard]] nlohmann::json to_json(const core::UserExerciseOverlay& ov) {
  return nlohmann::json{
      {"exercise_ref_id", ov.exercise_ref_id},
      {"user_id", ov.user_id},
      {"master_exercise_id", ov.master_exercise_id.has_value()
                                 ? nlohmann::json(*ov.master_exercise_id)
                                 : nlohmann::json(nullptr)},
      {"is_custom", ov.is_custom},
      {"custom_name",
       ov.custom_name.has_value() ? nlohmann::json(*ov.custom_name) : nlohmann::json(nullptr)},
      {"custom_primary_muscle_id", ov.custom_primary_muscle_id.has_value()
                                       ? nlohmann::json(*ov.custom_primary_muscle_id)
                                       : nlohmann::json(nullptr)},
      {"custom_secondary_muscles", to_json(ov.custom_secondary_muscles)},
      {"is_benchmark_eligible_override", ov.is_benchmark_eligible_override.has_value()
                                             ? nlohmann::json(*ov.is_benchmark_eligible_override)
                                             : nlohmann::json(nullptr)},
      {"is_archived", ov.is_archived},
      {"updated_at_epoch_ms", ov.updated_at_epoch_ms},
      {"version", ov.version},
  };
}

[[nodiscard]] nlohmann::json to_json(const core::PinnedNote& note) {
  return nlohmann::json{
      {"id", note.id},
      {"user_id", note.user_id},
      {"exercise_ref_id", note.exercise_ref_id},
      {"program_id",
       note.program_id.has_value() ? nlohmann::json(*note.program_id) : nlohmann::json(nullptr)},
      {"content", note.content},
      {"status", enum_to_int(note.status)},
      {"updated_at_epoch_ms", note.updated_at_epoch_ms},
      {"version", note.version},
  };
}

[[nodiscard]] nlohmann::json to_json(const core::Mesocycle& meso) {
  return nlohmann::json{
      {"id", meso.id},
      {"program_id", meso.program_id},
      {"user_id", meso.user_id},
      {"cycle_number", meso.cycle_number},
      {"current_phase", enum_to_int(meso.current_phase)},
      {"phase_week_plan",
       {
           {"initial_weeks", meso.phase_week_plan.initial_weeks},
           {"intense_weeks", meso.phase_week_plan.intense_weeks},
           {"deload_weeks", meso.phase_week_plan.deload_weeks},
           {"benchmark_weeks", meso.phase_week_plan.benchmark_weeks},
       }},
      {"start_date_epoch_ms", meso.start_date_epoch_ms},
      {"end_date_epoch_ms", meso.end_date_epoch_ms.has_value()
                                ? nlohmann::json(*meso.end_date_epoch_ms)
                                : nlohmann::json(nullptr)},
      {"benchmark_discontinuous", meso.benchmark_discontinuous},
  };
}

[[nodiscard]] nlohmann::json to_json(const core::ProgramExerciseSlot& slot) {
  nlohmann::json warmups = nlohmann::json::array();
  for (const auto& w : slot.planned_warmups) {
    warmups.push_back(to_json(w));
  }
  nlohmann::json rep_spec = nlohmann::json::object();
  if (slot.target_rep_spec.has_rep_range()) {
    const auto& rr = std::get<core::RepRange>(slot.target_rep_spec.spec);
    rep_spec["rep_range"] = {{"min_reps", rr.min_reps}, {"max_reps", rr.max_reps}};
  } else if (slot.target_rep_spec.has_total_rep_pool()) {
    rep_spec["total_rep_pool"] = std::get<std::int32_t>(slot.target_rep_spec.spec);
  }
  return nlohmann::json{
      {"id", slot.id},
      {"split_day_id", slot.split_day_id},
      {"order_index", slot.order_index},
      {"exercise_ref_id", slot.exercise_ref_id},
      {"equipment_profile_id", slot.equipment_profile_id.has_value()
                                   ? nlohmann::json(*slot.equipment_profile_id)
                                   : nlohmann::json(nullptr)},
      {"structural_type", enum_to_int(slot.structural_type)},
      {"superset_group_id", slot.superset_group_id.has_value()
                                ? nlohmann::json(*slot.superset_group_id)
                                : nlohmann::json(nullptr)},
      {"is_benchmark", slot.is_benchmark},
      {"planned_warmups", std::move(warmups)},
      {"target_sets", slot.target_sets},
      {"target_rep_spec", std::move(rep_spec)},
      {"starting_weight_kg", slot.starting_weight_kg.has_value()
                                 ? nlohmann::json(*slot.starting_weight_kg)
                                 : nlohmann::json(nullptr)},
      {"weight_unit", enum_to_int(slot.weight_unit)},
      {"default_intensifier", enum_to_int(slot.default_intensifier)},
      {"program_comments", slot.program_comments},
  };
}

[[nodiscard]] nlohmann::json to_json(const core::Program& program) {
  nlohmann::json split_days = nlohmann::json::array();
  for (const auto& day : program.split_days) {
    nlohmann::json slots = nlohmann::json::array();
    for (const auto& slot : day.slots) {
      slots.push_back(to_json(slot));
    }
    split_days.push_back(nlohmann::json{
        {"id", day.id},
        {"program_id", day.program_id},
        {"day_index", day.day_index},
        {"name", day.name},
        {"target_muscle_group_ids", day.target_muscle_group_ids},
        {"slots", std::move(slots)},
    });
  }
  return nlohmann::json{
      {"id", program.id},
      {"user_id", program.user_id},
      {"name", program.name},
      {"goal", program.goal},
      {"status", enum_to_int(program.status)},
      {"history_window_x", program.history_window_x},
      {"created_at_epoch_ms", program.created_at_epoch_ms},
      {"updated_at_epoch_ms", program.updated_at_epoch_ms},
      {"version", program.version},
      {"split_days", std::move(split_days)},
      {"active_mesocycle", program.active_mesocycle.has_value() ? to_json(*program.active_mesocycle)
                                                                : nlohmann::json(nullptr)},
  };
}

[[nodiscard]] nlohmann::json to_json(const core::SessionLogNote& note) {
  return nlohmann::json{
      {"id", note.id},
      {"user_id", note.user_id},
      {"session_id", note.session_id},
      {"performed_exercise_id", note.performed_exercise_id.has_value()
                                    ? nlohmann::json(*note.performed_exercise_id)
                                    : nlohmann::json(nullptr)},
      {"content", note.content},
      {"created_at_epoch_ms", note.created_at_epoch_ms},
  };
}

[[nodiscard]] nlohmann::json to_json(const core::PerformedSet& set) {
  return nlohmann::json{
      {"id", set.id},
      {"performed_exercise_id", set.performed_exercise_id},
      {"set_index", set.set_index},
      {"set_kind", enum_to_int(set.set_kind)},
      {"rest_before_sec", set.rest_before_sec.has_value() ? nlohmann::json(*set.rest_before_sec)
                                                          : nlohmann::json(nullptr)},
      {"set_duration_sec", set.set_duration_sec.has_value() ? nlohmann::json(*set.set_duration_sec)
                                                            : nlohmann::json(nullptr)},
      {"avg_rep_time_sec", set.avg_rep_time_sec.has_value() ? nlohmann::json(*set.avg_rep_time_sec)
                                                            : nlohmann::json(nullptr)},
      {"prescribed_target_snapshot", set.prescribed_target_snapshot.has_value()
                                         ? to_json(*set.prescribed_target_snapshot)
                                         : nlohmann::json(nullptr)},
      {"clusters", to_json(set.clusters)},
  };
}

[[nodiscard]] nlohmann::json to_json(const core::PerformedExercise& ex) {
  nlohmann::json sets = nlohmann::json::array();
  for (const auto& s : ex.sets) {
    sets.push_back(to_json(s));
  }
  return nlohmann::json{
      {"id", ex.id},
      {"session_id", ex.session_id},
      {"program_slot_id", ex.program_slot_id.has_value() ? nlohmann::json(*ex.program_slot_id)
                                                         : nlohmann::json(nullptr)},
      {"planned_exercise_ref_id", ex.planned_exercise_ref_id},
      {"actual_exercise_ref_id", ex.actual_exercise_ref_id},
      {"swap_reason",
       ex.swap_reason.has_value() ? nlohmann::json(*ex.swap_reason) : nlohmann::json(nullptr)},
      {"superset_group_id", ex.superset_group_id.has_value() ? nlohmann::json(*ex.superset_group_id)
                                                             : nlohmann::json(nullptr)},
      {"execution_order", ex.execution_order},
      {"structural_type", enum_to_int(ex.structural_type)},
      {"equipment_profile_snapshot", ex.equipment_profile_snapshot.has_value()
                                         ? to_json(*ex.equipment_profile_snapshot)
                                         : nlohmann::json(nullptr)},
      {"rep_target_established", ex.rep_target_established.has_value()
                                     ? nlohmann::json(*ex.rep_target_established)
                                     : nlohmann::json(nullptr)},
      {"total_rep_pool_target", ex.total_rep_pool_target.has_value()
                                    ? nlohmann::json(*ex.total_rep_pool_target)
                                    : nlohmann::json(nullptr)},
      {"timer_enabled", ex.timer_enabled},
      {"joint_flag", ex.joint_flag.has_value() ? nlohmann::json(enum_to_int(*ex.joint_flag))
                                               : nlohmann::json(nullptr)},
      {"stimulus_rating", ex.stimulus_rating.has_value()
                              ? nlohmann::json(enum_to_int(*ex.stimulus_rating))
                              : nlohmann::json(nullptr)},
      {"sets", std::move(sets)},
  };
}

[[nodiscard]] nlohmann::json to_json(const core::WorkoutSession& session) {
  nlohmann::json exercises = nlohmann::json::array();
  for (const auto& ex : session.exercises) {
    exercises.push_back(to_json(ex));
  }
  nlohmann::json notes = nlohmann::json::array();
  for (const auto& n : session.notes) {
    notes.push_back(to_json(n));
  }
  return nlohmann::json{
      {"id", session.id},
      {"user_id", session.user_id},
      {"mesocycle_id", session.mesocycle_id},
      {"split_day_id", session.split_day_id},
      {"phase_tag", enum_to_int(session.phase_tag)},
      {"started_at_epoch_ms", session.started_at_epoch_ms},
      {"completed_at_epoch_ms", session.completed_at_epoch_ms.has_value()
                                    ? nlohmann::json(*session.completed_at_epoch_ms)
                                    : nlohmann::json(nullptr)},
      {"device_id", session.device_id},
      {"sync_status", enum_to_int(session.sync_status)},
      {"readiness_tag", session.readiness_tag.has_value()
                            ? nlohmann::json(enum_to_int(*session.readiness_tag))
                            : nlohmann::json(nullptr)},
      {"context_tags", session.context_tags},
      {"exercises", std::move(exercises)},
      {"notes", std::move(notes)},
  };
}

// =============================================================================
// Row decoders & statement helpers
// =============================================================================

[[nodiscard]] PersistenceResult<core::MasterExercise> decode_master_exercise_row(
    sqlite3_stmt* stmt) {
  auto sec_res = parse_secondary_muscles_json(col_text(stmt, 5));
  if (!sec_res.has_value()) {
    return ws::unexpected_error(std::move(sec_res.error()));
  }
  return core::MasterExercise{
      .id = col_text(stmt, 0),
      .canonical_name = col_text(stmt, 1),
      .movement_pattern = int_to_enum<core::MovementPattern>(col_int(stmt, 2)),
      .equipment_category = int_to_enum<core::EquipmentCategory>(col_int(stmt, 3)),
      .primary_muscle_group_id = col_text(stmt, 4),
      .secondary_muscles = std::move(*sec_res),
      .is_benchmark_eligible = col_int(stmt, 6) != 0,
      .biomechanical_profile = col_text(stmt, 7),
      .created_at_epoch_ms = col_int64(stmt, 8),
  };
}

[[nodiscard]] PersistenceResult<core::UserExerciseOverlay> decode_overlay_row(sqlite3_stmt* stmt) {
  auto sec_res = parse_secondary_muscles_json(col_text(stmt, 6));
  if (!sec_res.has_value()) {
    return ws::unexpected_error(std::move(sec_res.error()));
  }
  return core::UserExerciseOverlay{
      .exercise_ref_id = col_text(stmt, 1),
      .user_id = col_text(stmt, 0),
      .master_exercise_id = col_optional_text(stmt, 2),
      .is_custom = col_int(stmt, 3) != 0,
      .custom_name = col_optional_text(stmt, 4),
      .custom_primary_muscle_id = col_optional_text(stmt, 5),
      .custom_secondary_muscles = std::move(*sec_res),
      .is_benchmark_eligible_override = col_optional_bool(stmt, 7),
      .is_archived = col_int(stmt, 8) != 0,
      .updated_at_epoch_ms = col_int64(stmt, 9),
      .version = col_int64(stmt, 10),
  };
}

[[nodiscard]] PersistenceResult<core::EquipmentSetupProfile> decode_equipment_profile_row(
    sqlite3_stmt* stmt) {
  try {
    const auto parsed_attrs = nlohmann::json::parse(col_text(stmt, 5));
    auto attrs_res = parse_equipment_attributes_json(parsed_attrs);
    if (!attrs_res.has_value()) {
      return ws::unexpected_error(std::move(attrs_res.error()));
    }
    return core::EquipmentSetupProfile{
        .id = col_text(stmt, 1),
        .user_id = col_text(stmt, 0),
        .exercise_ref_id = col_text(stmt, 2),
        .profile_name = col_text(stmt, 3),
        .is_default = col_int(stmt, 4) != 0,
        .attributes = std::move(*attrs_res),
        .load_increment_kg = col_double(stmt, 6),
        .updated_at_epoch_ms = col_int64(stmt, 7),
        .version = col_int64(stmt, 8),
    };
  } catch (const std::exception& ex) {
    return ws::unexpected_error(PersistenceErrorCode::kDatabaseError,
                                std::string("failed to parse attributes_json: ") + ex.what(),
                                std::string(kErrorSource));
  }
}

[[nodiscard]] core::PinnedNote decode_pinned_note_row(sqlite3_stmt* stmt) {
  return core::PinnedNote{
      .id = col_text(stmt, 1),
      .user_id = col_text(stmt, 0),
      .exercise_ref_id = col_text(stmt, 2),
      .program_id = col_optional_text(stmt, 3),
      .content = col_text(stmt, 4),
      .status = int_to_enum<core::PinnedNoteStatus>(col_int(stmt, 5)),
      .updated_at_epoch_ms = col_int64(stmt, 6),
      .version = col_int64(stmt, 7),
  };
}

[[nodiscard]] core::Mesocycle decode_mesocycle_row(sqlite3_stmt* stmt) {
  return core::Mesocycle{
      .id = col_text(stmt, 1),
      .program_id = col_text(stmt, 2),
      .user_id = col_text(stmt, 0),
      .cycle_number = col_int(stmt, 3),
      .current_phase = int_to_enum<core::MesocyclePhase>(col_int(stmt, 4)),
      .phase_week_plan =
          core::PhaseWeekPlan{
              .initial_weeks = col_int(stmt, 5),
              .intense_weeks = col_int(stmt, 6),
              .deload_weeks = col_int(stmt, 7),
              .benchmark_weeks = col_int(stmt, 8),
          },
      .start_date_epoch_ms = col_int64(stmt, 9),
      .end_date_epoch_ms = col_optional_int64(stmt, 10),
      .benchmark_discontinuous = col_int(stmt, 11) != 0,
  };
}

[[nodiscard]] PersistenceResult<core::ProgramExerciseSlot> decode_slot_row(sqlite3_stmt* stmt) {
  auto warmups_res = parse_planned_warmups_json(col_text(stmt, 9));
  if (!warmups_res.has_value()) {
    return ws::unexpected_error(std::move(warmups_res.error()));
  }

  core::TargetRepSpec rep_spec{};
  const std::int32_t rep_spec_kind = col_int(stmt, 11);
  if (rep_spec_kind == 1) {
    rep_spec = core::TargetRepSpec::from_rep_range(col_int(stmt, 12), col_int(stmt, 13));
  } else if (rep_spec_kind == 2) {
    rep_spec = core::TargetRepSpec::from_total_rep_pool(col_int(stmt, 14));
  }

  return core::ProgramExerciseSlot{
      .id = col_text(stmt, 1),
      .split_day_id = col_text(stmt, 2),
      .order_index = col_int(stmt, 3),
      .exercise_ref_id = col_text(stmt, 4),
      .equipment_profile_id = col_optional_text(stmt, 5),
      .structural_type = int_to_enum<core::ExerciseStructuralType>(col_int(stmt, 6)),
      .superset_group_id = col_optional_text(stmt, 7),
      .is_benchmark = col_int(stmt, 8) != 0,
      .planned_warmups = std::move(*warmups_res),
      .target_sets = col_int(stmt, 10),
      .target_rep_spec = rep_spec,
      .starting_weight_kg = col_optional_double(stmt, 15),
      .weight_unit = int_to_enum<core::WeightUnit>(col_int(stmt, 16)),
      .default_intensifier = int_to_enum<core::IntensifierType>(col_int(stmt, 17)),
      .program_comments = col_text(stmt, 18),
  };
}

// Columns of the ledger row decoders below, in the order they read them.
constexpr std::string_view kSessionColumns =
    "user_id, id, mesocycle_id, split_day_id, phase_tag, started_at_epoch_ms,"
    " completed_at_epoch_ms, device_id, sync_status, readiness_tag, context_tags_json";
constexpr std::string_view kPerformedExerciseColumns =
    "pe.id, pe.session_id, pe.program_slot_id, pe.planned_exercise_ref_id,"
    " pe.actual_exercise_ref_id, pe.swap_reason, pe.superset_group_id, pe.execution_order,"
    " pe.structural_type, pe.equipment_profile_snapshot_json, pe.rep_target_established,"
    " pe.total_rep_pool_target, pe.timer_enabled, pe.joint_flag, pe.stimulus_rating";
constexpr int kPerformedExerciseColumnCount = 15;
constexpr std::string_view kSetAndClusterColumns =
    "ps.id, ps.performed_exercise_id, ps.set_index, ps.set_kind, ps.rest_before_sec,"
    " ps.set_duration_sec, ps.avg_rep_time_sec, ps.prescribed_target_weight_kg,"
    " ps.prescribed_target_reps, ps.prescribed_target_rir, ps.prescribed_policy_version,"
    " pc.cluster_index, pc.cluster_type, pc.weight_kg, pc.weight_unit, pc.reps_completed, pc.rir,"
    " pc.failure_rep_marker, pc.predicted_failure_rep, pc.followup_next_cluster_type,"
    " pc.followup_target_weight_kg, pc.followup_target_reps, pc.intra_cluster_rest_sec";
constexpr std::string_view kSessionNoteColumns =
    "sn.user_id, sn.id, sn.session_id, sn.performed_exercise_id, sn.content,"
    " sn.created_at_epoch_ms";
constexpr std::string_view kAdjustmentColumns =
    "user_id, id, mesocycle_id, planned_split_day_id, occurred_date, kind, resolution_mode,"
    " replaced_muscle_group_id, substitute_muscle_group_id, reason,"
    " apply_to_future_proposal_flag, created_at_epoch_ms";

template <typename... Parts>
[[nodiscard]] std::string sql_of(Parts... parts) {
  std::string sql;
  (sql.append(parts), ...);
  return sql;
}

template <typename EnumT>
[[nodiscard]] std::optional<EnumT> col_optional_enum(sqlite3_stmt* stmt, int col) noexcept {
  const auto raw = col_optional_int(stmt, col);
  return raw.has_value() ? std::optional<EnumT>(int_to_enum<EnumT>(*raw)) : std::nullopt;
}

[[nodiscard]] PersistenceResult<core::WorkoutSession> decode_session_row(sqlite3_stmt* stmt) {
  auto tags_res = parse_string_array_json(col_text_view(stmt, 10), "context_tags_json");
  if (!tags_res.has_value()) {
    return ws::unexpected_error(std::move(tags_res.error()));
  }
  return core::WorkoutSession{
      .id = col_text(stmt, 1),
      .user_id = col_text(stmt, 0),
      .mesocycle_id = col_text(stmt, 2),
      .split_day_id = col_text(stmt, 3),
      .phase_tag = int_to_enum<core::MesocyclePhase>(col_int(stmt, 4)),
      .started_at_epoch_ms = col_int64(stmt, 5),
      .completed_at_epoch_ms = col_optional_int64(stmt, 6),
      .device_id = col_text(stmt, 7),
      .sync_status = int_to_enum<core::SessionSyncStatus>(col_int(stmt, 8)),
      .readiness_tag = col_optional_enum<core::ReadinessTag>(stmt, 9),
      .context_tags = std::move(*tags_res),
      .exercises = {},
      .notes = {},
  };
}

[[nodiscard]] PersistenceResult<core::PerformedExercise> decode_performed_exercise_row(
    sqlite3_stmt* stmt) {
  std::optional<core::EquipmentSetupProfile> equip_snap = std::nullopt;
  if (const auto snap_str = col_optional_text(stmt, 9); snap_str.has_value()) {
    auto parsed = parse_equipment_profile_json(*snap_str);
    if (!parsed.has_value()) {
      return ws::unexpected_error(std::move(parsed.error()));
    }
    equip_snap = std::move(*parsed);
  }
  return core::PerformedExercise{
      .id = col_text(stmt, 0),
      .session_id = col_text(stmt, 1),
      .program_slot_id = col_optional_text(stmt, 2),
      .planned_exercise_ref_id = col_text(stmt, 3),
      .actual_exercise_ref_id = col_text(stmt, 4),
      .swap_reason = col_optional_text(stmt, 5),
      .superset_group_id = col_optional_text(stmt, 6),
      .execution_order = col_int(stmt, 7),
      .structural_type = int_to_enum<core::ExerciseStructuralType>(col_int(stmt, 8)),
      .equipment_profile_snapshot = std::move(equip_snap),
      .rep_target_established = col_optional_int(stmt, 10),
      .total_rep_pool_target = col_optional_int(stmt, 11),
      .timer_enabled = col_int(stmt, 12) != 0,
      .joint_flag = col_optional_enum<core::JointFlag>(stmt, 13),
      .stimulus_rating = col_optional_enum<core::StimulusRating>(stmt, 14),
      .sets = {},
  };
}

// The set part of a kSetAndClusterColumns row.
[[nodiscard]] core::PerformedSet decode_performed_set_row(sqlite3_stmt* stmt) {
  std::optional<core::PrescribedSetTarget> prescribed = std::nullopt;
  if (const auto presc_weight = col_optional_double(stmt, 7); presc_weight.has_value()) {
    prescribed = core::PrescribedSetTarget{
        .target_weight_kg = *presc_weight,
        .target_reps = col_int(stmt, 8),
        .target_rir = col_optional_double(stmt, 9),
        .policy_version = col_text(stmt, 10),
    };
  }
  return core::PerformedSet{
      .id = col_text(stmt, 0),
      .performed_exercise_id = col_text(stmt, 1),
      .set_index = col_int(stmt, 2),
      .set_kind = int_to_enum<core::SetKind>(col_int(stmt, 3)),
      .rest_before_sec = col_optional_int(stmt, 4),
      .set_duration_sec = col_optional_int(stmt, 5),
      .avg_rep_time_sec = col_optional_double(stmt, 6),
      .prescribed_target_snapshot = std::move(prescribed),
      .clusters = {},
  };
}

// Appends the cluster part of a kSetAndClusterColumns row, if the set has one.
void append_cluster_row(sqlite3_stmt* stmt, core::PerformedSet& set) {
  if (sqlite3_column_type(stmt, 11) == SQLITE_NULL) {
    return;
  }
  std::optional<core::FollowupClusterTarget> followup = std::nullopt;
  if (const auto ft_type = col_optional_int(stmt, 19); ft_type.has_value()) {
    followup = core::FollowupClusterTarget{
        .next_cluster_type = int_to_enum<core::SetClusterType>(*ft_type),
        .target_weight_kg = col_double(stmt, 20),
        .target_reps = col_int(stmt, 21),
    };
  }
  set.clusters.push_back(core::SetClusterEntry{
      .cluster_index = col_int(stmt, 11),
      .cluster_type = int_to_enum<core::SetClusterType>(col_int(stmt, 12)),
      .weight_kg = col_double(stmt, 13),
      .weight_unit = int_to_enum<core::WeightUnit>(col_int(stmt, 14)),
      .reps_completed = col_int(stmt, 15),
      .rir = col_optional_double(stmt, 16),
      .failure_rep_marker = col_optional_int(stmt, 17),
      .predicted_failure_rep = col_optional_int(stmt, 18),
      .followup_target = followup,
      .intra_cluster_rest_sec = col_optional_int(stmt, 22),
  });
}

[[nodiscard]] core::SessionLogNote decode_session_note_row(sqlite3_stmt* stmt) {
  return core::SessionLogNote{
      .id = col_text(stmt, 1),
      .user_id = col_text(stmt, 0),
      .session_id = col_text(stmt, 2),
      .performed_exercise_id = col_optional_text(stmt, 3),
      .content = col_text(stmt, 4),
      .created_at_epoch_ms = col_int64(stmt, 5),
  };
}

[[nodiscard]] core::ScheduleAdjustment decode_adjustment_row(sqlite3_stmt* stmt) {
  return core::ScheduleAdjustment{
      .id = col_text(stmt, 1),
      .user_id = col_text(stmt, 0),
      .mesocycle_id = col_text(stmt, 2),
      .planned_split_day_id = col_text(stmt, 3),
      .occurred_date = col_text(stmt, 4),
      .kind = int_to_enum<core::ScheduleAdjustmentKind>(col_int(stmt, 5)),
      .resolution_mode = int_to_enum<core::ScheduleResolutionMode>(col_int(stmt, 6)),
      .replaced_muscle_group_id = col_optional_text(stmt, 7),
      .substitute_muscle_group_id = col_optional_text(stmt, 8),
      .reason = col_optional_text(stmt, 9),
      .apply_to_future_proposal_flag = col_int(stmt, 10) != 0,
      .created_at_epoch_ms = col_int64(stmt, 11),
  };
}

[[nodiscard]] PersistenceResult<void> insert_master_exercise_stmt(
    sqlite3* db, sqlite3_stmt* stmt, const core::MasterExercise& exercise) {
  const std::string secondary_json = to_json(exercise.secondary_muscles).dump();
  return StmtBinder(db, stmt, true)
      .text(exercise.id)
      .text(exercise.canonical_name)
      .i32(enum_to_int(exercise.movement_pattern))
      .i32(enum_to_int(exercise.equipment_category))
      .text(exercise.primary_muscle_group_id)
      .text(secondary_json)
      .boolean(exercise.is_benchmark_eligible)
      .text(exercise.biomechanical_profile)
      .i64(exercise.created_at_epoch_ms)
      .finish_step("insert master_exercise failed");
}

[[nodiscard]] PersistenceResult<std::unordered_set<std::string>> load_applied_migrations(
    sqlite3* db) {
  auto stmt_res = prepare_stmt(db, "SELECT version FROM schema_migrations ORDER BY version ASC;");
  if (!stmt_res.has_value()) {
    return ws::unexpected_error(std::move(stmt_res.error()));
  }
  std::unordered_set<std::string> applied;
  int rc = SQLITE_OK;
  while ((rc = sqlite3_step(stmt_res->get())) == SQLITE_ROW) {
    applied.insert(col_text(stmt_res->get(), 0));
  }
  if (rc != SQLITE_DONE) {
    return ws::unexpected_error(make_sqlite_error(db, rc, "reading schema_migrations failed"));
  }
  return applied;
}

[[nodiscard]] PersistenceResult<std::vector<std::filesystem::path>> discover_migration_files(
    const std::filesystem::path& migrations_dir) {
  std::error_code ec;
  if (!std::filesystem::exists(migrations_dir, ec) ||
      !std::filesystem::is_directory(migrations_dir, ec)) {
    return ws::unexpected_error(PersistenceErrorCode::kIoError,
                                "migrations directory does not exist: " + migrations_dir.string(),
                                std::string(kErrorSource));
  }

  const auto unreadable = [&migrations_dir, &ec]() {
    return ws::unexpected_error(
        PersistenceErrorCode::kIoError,
        "failed to read migrations directory " + migrations_dir.string() + ": " + ec.message(),
        std::string(kErrorSource));
  };
  std::vector<std::filesystem::path> files;
  std::filesystem::directory_iterator entry(migrations_dir, ec);
  if (ec) {
    return unreadable();
  }
  while (entry != std::filesystem::directory_iterator{}) {
    const bool is_file = entry->is_regular_file(ec);
    if (ec) {
      return unreadable();
    }
    if (is_file && is_valid_migration_filename(entry->path().filename().string())) {
      files.push_back(entry->path());
    }
    entry.increment(ec);
    if (ec) {
      return unreadable();
    }
  }
  std::ranges::sort(files, [](const auto& lhs, const auto& rhs) {
    return lhs.filename().string() < rhs.filename().string();
  });
  return files;
}

[[nodiscard]] PersistenceResult<AppliedMigrationRecord> apply_single_migration(
    sqlite3* db, sqlite3_stmt* record_stmt, const std::filesystem::path& file_path) {
  std::ifstream in(file_path, std::ios::in | std::ios::binary);
  if (!in.is_open()) {
    return ws::unexpected_error(PersistenceErrorCode::kIoError,
                                "failed to open migration file: " + file_path.string(),
                                std::string(kErrorSource));
  }
  const std::string sql_contents((std::istreambuf_iterator<char>(in)),
                                 std::istreambuf_iterator<char>());
  if (in.bad()) {
    return ws::unexpected_error(PersistenceErrorCode::kIoError,
                                "failed to read migration file: " + file_path.string(),
                                std::string(kErrorSource));
  }

  const std::string version = file_path.stem().string();
  const core::TimestampMs applied_at = current_epoch_ms();

  TransactionGuard tx(db);
  if (auto beg = tx.begin(); !beg.has_value()) {
    return ws::unexpected_error(std::move(beg.error()));
  }
  if (auto exec_res = exec_raw(db, sql_contents); !exec_res.has_value()) {
    return ws::unexpected_error(std::move(exec_res.error()));
  }
  if (auto rec = StmtBinder(db, record_stmt, true)
                     .text(version)
                     .i64(applied_at)
                     .finish_step("insert schema_migrations failed");
      !rec.has_value()) {
    return ws::unexpected_error(std::move(rec.error()));
  }
  if (auto com = tx.commit(); !com.has_value()) {
    return ws::unexpected_error(std::move(com.error()));
  }
  return AppliedMigrationRecord{.version = version, .applied_at_epoch_ms = applied_at};
}

// exercise_ref_id of an existing row, or nullopt when the row does not exist.
[[nodiscard]] PersistenceResult<std::optional<std::string>> stored_exercise_ref(
    sqlite3* db, std::string_view sql, std::string_view user_id, std::string_view row_id) {
  auto stmt = prepare_stmt(db, sql);
  if (!stmt.has_value()) {
    return ws::unexpected_error(std::move(stmt.error()));
  }
  if (auto r = StmtBinder(db, stmt->get()).text(user_id).text(row_id).status(); !r.has_value()) {
    return ws::unexpected_error(std::move(r.error()));
  }
  const int rc = sqlite3_step(stmt->get());
  if (rc == SQLITE_DONE) {
    return std::optional<std::string>{std::nullopt};
  }
  if (rc != SQLITE_ROW) {
    return ws::unexpected_error(make_sqlite_error(db, rc, "reading exercise_ref_id failed"));
  }
  return std::optional<std::string>{col_text(stmt->get(), 0)};
}

[[nodiscard]] PersistenceResult<void> validate_program_input(const core::Program& prog) {
  if (prog.id.empty() || prog.user_id.empty() || prog.name.empty()) {
    return ws::unexpected_error(PersistenceErrorCode::kInvalidArgument,
                                "program id, user_id, and name must not be empty",
                                std::string(kErrorSource));
  }
  if (prog.active_mesocycle.has_value()) {
    const auto& meso = *prog.active_mesocycle;
    if (meso.id.empty() || (!meso.user_id.empty() && meso.user_id != prog.user_id) ||
        (!meso.program_id.empty() && meso.program_id != prog.id)) {
      return ws::unexpected_error(PersistenceErrorCode::kInvalidArgument,
                                  "active_mesocycle id/user_id/program_id mismatch",
                                  std::string(kErrorSource));
    }
  }
  for (const auto& day : prog.split_days) {
    if (day.id.empty() || (!day.program_id.empty() && day.program_id != prog.id)) {
      return ws::unexpected_error(PersistenceErrorCode::kInvalidArgument,
                                  "split_day id/program_id invalid", std::string(kErrorSource));
    }
    for (const auto& slot : day.slots) {
      if (slot.id.empty() || slot.exercise_ref_id.empty() ||
          (!slot.split_day_id.empty() && slot.split_day_id != day.id)) {
        return ws::unexpected_error(PersistenceErrorCode::kInvalidArgument,
                                    "program_exercise_slot id/exercise_ref_id/split_day_id invalid",
                                    std::string(kErrorSource));
      }
    }
  }
  return {};
}

[[nodiscard]] PersistenceResult<void> insert_program_slot(sqlite3* db, sqlite3_stmt* ins_slot,
                                                          std::string_view user_id,
                                                          std::string_view split_day_id,
                                                          const core::ProgramExerciseSlot& slot) {
  nlohmann::json warmups_arr = nlohmann::json::array();
  for (const auto& warmup : slot.planned_warmups) {
    warmups_arr.push_back(to_json(warmup));
  }
  const std::string warmups_json = warmups_arr.dump();

  std::int32_t spec_kind = 0;
  std::optional<std::int32_t> rep_min = std::nullopt;
  std::optional<std::int32_t> rep_max = std::nullopt;
  std::optional<std::int32_t> rep_pool = std::nullopt;
  if (slot.target_rep_spec.has_rep_range()) {
    const auto& rr = std::get<core::RepRange>(slot.target_rep_spec.spec);
    spec_kind = 1;
    rep_min = rr.min_reps;
    rep_max = rr.max_reps;
  } else if (slot.target_rep_spec.has_total_rep_pool()) {
    spec_kind = 2;
    rep_pool = std::get<std::int32_t>(slot.target_rep_spec.spec);
  }

  return StmtBinder(db, ins_slot, true)
      .text(user_id)
      .text(slot.id)
      .text(split_day_id)
      .i32(slot.order_index)
      .text(slot.exercise_ref_id)
      .opt_text(slot.equipment_profile_id)
      .i32(enum_to_int(slot.structural_type))
      .opt_text(slot.superset_group_id)
      .boolean(slot.is_benchmark)
      .text(warmups_json)
      .i32(slot.target_sets)
      .i32(spec_kind)
      .opt_i32(rep_min)
      .opt_i32(rep_max)
      .opt_i32(rep_pool)
      .opt_f64(slot.starting_weight_kg)
      .i32(enum_to_int(slot.weight_unit))
      .i32(enum_to_int(slot.default_intensifier))
      .text(slot.program_comments)
      .finish_step("insert program_exercise_slot failed");
}

[[nodiscard]] PersistenceResult<void> replace_program_split_days(sqlite3* db,
                                                                 const core::Program& prog) {
  auto del_days =
      prepare_stmt(db, "DELETE FROM workout_split_days WHERE user_id = ? AND program_id = ?;");
  if (!del_days.has_value()) {
    return ws::unexpected_error(std::move(del_days.error()));
  }
  if (auto r = StmtBinder(db, del_days->get())
                   .text(prog.user_id)
                   .text(prog.id)
                   .finish_step("deleting old split days failed");
      !r.has_value()) {
    return r;
  }

  auto ins_day =
      prepare_stmt(db,
                   "INSERT INTO workout_split_days("
                   "  user_id, id, program_id, day_index, name, target_muscle_group_ids_json"
                   ") VALUES (?, ?, ?, ?, ?, ?);");
  if (!ins_day.has_value()) {
    return ws::unexpected_error(std::move(ins_day.error()));
  }

  auto ins_slot = prepare_stmt(
      db,
      "INSERT INTO program_exercise_slots("
      "  user_id, id, split_day_id, order_index, exercise_ref_id, equipment_profile_id,"
      "  structural_type, superset_group_id, is_benchmark, planned_warmups_json, target_sets,"
      "  target_rep_spec_kind, target_rep_min, target_rep_max, target_total_rep_pool,"
      "  starting_weight_kg, weight_unit, default_intensifier, program_comments"
      ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);");
  if (!ins_slot.has_value()) {
    return ws::unexpected_error(std::move(ins_slot.error()));
  }

  for (const auto& day : prog.split_days) {
    const std::string muscles_json = nlohmann::json(day.target_muscle_group_ids).dump();
    if (auto r = StmtBinder(db, ins_day->get(), true)
                     .text(prog.user_id)
                     .text(day.id)
                     .text(prog.id)
                     .i32(day.day_index)
                     .text(day.name)
                     .text(muscles_json)
                     .finish_step("insert workout_split_day failed");
        !r.has_value()) {
      return r;
    }
    for (const auto& slot : day.slots) {
      if (auto r = insert_program_slot(db, ins_slot->get(), prog.user_id, day.id, slot);
          !r.has_value()) {
        return r;
      }
    }
  }
  return {};
}

[[nodiscard]] PersistenceResult<void> upsert_program_mesocycle(sqlite3* db,
                                                               const core::Program& prog,
                                                               const core::Mesocycle& meso) {
  auto ins_meso = prepare_stmt(
      db,
      "INSERT INTO mesocycles("
      "  user_id, id, program_id, cycle_number, current_phase,"
      "  initial_weeks, intense_weeks, deload_weeks, benchmark_weeks,"
      "  start_date_epoch_ms, end_date_epoch_ms, benchmark_discontinuous, updated_at_epoch_ms"
      ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) "
      "ON CONFLICT(user_id, id) DO UPDATE SET "
      "  cycle_number = excluded.cycle_number,"
      "  current_phase = excluded.current_phase,"
      "  initial_weeks = excluded.initial_weeks,"
      "  intense_weeks = excluded.intense_weeks,"
      "  deload_weeks = excluded.deload_weeks,"
      "  benchmark_weeks = excluded.benchmark_weeks,"
      "  start_date_epoch_ms = excluded.start_date_epoch_ms,"
      "  end_date_epoch_ms = excluded.end_date_epoch_ms,"
      "  benchmark_discontinuous = excluded.benchmark_discontinuous,"
      "  updated_at_epoch_ms = excluded.updated_at_epoch_ms;");
  if (!ins_meso.has_value()) {
    return ws::unexpected_error(std::move(ins_meso.error()));
  }
  return StmtBinder(db, ins_meso->get())
      .text(prog.user_id)
      .text(meso.id)
      .text(prog.id)
      .i32(meso.cycle_number)
      .i32(enum_to_int(meso.current_phase))
      .i32(meso.phase_week_plan.initial_weeks)
      .i32(meso.phase_week_plan.intense_weeks)
      .i32(meso.phase_week_plan.deload_weeks)
      .i32(meso.phase_week_plan.benchmark_weeks)
      .i64(meso.start_date_epoch_ms)
      .opt_i64(meso.end_date_epoch_ms)
      .boolean(meso.benchmark_discontinuous)
      .i64(prog.updated_at_epoch_ms)
      .finish_step("upsert mesocycle failed");
}

// Program as it reads back from the store, without the fields a retry may differ in.
[[nodiscard]] core::Program program_content(core::Program program) {
  program.version = 0;
  program.created_at_epoch_ms = 0;
  program.updated_at_epoch_ms = 0;
  std::ranges::sort(program.split_days, [](const auto& lhs, const auto& rhs) {
    return std::tie(lhs.day_index, lhs.id) < std::tie(rhs.day_index, rhs.id);
  });
  for (auto& day : program.split_days) {
    day.program_id = program.id;
    std::ranges::sort(day.slots, [](const auto& lhs, const auto& rhs) {
      return std::tie(lhs.order_index, lhs.id) < std::tie(rhs.order_index, rhs.id);
    });
    for (auto& slot : day.slots) {
      slot.split_day_id = day.id;
    }
  }
  if (program.active_mesocycle.has_value()) {
    program.active_mesocycle->program_id = program.id;
    program.active_mesocycle->user_id = program.user_id;
  }
  return program;
}

// Compare-and-set on the program version. Returns true for a retried save whose
// content is already stored; otherwise stamps prog with the version to store.
[[nodiscard]] PersistenceResult<bool> claim_next_version(const std::optional<core::Program>& stored,
                                                         core::Program& prog) {
  if (!stored.has_value()) {
    if (prog.version != 0) {
      return ws::unexpected_error(PersistenceErrorCode::kNotFound,
                                  "program '" + prog.id + "' not found", std::string(kErrorSource));
    }
    prog.version = 1;
    return false;
  }
  if (prog.version != stored->version) {
    // A retry after a lost response carries the old version but the stored content.
    if (program_content(prog) == program_content(*stored)) {
      return true;
    }
    return ws::unexpected_error(PersistenceErrorCode::kVersionConflict,
                                "program '" + prog.id +
                                    "' was changed since it was loaded (stored version " +
                                    std::to_string(stored->version) + ", request version " +
                                    std::to_string(prog.version) + ")",
                                std::string(kErrorSource));
  }
  prog.created_at_epoch_ms = stored->created_at_epoch_ms;
  prog.version = stored->version + 1;
  return false;
}

// A new mesocycle takes the cycle after the program's last one (1 for the first).
[[nodiscard]] std::optional<ProgramReply> check_new_mesocycle(sqlite3* db,
                                                              const core::Program& prog,
                                                              const core::Mesocycle& meso) {
  const auto reject = [](std::string code, std::string message) {
    return make_field_error_reply<ProgramReply>("program.active_mesocycle.cycle_number",
                                                std::move(code), std::move(message));
  };

  auto same_cycle = prepare_stmt(db,
                                 "SELECT 1 FROM mesocycles "
                                 "WHERE user_id = ? AND program_id = ? AND cycle_number = ?;");
  if (!same_cycle.has_value()) {
    return make_error_reply<ProgramReply>(same_cycle.error());
  }
  if (auto r = StmtBinder(db, same_cycle->get())
                   .text(prog.user_id)
                   .text(prog.id)
                   .i32(meso.cycle_number)
                   .status();
      !r.has_value()) {
    return make_error_reply<ProgramReply>(r.error());
  }
  const int cycle_rc = sqlite3_step(same_cycle->get());
  if (cycle_rc == SQLITE_ROW) {
    return reject("duplicate_cycle_number",
                  "cycle_number " + std::to_string(meso.cycle_number) +
                      " is already used by another mesocycle of this program");
  }
  if (cycle_rc != SQLITE_DONE) {
    return make_error_reply<ProgramReply>(
        make_sqlite_error(db, cycle_rc, "checking cycle_number failed"));
  }

  auto next_cycle = prepare_stmt(db,
                                 "SELECT COALESCE(MAX(cycle_number), 0) + 1 FROM mesocycles "
                                 "WHERE user_id = ? AND program_id = ?;");
  if (!next_cycle.has_value()) {
    return make_error_reply<ProgramReply>(next_cycle.error());
  }
  if (auto r = StmtBinder(db, next_cycle->get()).text(prog.user_id).text(prog.id).status();
      !r.has_value()) {
    return make_error_reply<ProgramReply>(r.error());
  }
  if (const int next_rc = sqlite3_step(next_cycle->get()); next_rc != SQLITE_ROW) {
    return make_error_reply<ProgramReply>(
        make_sqlite_error(db, next_rc, "reading the next cycle_number failed"));
  }
  if (const auto expected = col_int(next_cycle->get(), 0); meso.cycle_number != expected) {
    return reject("invalid_cycle_number",
                  "cycle_number of the new mesocycle must be " + std::to_string(expected));
  }
  return std::nullopt;
}

// A save may not drop or replace the active mesocycle, take another program's
// mesocycle, reuse a cycle number, revive a closed cycle, or change what only
// Advance changes. Returns the rejection, if any.
[[nodiscard]] std::optional<ProgramReply> check_mesocycle_change(
    sqlite3* db, const core::Program& prog, const std::optional<core::Program>& stored) {
  const auto reject = [](std::string_view field, std::string code, std::string message) {
    return make_field_error_reply<ProgramReply>("program.active_mesocycle." + std::string(field),
                                                std::move(code), std::move(message));
  };
  if (stored.has_value() && stored->active_mesocycle.has_value() &&
      (!prog.active_mesocycle.has_value() ||
       prog.active_mesocycle->id != stored->active_mesocycle->id)) {
    return reject("id", "immutable_field", "the active mesocycle changes only through Advance");
  }
  if (!prog.active_mesocycle.has_value()) {
    return std::nullopt;
  }
  const core::Mesocycle& meso = *prog.active_mesocycle;

  auto row = prepare_stmt(db,
                          "SELECT program_id, cycle_number, current_phase, end_date_epoch_ms "
                          "FROM mesocycles WHERE user_id = ? AND id = ?;");
  if (!row.has_value()) {
    return make_error_reply<ProgramReply>(row.error());
  }
  if (auto r = StmtBinder(db, row->get()).text(prog.user_id).text(meso.id).status();
      !r.has_value()) {
    return make_error_reply<ProgramReply>(r.error());
  }
  const int rc = sqlite3_step(row->get());
  if (rc == SQLITE_ROW) {
    if (col_text(row->get(), 0) != prog.id) {
      return reject("id", "mesocycle_id_in_use",
                    "mesocycle id '" + meso.id + "' already belongs to another program");
    }
    const std::optional<std::int64_t> end_date = col_optional_int64(row->get(), 3);
    const bool is_active = stored.has_value() && stored->active_mesocycle.has_value() &&
                           stored->active_mesocycle->id == meso.id;
    if (end_date.has_value() && !is_active) {
      return reject("id", "mesocycle_closed",
                    "mesocycle '" + meso.id + "' is closed and cannot be made active again");
    }
    if (col_int(row->get(), 2) != enum_to_int(meso.current_phase)) {
      return reject("current_phase", "immutable_field",
                    "current_phase changes only through Advance");
    }
    if (col_int(row->get(), 1) != meso.cycle_number) {
      return reject("cycle_number", "immutable_field", "cycle_number changes only through Advance");
    }
    if (end_date != meso.end_date_epoch_ms) {
      return reject("end_date_epoch_ms", "immutable_field",
                    "end_date changes only through Advance");
    }
    return std::nullopt;
  }
  if (rc != SQLITE_DONE) {
    return make_error_reply<ProgramReply>(make_sqlite_error(db, rc, "reading mesocycle failed"));
  }

  return check_new_mesocycle(db, prog, meso);
}

// Closes the given mesocycle and inserts the next cycle of the same program,
// returning the new mesocycle's id.
[[nodiscard]] PersistenceResult<std::string> start_next_cycle(sqlite3* db,
                                                              const std::string& user_id,
                                                              const core::Mesocycle& current,
                                                              core::TimestampMs now) {
  auto close_stmt =
      prepare_stmt(db,
                   "UPDATE mesocycles SET end_date_epoch_ms = MAX(?, start_date_epoch_ms),"
                   "  updated_at_epoch_ms = ? WHERE user_id = ? AND id = ?;");
  if (!close_stmt.has_value()) {
    return ws::unexpected_error(std::move(close_stmt.error()));
  }
  if (auto r = StmtBinder(db, close_stmt->get())
                   .i64(now)
                   .i64(now)
                   .text(user_id)
                   .text(current.id)
                   .finish_step("closing mesocycle failed");
      !r.has_value()) {
    return ws::unexpected_error(std::move(r.error()));
  }

  std::string next_id = make_uuid_v4();
  auto insert_stmt = prepare_stmt(
      db,
      "INSERT INTO mesocycles("
      "  user_id, id, program_id, cycle_number, current_phase,"
      "  initial_weeks, intense_weeks, deload_weeks, benchmark_weeks,"
      "  start_date_epoch_ms, end_date_epoch_ms, benchmark_discontinuous, updated_at_epoch_ms"
      ") SELECT user_id, ?, program_id,"
      "  (SELECT MAX(cycle_number) + 1 FROM mesocycles WHERE user_id = ? AND program_id = ?),"
      "  ?, initial_weeks, intense_weeks, deload_weeks, benchmark_weeks, ?, NULL, 0, ?"
      "  FROM mesocycles WHERE user_id = ? AND id = ?;");
  if (!insert_stmt.has_value()) {
    return ws::unexpected_error(std::move(insert_stmt.error()));
  }
  if (auto r = StmtBinder(db, insert_stmt->get())
                   .text(next_id)
                   .text(user_id)
                   .text(current.program_id)
                   .i32(enum_to_int(core::MesocyclePhase::kInitial))
                   .i64(now)
                   .i64(now)
                   .text(user_id)
                   .text(current.id)
                   .finish_step("inserting next mesocycle failed");
      !r.has_value()) {
    return ws::unexpected_error(std::move(r.error()));
  }
  return next_id;
}

[[nodiscard]] core::MesocyclePhase phase_before(core::MesocyclePhase next) noexcept {
  switch (next) {
    case core::MesocyclePhase::kInitial:
      return core::MesocyclePhase::kBenchmark;
    case core::MesocyclePhase::kIntense:
      return core::MesocyclePhase::kInitial;
    case core::MesocyclePhase::kDeload:
      return core::MesocyclePhase::kIntense;
    case core::MesocyclePhase::kBenchmark:
      return core::MesocyclePhase::kDeload;
    case core::MesocyclePhase::kUnspecified:
      break;
  }
  return core::MesocyclePhase::kUnspecified;
}

[[nodiscard]] PersistenceResult<void> insert_performed_set_and_clusters(
    sqlite3* db, sqlite3_stmt* ins_set, sqlite3_stmt* ins_cluster, std::string_view user_id,
    std::string_view exercise_id, const core::PerformedSet& set) {
  std::optional<double> presc_weight = std::nullopt;
  std::optional<std::int32_t> presc_reps = std::nullopt;
  std::optional<double> presc_rir = std::nullopt;
  std::optional<std::string> presc_policy = std::nullopt;
  if (set.prescribed_target_snapshot.has_value()) {
    presc_weight = set.prescribed_target_snapshot->target_weight_kg;
    presc_reps = set.prescribed_target_snapshot->target_reps;
    presc_rir = set.prescribed_target_snapshot->target_rir;
    presc_policy = set.prescribed_target_snapshot->policy_version;
  }

  if (auto r = StmtBinder(db, ins_set, true)
                   .text(user_id)
                   .text(set.id)
                   .text(exercise_id)
                   .i32(set.set_index)
                   .i32(enum_to_int(set.set_kind))
                   .opt_i32(set.rest_before_sec)
                   .opt_i32(set.set_duration_sec)
                   .opt_f64(set.avg_rep_time_sec)
                   .opt_f64(presc_weight)
                   .opt_i32(presc_reps)
                   .opt_f64(presc_rir)
                   .opt_text(presc_policy)
                   .finish_step("insert performed_set failed");
      !r.has_value()) {
    return r;
  }

  for (const auto& c : set.clusters) {
    std::optional<std::int32_t> ft_type = std::nullopt;
    std::optional<double> ft_weight = std::nullopt;
    std::optional<std::int32_t> ft_reps = std::nullopt;
    if (c.followup_target.has_value()) {
      ft_type = enum_to_int(c.followup_target->next_cluster_type);
      ft_weight = c.followup_target->target_weight_kg;
      ft_reps = c.followup_target->target_reps;
    }

    if (auto r = StmtBinder(db, ins_cluster, true)
                     .text(user_id)
                     .text(set.id)
                     .i32(c.cluster_index)
                     .i32(enum_to_int(c.cluster_type))
                     .f64(c.weight_kg)
                     .i32(enum_to_int(c.weight_unit))
                     .i32(c.reps_completed)
                     .opt_f64(c.rir)
                     .opt_i32(c.failure_rep_marker)
                     .opt_i32(c.predicted_failure_rep)
                     .opt_i32(ft_type)
                     .opt_f64(ft_weight)
                     .opt_i32(ft_reps)
                     .opt_i32(c.intra_cluster_rest_sec)
                     .finish_step("insert performed_set_cluster failed");
        !r.has_value()) {
      return r;
    }
  }
  return {};
}

[[nodiscard]] PersistenceResult<void> insert_session_exercises(sqlite3* db,
                                                               const core::WorkoutSession& sess) {
  auto ins_ex =
      prepare_stmt(db,
                   "INSERT INTO performed_exercises("
                   "  user_id, id, session_id, program_slot_id, planned_exercise_ref_id,"
                   "  actual_exercise_ref_id, swap_reason, superset_group_id, execution_order,"
                   "  structural_type, equipment_profile_snapshot_json, rep_target_established,"
                   "  total_rep_pool_target, timer_enabled, joint_flag, stimulus_rating"
                   ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);");
  if (!ins_ex.has_value()) {
    return ws::unexpected_error(std::move(ins_ex.error()));
  }

  auto ins_set =
      prepare_stmt(db,
                   "INSERT INTO performed_sets("
                   "  user_id, id, performed_exercise_id, set_index, set_kind,"
                   "  rest_before_sec, set_duration_sec, avg_rep_time_sec,"
                   "  prescribed_target_weight_kg, prescribed_target_reps, prescribed_target_rir,"
                   "  prescribed_policy_version"
                   ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);");
  if (!ins_set.has_value()) {
    return ws::unexpected_error(std::move(ins_set.error()));
  }

  auto ins_cluster = prepare_stmt(
      db,
      "INSERT INTO performed_set_clusters("
      "  user_id, performed_set_id, cluster_index, cluster_type, weight_kg, weight_unit,"
      "  reps_completed, rir, failure_rep_marker, predicted_failure_rep,"
      "  followup_next_cluster_type, followup_target_weight_kg, followup_target_reps,"
      "  intra_cluster_rest_sec"
      ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);");
  if (!ins_cluster.has_value()) {
    return ws::unexpected_error(std::move(ins_cluster.error()));
  }

  for (const auto& ex : sess.exercises) {
    const std::optional<std::string> equip_snap_json =
        ex.equipment_profile_snapshot.has_value()
            ? std::optional<std::string>(to_json(*ex.equipment_profile_snapshot).dump())
            : std::nullopt;
    const std::optional<std::int32_t> joint_int =
        ex.joint_flag.has_value() ? std::optional<std::int32_t>(enum_to_int(*ex.joint_flag))
                                  : std::nullopt;
    const std::optional<std::int32_t> stimulus_int =
        ex.stimulus_rating.has_value()
            ? std::optional<std::int32_t>(enum_to_int(*ex.stimulus_rating))
            : std::nullopt;

    if (auto r = StmtBinder(db, ins_ex->get(), true)
                     .text(sess.user_id)
                     .text(ex.id)
                     .text(sess.id)
                     .opt_text(ex.program_slot_id)
                     .text(ex.planned_exercise_ref_id)
                     .text(ex.actual_exercise_ref_id)
                     .opt_text(ex.swap_reason)
                     .opt_text(ex.superset_group_id)
                     .i32(ex.execution_order)
                     .i32(enum_to_int(ex.structural_type))
                     .opt_text(equip_snap_json)
                     .opt_i32(ex.rep_target_established)
                     .opt_i32(ex.total_rep_pool_target)
                     .boolean(ex.timer_enabled)
                     .opt_i32(joint_int)
                     .opt_i32(stimulus_int)
                     .finish_step("insert performed_exercise failed");
        !r.has_value()) {
      return r;
    }

    for (const auto& s : ex.sets) {
      if (auto r = insert_performed_set_and_clusters(db, ins_set->get(), ins_cluster->get(),
                                                     sess.user_id, ex.id, s);
          !r.has_value()) {
        return r;
      }
    }
  }
  return {};
}

[[nodiscard]] PersistenceResult<void> insert_session_notes(sqlite3* db,
                                                           const core::WorkoutSession& sess) {
  if (sess.notes.empty()) {
    return {};
  }
  auto ins_note =
      prepare_stmt(db,
                   "INSERT INTO session_log_notes("
                   "  user_id, id, session_id, performed_exercise_id, content, created_at_epoch_ms"
                   ") VALUES (?, ?, ?, ?, ?, ?);");
  if (!ins_note.has_value()) {
    return ws::unexpected_error(std::move(ins_note.error()));
  }
  for (const auto& note : sess.notes) {
    if (auto r = StmtBinder(db, ins_note->get(), true)
                     .text(sess.user_id)
                     .text(note.id)
                     .text(sess.id)
                     .opt_text(note.performed_exercise_id)
                     .text(note.content)
                     .i64(note.created_at_epoch_ms)
                     .finish_step("insert session_log_note failed");
        !r.has_value()) {
      return r;
    }
  }
  return {};
}

[[nodiscard]] PersistenceResult<void> load_window_exercises(
    sqlite3* db, const std::string& user_id, core::TimestampMs since_epoch_ms,
    core::TimestampMs until_epoch_ms,
    const std::unordered_map<std::string, std::size_t>& session_idx_by_id,
    std::vector<core::WorkoutSession>& sessions,
    std::unordered_map<std::string, std::pair<std::size_t, std::size_t>>& ex_loc_by_id) {
  auto ex_stmt =
      prepare_stmt(db, sql_of("SELECT ", kPerformedExerciseColumns,
                              " FROM workout_sessions ws "
                              "CROSS JOIN performed_exercises pe "
                              "WHERE ws.user_id = ? AND ws.started_at_epoch_ms >= ? "
                              "  AND ws.started_at_epoch_ms <= ? "
                              "  AND pe.user_id = ws.user_id AND pe.session_id = ws.id;"));
  if (!ex_stmt.has_value()) {
    return ws::unexpected_error(std::move(ex_stmt.error()));
  }
  if (auto r = StmtBinder(db, ex_stmt->get())
                   .text(user_id)
                   .i64(since_epoch_ms)
                   .i64(until_epoch_ms)
                   .status();
      !r.has_value()) {
    return r;
  }

  int rc = SQLITE_OK;
  while ((rc = sqlite3_step(ex_stmt->get())) == SQLITE_ROW) {
    const auto sit = session_idx_by_id.find(col_text(ex_stmt->get(), 1));
    if (sit == session_idx_by_id.end()) {
      continue;
    }
    auto ex = decode_performed_exercise_row(ex_stmt->get());
    if (!ex.has_value()) {
      return ws::unexpected_error(std::move(ex.error()));
    }
    const std::size_t s_idx = sit->second;
    ex_loc_by_id.emplace(ex->id, std::make_pair(s_idx, sessions[s_idx].exercises.size()));
    sessions[s_idx].exercises.push_back(std::move(*ex));
  }
  if (rc != SQLITE_DONE) {
    return ws::unexpected_error(make_sqlite_error(db, rc, "querying performed_exercises failed"));
  }
  return {};
}

[[nodiscard]] PersistenceResult<void> load_window_sets_and_clusters(
    sqlite3* db, const std::string& user_id, core::TimestampMs since_epoch_ms,
    core::TimestampMs until_epoch_ms,
    const std::unordered_map<std::string, std::pair<std::size_t, std::size_t>>& ex_loc_by_id,
    std::vector<core::WorkoutSession>& sessions) {
  auto sets_stmt = prepare_stmt(
      db, sql_of("SELECT ", kSetAndClusterColumns,
                 " FROM workout_sessions ws "
                 "CROSS JOIN performed_exercises pe "
                 "CROSS JOIN performed_sets ps "
                 "LEFT JOIN performed_set_clusters pc "
                 "  ON pc.user_id = ps.user_id AND pc.performed_set_id = ps.id "
                 "WHERE ws.user_id = ? AND ws.started_at_epoch_ms >= ? "
                 "  AND ws.started_at_epoch_ms <= ? "
                 "  AND pe.user_id = ws.user_id AND pe.session_id = ws.id "
                 "  AND ps.user_id = pe.user_id AND ps.performed_exercise_id = pe.id;"));
  if (!sets_stmt.has_value()) {
    return ws::unexpected_error(std::move(sets_stmt.error()));
  }
  if (auto r = StmtBinder(db, sets_stmt->get())
                   .text(user_id)
                   .i64(since_epoch_ms)
                   .i64(until_epoch_ms)
                   .status();
      !r.has_value()) {
    return r;
  }

  std::string cached_ex_id;
  core::PerformedExercise* cached_ex = nullptr;
  std::string cached_set_id;
  core::PerformedSet* cached_set = nullptr;

  int rc = SQLITE_OK;
  while ((rc = sqlite3_step(sets_stmt->get())) == SQLITE_ROW) {
    const std::string_view ex_id_view = col_text_view(sets_stmt->get(), 1);
    if (cached_ex == nullptr || ex_id_view != cached_ex_id) {
      cached_ex_id.assign(ex_id_view);
      const auto eit = ex_loc_by_id.find(cached_ex_id);
      if (eit == ex_loc_by_id.end()) {
        cached_ex = nullptr;
        cached_set = nullptr;
        continue;
      }
      cached_ex = &sessions[eit->second.first].exercises[eit->second.second];
      cached_set = nullptr;
      cached_set_id.clear();
    }

    const std::string_view set_id_view = col_text_view(sets_stmt->get(), 0);
    if (cached_set == nullptr || set_id_view != cached_set_id) {
      cached_set_id.assign(set_id_view);
      cached_ex->sets.push_back(decode_performed_set_row(sets_stmt->get()));
      cached_set = &cached_ex->sets.back();
    }
    append_cluster_row(sets_stmt->get(), *cached_set);
  }
  if (rc != SQLITE_DONE) {
    return ws::unexpected_error(
        make_sqlite_error(db, rc, "querying performed_sets and clusters failed"));
  }
  return {};
}

[[nodiscard]] PersistenceResult<void> load_window_notes(
    sqlite3* db, const std::string& user_id, core::TimestampMs since_epoch_ms,
    core::TimestampMs until_epoch_ms,
    const std::unordered_map<std::string, std::size_t>& session_idx_by_id,
    std::vector<core::WorkoutSession>& sessions) {
  auto notes_stmt =
      prepare_stmt(db, sql_of("SELECT ", kSessionNoteColumns,
                              " FROM workout_sessions ws "
                              "CROSS JOIN session_log_notes sn "
                              "WHERE ws.user_id = ? AND ws.started_at_epoch_ms >= ? "
                              "  AND ws.started_at_epoch_ms <= ? "
                              "  AND sn.user_id = ws.user_id AND sn.session_id = ws.id;"));
  if (!notes_stmt.has_value()) {
    return ws::unexpected_error(std::move(notes_stmt.error()));
  }
  if (auto r = StmtBinder(db, notes_stmt->get())
                   .text(user_id)
                   .i64(since_epoch_ms)
                   .i64(until_epoch_ms)
                   .status();
      !r.has_value()) {
    return r;
  }

  int rc = SQLITE_OK;
  while ((rc = sqlite3_step(notes_stmt->get())) == SQLITE_ROW) {
    core::SessionLogNote note = decode_session_note_row(notes_stmt->get());
    const auto sit = session_idx_by_id.find(note.session_id);
    if (sit == session_idx_by_id.end()) {
      continue;
    }
    sessions[sit->second].notes.push_back(std::move(note));
  }
  if (rc != SQLITE_DONE) {
    return ws::unexpected_error(make_sqlite_error(db, rc, "querying session_log_notes failed"));
  }
  return {};
}

void sort_session_children(std::vector<core::WorkoutSession>& sessions) {
  auto ex_cmp = [](const core::PerformedExercise& lhs, const core::PerformedExercise& rhs) {
    return std::tie(lhs.execution_order, lhs.id) < std::tie(rhs.execution_order, rhs.id);
  };
  auto set_cmp = [](const core::PerformedSet& lhs, const core::PerformedSet& rhs) {
    return std::tie(lhs.set_index, lhs.id) < std::tie(rhs.set_index, rhs.id);
  };
  auto cl_cmp = [](const core::SetClusterEntry& lhs, const core::SetClusterEntry& rhs) {
    return lhs.cluster_index < rhs.cluster_index;
  };
  auto note_cmp = [](const core::SessionLogNote& lhs, const core::SessionLogNote& rhs) {
    return std::tie(lhs.created_at_epoch_ms, lhs.id) < std::tie(rhs.created_at_epoch_ms, rhs.id);
  };

  for (auto& sess : sessions) {
    if (!std::ranges::is_sorted(sess.exercises, ex_cmp)) {
      std::ranges::sort(sess.exercises, ex_cmp);
    }
    for (auto& ex : sess.exercises) {
      if (!std::ranges::is_sorted(ex.sets, set_cmp)) {
        std::ranges::sort(ex.sets, set_cmp);
      }
      for (auto& s : ex.sets) {
        if (!std::ranges::is_sorted(s.clusters, cl_cmp)) {
          std::ranges::sort(s.clusters, cl_cmp);
        }
      }
    }
    if (!std::ranges::is_sorted(sess.notes, note_cmp)) {
      std::ranges::sort(sess.notes, note_cmp);
    }
  }
}

[[nodiscard]] PersistenceResult<nlohmann::json> export_global_catalog_json(sqlite3* db) {
  nlohmann::json mg_arr = nlohmann::json::array();
  {
    auto stmt =
        prepare_stmt(db,
                     "SELECT id, name, region, default_recovery_hours, default_min_freq_per_week,"
                     "       default_max_freq_per_week "
                     "FROM muscle_groups ORDER BY id ASC;");
    if (!stmt.has_value()) {
      return ws::unexpected_error(std::move(stmt.error()));
    }
    int rc = SQLITE_OK;
    while ((rc = sqlite3_step(stmt->get())) == SQLITE_ROW) {
      mg_arr.push_back(to_json(core::MuscleGroup{
          .id = col_text(stmt->get(), 0),
          .name = col_text(stmt->get(), 1),
          .region = int_to_enum<core::MuscleRegion>(col_int(stmt->get(), 2)),
          .default_recovery_hours = col_int(stmt->get(), 3),
          .default_min_freq_per_week = col_int(stmt->get(), 4),
          .default_max_freq_per_week = col_int(stmt->get(), 5),
      }));
    }
    if (rc != SQLITE_DONE) {
      return ws::unexpected_error(make_sqlite_error(db, rc, "export muscle_groups failed"));
    }
  }

  nlohmann::json ex_arr = nlohmann::json::array();
  {
    auto stmt = prepare_stmt(
        db,
        "SELECT id, canonical_name, movement_pattern, equipment_category,"
        "       primary_muscle_group_id, secondary_muscles_json, is_benchmark_eligible,"
        "       biomechanical_profile, created_at_epoch_ms "
        "FROM master_exercises ORDER BY id ASC;");
    if (!stmt.has_value()) {
      return ws::unexpected_error(std::move(stmt.error()));
    }
    int rc = SQLITE_OK;
    while ((rc = sqlite3_step(stmt->get())) == SQLITE_ROW) {
      auto decoded = decode_master_exercise_row(stmt->get());
      if (!decoded.has_value()) {
        return ws::unexpected_error(std::move(decoded.error()));
      }
      ex_arr.push_back(to_json(*decoded));
    }
    if (rc != SQLITE_DONE) {
      return ws::unexpected_error(make_sqlite_error(db, rc, "export master_exercises failed"));
    }
  }

  return nlohmann::json{
      {"muscle_groups", std::move(mg_arr)},
      {"master_exercises", std::move(ex_arr)},
  };
}

[[nodiscard]] PersistenceResult<nlohmann::json> export_user_catalog_tables(
    sqlite3* db, const std::string& user_id) {
  nlohmann::json overlays_arr = nlohmann::json::array();
  {
    auto stmt = prepare_stmt(
        db,
        "SELECT user_id, exercise_ref_id, master_exercise_id, is_custom, custom_name,"
        "       custom_primary_muscle_id, custom_secondary_muscles_json,"
        "       is_benchmark_eligible_override, is_archived, updated_at_epoch_ms, version "
        "FROM user_exercise_overlays WHERE user_id = ? ORDER BY exercise_ref_id ASC;");
    if (!stmt.has_value()) {
      return ws::unexpected_error(std::move(stmt.error()));
    }
    if (auto r = StmtBinder(db, stmt->get()).text(user_id).status(); !r.has_value()) {
      return ws::unexpected_error(std::move(r.error()));
    }
    int rc = SQLITE_OK;
    while ((rc = sqlite3_step(stmt->get())) == SQLITE_ROW) {
      auto decoded = decode_overlay_row(stmt->get());
      if (!decoded.has_value()) {
        return ws::unexpected_error(std::move(decoded.error()));
      }
      overlays_arr.push_back(to_json(*decoded));
    }
    if (rc != SQLITE_DONE) {
      return ws::unexpected_error(
          make_sqlite_error(db, rc, "export user_exercise_overlays failed"));
    }
  }

  nlohmann::json profiles_arr = nlohmann::json::array();
  {
    auto stmt = prepare_stmt(
        db,
        "SELECT user_id, id, exercise_ref_id, profile_name, is_default, attributes_json,"
        "       load_increment_kg, updated_at_epoch_ms, version "
        "FROM equipment_setup_profiles WHERE user_id = ? ORDER BY id ASC;");
    if (!stmt.has_value()) {
      return ws::unexpected_error(std::move(stmt.error()));
    }
    if (auto r = StmtBinder(db, stmt->get()).text(user_id).status(); !r.has_value()) {
      return ws::unexpected_error(std::move(r.error()));
    }
    int rc = SQLITE_OK;
    while ((rc = sqlite3_step(stmt->get())) == SQLITE_ROW) {
      auto decoded = decode_equipment_profile_row(stmt->get());
      if (!decoded.has_value()) {
        return ws::unexpected_error(std::move(decoded.error()));
      }
      profiles_arr.push_back(to_json(*decoded));
    }
    if (rc != SQLITE_DONE) {
      return ws::unexpected_error(
          make_sqlite_error(db, rc, "export equipment_setup_profiles failed"));
    }
  }

  nlohmann::json notes_arr = nlohmann::json::array();
  {
    auto stmt = prepare_stmt(db,
                             "SELECT user_id, id, exercise_ref_id, program_id, content, status,"
                             "       updated_at_epoch_ms, version "
                             "FROM pinned_notes WHERE user_id = ? ORDER BY id ASC;");
    if (!stmt.has_value()) {
      return ws::unexpected_error(std::move(stmt.error()));
    }
    if (auto r = StmtBinder(db, stmt->get()).text(user_id).status(); !r.has_value()) {
      return ws::unexpected_error(std::move(r.error()));
    }
    int rc = SQLITE_OK;
    while ((rc = sqlite3_step(stmt->get())) == SQLITE_ROW) {
      notes_arr.push_back(to_json(decode_pinned_note_row(stmt->get())));
    }
    if (rc != SQLITE_DONE) {
      return ws::unexpected_error(make_sqlite_error(db, rc, "export pinned_notes failed"));
    }
  }

  return nlohmann::json{
      {"exercise_overlays", std::move(overlays_arr)},
      {"equipment_setup_profiles", std::move(profiles_arr)},
      {"pinned_notes", std::move(notes_arr)},
  };
}

[[nodiscard]] nlohmann::json to_json(const core::ScheduleAdjustment& adj) {
  const auto opt = [](const std::optional<std::string>& value) {
    return value.has_value() ? nlohmann::json(*value) : nlohmann::json(nullptr);
  };
  return nlohmann::json{
      {"user_id", adj.user_id},
      {"id", adj.id},
      {"mesocycle_id", adj.mesocycle_id},
      {"planned_split_day_id", adj.planned_split_day_id},
      {"occurred_date", adj.occurred_date},
      {"kind", enum_to_int(adj.kind)},
      {"resolution_mode", enum_to_int(adj.resolution_mode)},
      {"replaced_muscle_group_id", opt(adj.replaced_muscle_group_id)},
      {"substitute_muscle_group_id", opt(adj.substitute_muscle_group_id)},
      {"reason", opt(adj.reason)},
      {"apply_to_future_proposal_flag", adj.apply_to_future_proposal_flag},
      {"created_at_epoch_ms", adj.created_at_epoch_ms},
  };
}

[[nodiscard]] PersistenceResult<nlohmann::json> export_user_adaptive_tables(
    sqlite3* db, const std::string& user_id) {
  nlohmann::json adj_arr = nlohmann::json::array();
  {
    auto stmt = prepare_stmt(db, sql_of("SELECT ", kAdjustmentColumns,
                                        " FROM schedule_adjustments WHERE user_id = ?"
                                        " ORDER BY created_at_epoch_ms ASC, id ASC;"));
    if (!stmt.has_value()) {
      return ws::unexpected_error(std::move(stmt.error()));
    }
    if (auto r = StmtBinder(db, stmt->get()).text(user_id).status(); !r.has_value()) {
      return ws::unexpected_error(std::move(r.error()));
    }
    int rc = SQLITE_OK;
    while ((rc = sqlite3_step(stmt->get())) == SQLITE_ROW) {
      adj_arr.push_back(to_json(decode_adjustment_row(stmt->get())));
    }
    if (rc != SQLITE_DONE) {
      return ws::unexpected_error(make_sqlite_error(db, rc, "export schedule_adjustments failed"));
    }
  }

  nlohmann::json recs_arr = nlohmann::json::array();
  {
    auto stmt = prepare_stmt(
        db,
        "SELECT user_id, id, program_id, program_slot_id, kind, status, title, rationale,"
        "       evidence_json, created_at_epoch_ms, resolved_at_epoch_ms "
        "FROM recommendations WHERE user_id = ? ORDER BY created_at_epoch_ms ASC, id ASC;");
    if (!stmt.has_value()) {
      return ws::unexpected_error(std::move(stmt.error()));
    }
    if (auto r = StmtBinder(db, stmt->get()).text(user_id).status(); !r.has_value()) {
      return ws::unexpected_error(std::move(r.error()));
    }
    int rc = SQLITE_OK;
    while ((rc = sqlite3_step(stmt->get())) == SQLITE_ROW) {
      const auto slot_id = col_optional_text(stmt->get(), 3);
      const auto resolved = col_optional_int64(stmt->get(), 10);
      recs_arr.push_back(nlohmann::json{
          {"user_id", col_text(stmt->get(), 0)},
          {"id", col_text(stmt->get(), 1)},
          {"program_id", col_text(stmt->get(), 2)},
          {"program_slot_id",
           slot_id.has_value() ? nlohmann::json(*slot_id) : nlohmann::json(nullptr)},
          {"kind", col_int(stmt->get(), 4)},
          {"status", col_int(stmt->get(), 5)},
          {"title", col_text(stmt->get(), 6)},
          {"rationale", col_text(stmt->get(), 7)},
          {"evidence", nlohmann::json::parse(col_text(stmt->get(), 8))},
          {"created_at_epoch_ms", col_int64(stmt->get(), 9)},
          {"resolved_at_epoch_ms",
           resolved.has_value() ? nlohmann::json(*resolved) : nlohmann::json(nullptr)},
      });
    }
    if (rc != SQLITE_DONE) {
      return ws::unexpected_error(make_sqlite_error(db, rc, "export recommendations failed"));
    }
  }

  return nlohmann::json{
      {"schedule_adjustments", std::move(adj_arr)},
      {"recommendations", std::move(recs_arr)},
  };
}

[[nodiscard]] PersistenceResult<void> load_program_split_days(
    sqlite3* db, const std::string& user_id, const std::string& program_id,
    std::vector<core::WorkoutSplitDay>& split_days,
    std::unordered_map<std::string, std::size_t>& day_index_by_id) {
  auto days_stmt =
      prepare_stmt(db,
                   "SELECT id, program_id, day_index, name, target_muscle_group_ids_json "
                   "FROM workout_split_days WHERE user_id = ? AND program_id = ? "
                   "ORDER BY day_index ASC, id ASC;");
  if (!days_stmt.has_value()) {
    return ws::unexpected_error(std::move(days_stmt.error()));
  }
  if (auto r = StmtBinder(db, days_stmt->get()).text(user_id).text(program_id).status();
      !r.has_value()) {
    return ws::unexpected_error(std::move(r.error()));
  }
  int drc = SQLITE_OK;
  while ((drc = sqlite3_step(days_stmt->get())) == SQLITE_ROW) {
    auto muscles_res =
        parse_string_array_json(col_text(days_stmt->get(), 4), "target_muscle_group_ids_json");
    if (!muscles_res.has_value()) {
      return ws::unexpected_error(std::move(muscles_res.error()));
    }
    core::WorkoutSplitDay day{
        .id = col_text(days_stmt->get(), 0),
        .program_id = col_text(days_stmt->get(), 1),
        .day_index = col_int(days_stmt->get(), 2),
        .name = col_text(days_stmt->get(), 3),
        .target_muscle_group_ids = std::move(*muscles_res),
        .slots = {},
    };
    day_index_by_id.emplace(day.id, split_days.size());
    split_days.push_back(std::move(day));
  }
  if (drc != SQLITE_DONE) {
    return ws::unexpected_error(make_sqlite_error(db, drc, "loading split days failed"));
  }
  return {};
}

[[nodiscard]] PersistenceResult<void> load_program_slots(
    sqlite3* db, const std::string& user_id, const std::string& program_id,
    const std::unordered_map<std::string, std::size_t>& day_index_by_id,
    std::vector<core::WorkoutSplitDay>& split_days) {
  if (split_days.empty()) {
    return {};
  }
  auto slots_stmt = prepare_stmt(
      db,
      "SELECT s.user_id, s.id, s.split_day_id, s.order_index, s.exercise_ref_id,"
      "       s.equipment_profile_id, s.structural_type, s.superset_group_id, s.is_benchmark,"
      "       s.planned_warmups_json, s.target_sets, s.target_rep_spec_kind, s.target_rep_min,"
      "       s.target_rep_max, s.target_total_rep_pool, s.starting_weight_kg, s.weight_unit,"
      "       s.default_intensifier, s.program_comments "
      "FROM workout_split_days d "
      "CROSS JOIN program_exercise_slots s "
      "WHERE d.user_id = ? AND d.program_id = ? "
      "  AND s.user_id = d.user_id AND s.split_day_id = d.id "
      "ORDER BY s.split_day_id ASC, s.order_index ASC, s.id ASC;");
  if (!slots_stmt.has_value()) {
    return ws::unexpected_error(std::move(slots_stmt.error()));
  }
  if (auto r = StmtBinder(db, slots_stmt->get()).text(user_id).text(program_id).status();
      !r.has_value()) {
    return ws::unexpected_error(std::move(r.error()));
  }
  int src = SQLITE_OK;
  while ((src = sqlite3_step(slots_stmt->get())) == SQLITE_ROW) {
    auto slot_res = decode_slot_row(slots_stmt->get());
    if (!slot_res.has_value()) {
      return ws::unexpected_error(std::move(slot_res.error()));
    }
    if (const auto it = day_index_by_id.find(slot_res->split_day_id); it != day_index_by_id.end()) {
      split_days[it->second].slots.push_back(std::move(*slot_res));
    }
  }
  if (src != SQLITE_DONE) {
    return ws::unexpected_error(make_sqlite_error(db, src, "loading exercise slots failed"));
  }
  return {};
}

// =============================================================================
// Ledger appends
// =============================================================================

// The stored form of a session: parent and user IDs filled in, children in the
// order they read back, synced.
[[nodiscard]] core::WorkoutSession normalized_session(const core::WorkoutSession& input) {
  std::vector<core::WorkoutSession> sessions{input};
  core::WorkoutSession& session = sessions.front();
  session.sync_status = core::SessionSyncStatus::kSynced;
  for (auto& ex : session.exercises) {
    ex.session_id = session.id;
    if (ex.equipment_profile_snapshot.has_value()) {
      ex.equipment_profile_snapshot->user_id = session.user_id;
    }
    for (auto& set : ex.sets) {
      set.performed_exercise_id = ex.id;
    }
  }
  for (auto& note : session.notes) {
    note.user_id = session.user_id;
    note.session_id = session.id;
    if (note.performed_exercise_id == "") {
      note.performed_exercise_id.reset();
    }
  }
  sort_session_children(sessions);
  return std::move(session);
}

[[nodiscard]] PersistenceResult<bool> row_exists(sqlite3* db, std::string_view sql,
                                                 std::string_view user_id, std::string_view id) {
  auto stmt = prepare_stmt(db, sql);
  if (!stmt.has_value()) {
    return ws::unexpected_error(std::move(stmt.error()));
  }
  if (auto r = StmtBinder(db, stmt->get()).text(user_id).text(id).status(); !r.has_value()) {
    return ws::unexpected_error(std::move(r.error()));
  }
  const int rc = sqlite3_step(stmt->get());
  if (rc != SQLITE_ROW && rc != SQLITE_DONE) {
    return ws::unexpected_error(make_sqlite_error(db, rc, "checking a reference failed"));
  }
  return rc == SQLITE_ROW;
}

[[nodiscard]] PersistenceResult<bool> mesocycle_exists(sqlite3* db, std::string_view user_id,
                                                       std::string_view mesocycle_id) {
  return row_exists(db, "SELECT 1 FROM mesocycles WHERE user_id = ? AND id = ?;", user_id,
                    mesocycle_id);
}

// A master exercise, or one of the user's own overlays, archived or not: a custom
// exercise, or an overlay of a master exercise. A custom exercise without a primary
// muscle would break the balance, so it does not count.
[[nodiscard]] PersistenceResult<bool> exercise_exists(sqlite3* db, std::string_view user_id,
                                                      std::string_view exercise_ref_id) {
  return row_exists(db,
                    "SELECT 1 FROM master_exercises WHERE id = ?2 "
                    "UNION ALL "
                    "SELECT 1 FROM user_exercise_overlays "
                    "WHERE user_id = ?1 AND exercise_ref_id = ?2 AND is_custom = 1"
                    "  AND TRIM(custom_primary_muscle_id, char(9, 10, 13, 32)) <> '' "
                    "UNION ALL "
                    "SELECT 1 FROM user_exercise_overlays o "
                    "JOIN master_exercises m"
                    "  ON m.id = COALESCE(o.master_exercise_id, o.exercise_ref_id) "
                    "WHERE o.user_id = ?1 AND o.exercise_ref_id = ?2 AND o.is_custom = 0 "
                    "LIMIT 1;",
                    user_id, exercise_ref_id);
}

template <typename ReplyT>
[[nodiscard]] ReplyT make_core_error_reply(const core::CoreError& error) {
  return make_field_error_reply<ReplyT>(error.source.value_or(std::string{}),
                                        std::string(core::to_string(error.code)),
                                        error.message.value_or(std::string{}));
}

template <typename ReplyT>
[[nodiscard]] ReplyT make_mesocycle_not_found_reply(const std::string& mesocycle_id) {
  return make_error_reply<ReplyT>(PersistenceErrorCode::kMesocycleNotFound,
                                  "mesocycle '" + mesocycle_id + "' not found");
}

// The rejection, if the session names a mesocycle or exercise the user does not have.
[[nodiscard]] std::optional<WorkoutSessionReply> check_session_references(
    sqlite3* db, const core::WorkoutSession& session) {
  const auto meso = mesocycle_exists(db, session.user_id, session.mesocycle_id);
  if (!meso.has_value()) {
    return make_error_reply<WorkoutSessionReply>(meso.error());
  }
  if (!*meso) {
    return make_mesocycle_not_found_reply<WorkoutSessionReply>(session.mesocycle_id);
  }

  std::unordered_set<std::string_view> known;
  for (std::size_t i = 0; i < session.exercises.size(); ++i) {
    const core::PerformedExercise& ex = session.exercises[i];
    for (const auto& [ref_id, field] :
         {std::pair{std::string_view(ex.planned_exercise_ref_id), "planned_exercise_ref_id"},
          std::pair{std::string_view(ex.actual_exercise_ref_id), "actual_exercise_ref_id"}}) {
      if (known.contains(ref_id)) {
        continue;
      }
      const auto exists = exercise_exists(db, session.user_id, ref_id);
      if (!exists.has_value()) {
        return make_error_reply<WorkoutSessionReply>(exists.error());
      }
      if (!*exists) {
        return make_field_error_reply<WorkoutSessionReply>(
            "workout_session.exercises[" + std::to_string(i) + "]." + field,
            "unknown_exercise_ref_id",
            "exercise_ref_id '" + std::string(ref_id) + "' not found in user catalog");
      }
      known.insert(ref_id);
    }
  }
  return std::nullopt;
}

// Inserts a session that is not stored yet. kAlreadyExists means a child ID
// belongs to another session.
[[nodiscard]] PersistenceResult<void> insert_session(sqlite3* db,
                                                     const core::WorkoutSession& sess) {
  auto ins_sess = prepare_stmt(db, sql_of("INSERT INTO workout_sessions(", kSessionColumns,
                                          ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);"));
  if (!ins_sess.has_value()) {
    return ws::unexpected_error(std::move(ins_sess.error()));
  }
  const std::string tags_json = nlohmann::json(sess.context_tags).dump();
  const std::optional<std::int32_t> readiness_int =
      sess.readiness_tag.has_value() ? std::optional<std::int32_t>(enum_to_int(*sess.readiness_tag))
                                     : std::nullopt;
  if (auto r = StmtBinder(db, ins_sess->get())
                   .text(sess.user_id)
                   .text(sess.id)
                   .text(sess.mesocycle_id)
                   .text(sess.split_day_id)
                   .i32(enum_to_int(sess.phase_tag))
                   .i64(sess.started_at_epoch_ms)
                   .opt_i64(sess.completed_at_epoch_ms)
                   .text(sess.device_id)
                   .i32(enum_to_int(sess.sync_status))
                   .opt_i32(readiness_int)
                   .text(tags_json)
                   .finish_step("insert workout_session failed");
      !r.has_value()) {
    return r;
  }
  if (auto r = insert_session_exercises(db, sess); !r.has_value()) {
    return r;
  }
  return insert_session_notes(db, sess);
}

[[nodiscard]] PersistenceResult<std::optional<core::ScheduleAdjustment>> load_adjustment(
    sqlite3* db, const std::string& user_id, const std::string& adjustment_id) {
  auto stmt = prepare_stmt(db, sql_of("SELECT ", kAdjustmentColumns,
                                      " FROM schedule_adjustments WHERE user_id = ? AND id = ?;"));
  if (!stmt.has_value()) {
    return ws::unexpected_error(std::move(stmt.error()));
  }
  if (auto r = StmtBinder(db, stmt->get()).text(user_id).text(adjustment_id).status();
      !r.has_value()) {
    return ws::unexpected_error(std::move(r.error()));
  }
  const int rc = sqlite3_step(stmt->get());
  if (rc == SQLITE_DONE) {
    return std::optional<core::ScheduleAdjustment>{};
  }
  if (rc != SQLITE_ROW) {
    return ws::unexpected_error(make_sqlite_error(db, rc, "reading schedule_adjustment failed"));
  }
  return std::optional<core::ScheduleAdjustment>{decode_adjustment_row(stmt->get())};
}

[[nodiscard]] PersistenceResult<void> insert_adjustment(sqlite3* db,
                                                        const core::ScheduleAdjustment& adj) {
  auto stmt = prepare_stmt(db, sql_of("INSERT INTO schedule_adjustments(", kAdjustmentColumns,
                                      ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);"));
  if (!stmt.has_value()) {
    return ws::unexpected_error(std::move(stmt.error()));
  }
  return StmtBinder(db, stmt->get())
      .text(adj.user_id)
      .text(adj.id)
      .text(adj.mesocycle_id)
      .text(adj.planned_split_day_id)
      .text(adj.occurred_date)
      .i32(enum_to_int(adj.kind))
      .i32(enum_to_int(adj.resolution_mode))
      .opt_text(adj.replaced_muscle_group_id)
      .opt_text(adj.substitute_muscle_group_id)
      .opt_text(adj.reason)
      .boolean(adj.apply_to_future_proposal_flag)
      .i64(adj.created_at_epoch_ms)
      .finish_step("insert schedule_adjustment failed");
}

// =============================================================================
// Hydration queries
// =============================================================================

// Reads exercise histories with one set of statements for the whole request.
class ExerciseHistoryReader {
 public:
  ExerciseHistoryReader(sqlite3* db, const std::string& user_id) : db_(db), user_id_(user_id) {}

  [[nodiscard]] PersistenceResult<void> prepare() {
    // CROSS JOIN keeps the search on the exercise index.
    if (auto r =
            prepare_into(entries_, sql_of("SELECT ", kPerformedExerciseColumns,
                                          ", ws.mesocycle_id, ws.split_day_id, ws.phase_tag,"
                                          "  ws.started_at_epoch_ms "
                                          "FROM performed_exercises pe "
                                          "CROSS JOIN workout_sessions ws "
                                          "WHERE pe.user_id = ? AND pe.actual_exercise_ref_id = ? "
                                          "  AND ws.user_id = pe.user_id AND ws.id = pe.session_id "
                                          "  AND EXISTS (SELECT 1 FROM performed_sets ps"
                                          "              WHERE ps.user_id = pe.user_id"
                                          "              AND ps.performed_exercise_id = pe.id) "
                                          "ORDER BY ws.started_at_epoch_ms DESC, ws.id DESC,"
                                          "  pe.execution_order DESC, pe.id DESC LIMIT ?;"));
        !r.has_value()) {
      return r;
    }
    if (auto r = prepare_into(sets_,
                              sql_of("SELECT ", kSetAndClusterColumns,
                                     " FROM performed_sets ps "
                                     "LEFT JOIN performed_set_clusters pc "
                                     "  ON pc.user_id = ps.user_id AND pc.performed_set_id = ps.id "
                                     "WHERE ps.user_id = ? AND ps.performed_exercise_id = ? "
                                     "ORDER BY ps.set_index, ps.id, pc.cluster_index;"));
        !r.has_value()) {
      return r;
    }
    return prepare_into(
        notes_, sql_of("SELECT ", kSessionNoteColumns,
                       " FROM session_log_notes sn "
                       "WHERE sn.user_id = ? AND sn.session_id = ? "
                       "  AND (sn.performed_exercise_id IS NULL OR sn.performed_exercise_id = ?) "
                       "ORDER BY sn.created_at_epoch_ms, sn.id;"));
  }

  // Newest first.
  [[nodiscard]] PersistenceResult<std::vector<ExerciseHistoryEntry>> read(
      const ExerciseHistoryLimit& wanted) {
    std::vector<ExerciseHistoryEntry> entries;
    if (auto r = StmtBinder(db_, entries_.get(), true)
                     .text(user_id_)
                     .text(wanted.exercise_ref_id)
                     .i32(wanted.limit)
                     .status();
        !r.has_value()) {
      return ws::unexpected_error(std::move(r.error()));
    }
    constexpr int kHeader = kPerformedExerciseColumnCount;
    int rc = SQLITE_OK;
    while ((rc = sqlite3_step(entries_.get())) == SQLITE_ROW) {
      auto ex = decode_performed_exercise_row(entries_.get());
      if (!ex.has_value()) {
        return ws::unexpected_error(std::move(ex.error()));
      }
      ExerciseHistoryEntry entry{
          .session_id = ex->session_id,
          .mesocycle_id = col_text(entries_.get(), kHeader),
          .split_day_id = col_text(entries_.get(), kHeader + 1),
          .phase_tag = int_to_enum<core::MesocyclePhase>(col_int(entries_.get(), kHeader + 2)),
          .started_at_epoch_ms = col_int64(entries_.get(), kHeader + 3),
          .exercise = std::move(*ex),
          .notes = {},
      };
      if (auto r = read_sets(entry.exercise); !r.has_value()) {
        return ws::unexpected_error(std::move(r.error()));
      }
      if (auto r = read_notes(entry); !r.has_value()) {
        return ws::unexpected_error(std::move(r.error()));
      }
      entries.push_back(std::move(entry));
    }
    if (rc != SQLITE_DONE) {
      return ws::unexpected_error(make_sqlite_error(db_, rc, "querying exercise history failed"));
    }
    return entries;
  }

 private:
  [[nodiscard]] PersistenceResult<void> prepare_into(StatementGuard& target,
                                                     const std::string& sql) {
    auto stmt = prepare_stmt(db_, sql);
    if (!stmt.has_value()) {
      return ws::unexpected_error(std::move(stmt.error()));
    }
    target = std::move(*stmt);
    return {};
  }

  [[nodiscard]] PersistenceResult<void> read_sets(core::PerformedExercise& ex) {
    if (auto r = StmtBinder(db_, sets_.get(), true).text(user_id_).text(ex.id).status();
        !r.has_value()) {
      return r;
    }
    int rc = SQLITE_OK;
    while ((rc = sqlite3_step(sets_.get())) == SQLITE_ROW) {
      if (ex.sets.empty() || col_text_view(sets_.get(), 0) != ex.sets.back().id) {
        ex.sets.push_back(decode_performed_set_row(sets_.get()));
      }
      append_cluster_row(sets_.get(), ex.sets.back());
    }
    if (rc != SQLITE_DONE) {
      return ws::unexpected_error(make_sqlite_error(db_, rc, "querying history sets failed"));
    }
    return {};
  }

  [[nodiscard]] PersistenceResult<void> read_notes(ExerciseHistoryEntry& entry) {
    if (auto r = StmtBinder(db_, notes_.get(), true)
                     .text(user_id_)
                     .text(entry.session_id)
                     .text(entry.exercise.id)
                     .status();
        !r.has_value()) {
      return r;
    }
    int rc = SQLITE_OK;
    while ((rc = sqlite3_step(notes_.get())) == SQLITE_ROW) {
      entry.notes.push_back(decode_session_note_row(notes_.get()));
    }
    if (rc != SQLITE_DONE) {
      return ws::unexpected_error(make_sqlite_error(db_, rc, "querying history notes failed"));
    }
    return {};
  }

  sqlite3* db_ = nullptr;
  const std::string& user_id_;
  StatementGuard entries_;
  StatementGuard sets_;
  StatementGuard notes_;
};

// Per exercise, the newest session holding a working set of it with a completed
// rep (as counts_as_working_set in lift_core), among those completed by as_of.
// The inner CROSS JOIN keeps SQLite from reading every cluster of the user.
[[nodiscard]] PersistenceResult<std::vector<LastWorkingSession>> load_last_working_sessions(
    sqlite3* db, const std::string& user_id, core::TimestampMs as_of_epoch_ms) {
  auto stmt =
      prepare_stmt(db,
                   "SELECT pe.actual_exercise_ref_id, ws.id "
                   "FROM performed_exercises pe "
                   "CROSS JOIN workout_sessions ws "
                   "WHERE pe.user_id = ? AND ws.user_id = pe.user_id AND ws.id = pe.session_id "
                   "  AND ws.completed_at_epoch_ms <= ? "
                   "  AND EXISTS (SELECT 1 FROM performed_sets ps "
                   "              CROSS JOIN performed_set_clusters pc "
                   "              WHERE ps.user_id = pe.user_id "
                   "                AND ps.performed_exercise_id = pe.id AND ps.set_kind = ? "
                   "                AND pc.user_id = ps.user_id AND pc.performed_set_id = ps.id "
                   "                AND pc.reps_completed > 0) "
                   "ORDER BY pe.actual_exercise_ref_id, ws.started_at_epoch_ms DESC, ws.id DESC;");
  if (!stmt.has_value()) {
    return ws::unexpected_error(std::move(stmt.error()));
  }
  if (auto r = StmtBinder(db, stmt->get())
                   .text(user_id)
                   .i64(as_of_epoch_ms)
                   .i32(enum_to_int(core::SetKind::kWorking))
                   .status();
      !r.has_value()) {
    return ws::unexpected_error(std::move(r.error()));
  }
  std::vector<LastWorkingSession> latest;
  int rc = SQLITE_OK;
  while ((rc = sqlite3_step(stmt->get())) == SQLITE_ROW) {
    if (latest.empty() || col_text_view(stmt->get(), 0) != latest.back().exercise_ref_id) {
      latest.push_back(LastWorkingSession{.exercise_ref_id = col_text(stmt->get(), 0),
                                          .session_id = col_text(stmt->get(), 1)});
    }
  }
  if (rc != SQLITE_DONE) {
    return ws::unexpected_error(make_sqlite_error(db, rc, "querying last working sets failed"));
  }
  return latest;
}

[[nodiscard]] PersistenceResult<std::optional<std::string>> newest_session_id(
    sqlite3* db, const std::string& user_id, const std::string& mesocycle_id,
    core::TimestampMs as_of_epoch_ms) {
  // Without the hint SQLite walks every session of the user in time order.
  auto stmt = prepare_stmt(db,
                           "SELECT id FROM workout_sessions "
                           "INDEXED BY idx_workout_sessions_user_mesocycle "
                           "WHERE user_id = ? AND mesocycle_id = ? AND completed_at_epoch_ms <= ? "
                           "ORDER BY started_at_epoch_ms DESC, id DESC LIMIT 1;");
  if (!stmt.has_value()) {
    return ws::unexpected_error(std::move(stmt.error()));
  }
  if (auto r =
          StmtBinder(db, stmt->get()).text(user_id).text(mesocycle_id).i64(as_of_epoch_ms).status();
      !r.has_value()) {
    return ws::unexpected_error(std::move(r.error()));
  }
  const int rc = sqlite3_step(stmt->get());
  if (rc == SQLITE_DONE) {
    return std::optional<std::string>{};
  }
  if (rc != SQLITE_ROW) {
    return ws::unexpected_error(make_sqlite_error(db, rc, "querying the newest session failed"));
  }
  return std::optional<std::string>{col_text(stmt->get(), 0)};
}

[[nodiscard]] PersistenceResult<std::optional<core::ScheduleAdjustment>> newest_skipped_day(
    sqlite3* db, const std::string& user_id, const std::string& mesocycle_id,
    core::TimestampMs as_of_epoch_ms) {
  auto stmt = prepare_stmt(db, sql_of("SELECT ", kAdjustmentColumns,
                                      " FROM schedule_adjustments "
                                      "WHERE user_id = ? AND mesocycle_id = ? AND kind = ? "
                                      "  AND created_at_epoch_ms <= ? "
                                      "ORDER BY created_at_epoch_ms DESC, id DESC LIMIT 1;"));
  if (!stmt.has_value()) {
    return ws::unexpected_error(std::move(stmt.error()));
  }
  if (auto r = StmtBinder(db, stmt->get())
                   .text(user_id)
                   .text(mesocycle_id)
                   .i32(enum_to_int(core::ScheduleAdjustmentKind::kSkippedDay))
                   .i64(as_of_epoch_ms)
                   .status();
      !r.has_value()) {
    return ws::unexpected_error(std::move(r.error()));
  }
  const int rc = sqlite3_step(stmt->get());
  if (rc == SQLITE_DONE) {
    return std::optional<core::ScheduleAdjustment>{};
  }
  if (rc != SQLITE_ROW) {
    return ws::unexpected_error(make_sqlite_error(db, rc, "querying skipped days failed"));
  }
  return std::optional<core::ScheduleAdjustment>{decode_adjustment_row(stmt->get())};
}

}  // namespace

SqliteStore::~SqliteStore() { [[maybe_unused]] const auto closed = close(); }

PersistenceResult<void> SqliteStore::open(const PersistenceOptions& options) {
  std::scoped_lock lock(mutex_);
  if (db_ != nullptr) {
    return ws::unexpected_error(PersistenceErrorCode::kInvalidArgument,
                                "sqlite store is already open", std::string(kErrorSource));
  }
  if (options.db_path.empty()) {
    return ws::unexpected_error(PersistenceErrorCode::kInvalidArgument, "db_path must not be empty",
                                std::string(kErrorSource));
  }

  try {
    const std::string path_str = options.db_path.string();
    if (options.create_parent_dirs && path_str != ":memory:") {
      const auto parent = options.db_path.parent_path();
      if (!parent.empty()) {
        std::error_code ec;
        std::filesystem::create_directories(parent, ec);
        if (ec) {
          return ws::unexpected_error(PersistenceErrorCode::kIoError,
                                      "failed to create parent directory: " + ec.message(),
                                      std::string(kErrorSource));
        }
      }
    }

    sqlite3* raw_db = nullptr;
    const int flags = SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_FULLMUTEX;
    const int rc = sqlite3_open_v2(path_str.c_str(), &raw_db, flags, nullptr);
    if (rc != SQLITE_OK) {
      auto err = make_sqlite_error(raw_db, rc, "sqlite3_open_v2 failed");
      if (raw_db != nullptr) {
        sqlite3_close_v2(raw_db);
      }
      return ws::unexpected_error(std::move(err));
    }

    db_ = raw_db;
    db_path_ = options.db_path;
    sqlite3_busy_timeout(db_, kBusyTimeoutMs);

    const std::string pragmas =
        "PRAGMA journal_mode = WAL;"
        "PRAGMA foreign_keys = ON;"
        "PRAGMA synchronous = NORMAL;"
        "PRAGMA busy_timeout = 5000;";
    auto pragma_res = exec_unlocked(pragmas);
    if (pragma_res.has_value()) {
      pragma_res = require_wal_mode(db_);
    }
    if (!pragma_res.has_value()) {
      sqlite3_close_v2(db_);
      db_ = nullptr;
      db_path_.clear();
      return pragma_res;
    }

    return {};
  } catch (const std::exception& ex) {
    if (db_ != nullptr) {
      sqlite3_close_v2(db_);
      db_ = nullptr;
      db_path_.clear();
    }
    return ws::unexpected_error(PersistenceErrorCode::kIoError,
                                std::string("unexpected error opening sqlite db: ") + ex.what(),
                                std::string(kErrorSource));
  }
}

PersistenceResult<void> SqliteStore::close() {
  std::scoped_lock lock(mutex_);
  if (db_ == nullptr) {
    return {};
  }
  const int rc = sqlite3_close_v2(db_);
  db_ = nullptr;
  db_path_.clear();
  if (rc != SQLITE_OK) {
    return ws::unexpected_error(PersistenceErrorCode::kDatabaseError,
                                std::string("sqlite3_close_v2 failed: ") + sqlite3_errstr(rc),
                                std::string(kErrorSource));
  }
  return {};
}

bool SqliteStore::is_open() const {
  std::scoped_lock lock(mutex_);
  return db_ != nullptr;
}

PersistenceResult<void> SqliteStore::exec_unlocked(const std::string& sql) {
  if (db_ == nullptr) {
    return ws::unexpected_error(PersistenceErrorCode::kNotRunning, "database is not open",
                                std::string(kErrorSource));
  }
  return exec_raw(db_, sql);
}

PersistenceResult<MigrationRunResult> SqliteStore::run_migrations(
    const std::filesystem::path& migrations_dir) {
  std::scoped_lock lock(mutex_);
  if (db_ == nullptr) {
    return ws::unexpected_error(PersistenceErrorCode::kNotRunning, "database is not open",
                                std::string(kErrorSource));
  }

  try {
    auto files_res = discover_migration_files(migrations_dir);
    if (!files_res.has_value()) {
      return ws::unexpected_error(std::move(files_res.error()));
    }
    if (auto ensure_res = exec_unlocked("CREATE TABLE IF NOT EXISTS schema_migrations ("
                                        "  version TEXT PRIMARY KEY,"
                                        "  applied_at_epoch_ms INTEGER NOT NULL"
                                        ");");
        !ensure_res.has_value()) {
      return ws::unexpected_error(std::move(ensure_res.error()));
    }
    auto applied_res = load_applied_migrations(db_);
    if (!applied_res.has_value()) {
      return ws::unexpected_error(std::move(applied_res.error()));
    }

    auto record_stmt_res = prepare_stmt(
        db_, "INSERT INTO schema_migrations(version, applied_at_epoch_ms) VALUES (?, ?);");
    if (!record_stmt_res.has_value()) {
      return ws::unexpected_error(std::move(record_stmt_res.error()));
    }

    MigrationRunResult run_result{};
    for (const auto& file_path : *files_res) {
      const std::string version = file_path.stem().string();
      if (applied_res->contains(version)) {
        continue;
      }
      auto applied_rec = apply_single_migration(db_, record_stmt_res->get(), file_path);
      if (!applied_rec.has_value()) {
        return ws::unexpected_error(std::move(applied_rec.error()));
      }
      applied_res->insert(version);
      run_result.newly_applied.push_back(std::move(*applied_rec));
    }

    auto latest_res = latest_migration_version_unlocked();
    if (!latest_res.has_value()) {
      return ws::unexpected_error(std::move(latest_res.error()));
    }
    run_result.latest_version = std::move(*latest_res);
    run_result.total_applied = applied_res->size();
    return run_result;
  } catch (const std::exception& ex) {
    return ws::unexpected_error(PersistenceErrorCode::kDatabaseError,
                                std::string("migration runner failed: ") + ex.what(),
                                std::string(kErrorSource));
  }
}

PersistenceResult<std::string> SqliteStore::pragma_string(std::string_view pragma_name) {
  std::scoped_lock lock(mutex_);
  if (db_ == nullptr) {
    return ws::unexpected_error(PersistenceErrorCode::kNotRunning, "database is not open",
                                std::string(kErrorSource));
  }
  if (!is_safe_pragma_identifier(pragma_name)) {
    return ws::unexpected_error(PersistenceErrorCode::kInvalidArgument, "invalid pragma identifier",
                                std::string(kErrorSource));
  }
  auto stmt_res = prepare_stmt(db_, "PRAGMA " + std::string(pragma_name) + ";");
  if (!stmt_res.has_value()) {
    return ws::unexpected_error(std::move(stmt_res.error()));
  }
  const int rc = sqlite3_step(stmt_res->get());
  if (rc != SQLITE_ROW) {
    return ws::unexpected_error(make_sqlite_error(db_, rc, "reading string PRAGMA failed"));
  }
  return col_text(stmt_res->get(), 0);
}

PersistenceResult<std::int64_t> SqliteStore::pragma_int(std::string_view pragma_name) {
  std::scoped_lock lock(mutex_);
  if (db_ == nullptr) {
    return ws::unexpected_error(PersistenceErrorCode::kNotRunning, "database is not open",
                                std::string(kErrorSource));
  }
  if (!is_safe_pragma_identifier(pragma_name)) {
    return ws::unexpected_error(PersistenceErrorCode::kInvalidArgument, "invalid pragma identifier",
                                std::string(kErrorSource));
  }
  auto stmt_res = prepare_stmt(db_, "PRAGMA " + std::string(pragma_name) + ";");
  if (!stmt_res.has_value()) {
    return ws::unexpected_error(std::move(stmt_res.error()));
  }
  const int rc = sqlite3_step(stmt_res->get());
  if (rc != SQLITE_ROW) {
    return ws::unexpected_error(make_sqlite_error(db_, rc, "reading int PRAGMA failed"));
  }
  return col_int64(stmt_res->get(), 0);
}

SeedMuscleGroupsReply SqliteStore::seed_muscle_groups(const SeedMuscleGroupsRequest& request) {
  std::scoped_lock lock(mutex_);
  if (db_ == nullptr) {
    return make_error_reply<SeedMuscleGroupsReply>(PersistenceErrorCode::kNotRunning,
                                                   "database is not open");
  }
  for (const auto& mg : request.muscle_groups) {
    if (mg.id.empty() || mg.name.empty()) {
      return make_error_reply<SeedMuscleGroupsReply>(PersistenceErrorCode::kInvalidArgument,
                                                     "muscle group id and name must not be empty");
    }
  }

  TransactionGuard tx(db_);
  if (auto beg = tx.begin(); !beg.has_value()) {
    return make_error_reply<SeedMuscleGroupsReply>(beg.error());
  }

  auto before_res = count_table_rows(db_, "SELECT COUNT(*) FROM muscle_groups;");
  if (!before_res.has_value()) {
    return make_error_reply<SeedMuscleGroupsReply>(before_res.error());
  }

  auto stmt_res = prepare_stmt(
      db_,
      "INSERT INTO muscle_groups("
      "  id, name, region, default_recovery_hours, default_min_freq_per_week,"
      "  default_max_freq_per_week"
      ") VALUES (?, ?, ?, ?, ?, ?) "
      "ON CONFLICT(id) DO UPDATE SET "
      "  name = excluded.name,"
      "  region = excluded.region,"
      "  default_recovery_hours = excluded.default_recovery_hours,"
      "  default_min_freq_per_week = excluded.default_min_freq_per_week,"
      "  default_max_freq_per_week = excluded.default_max_freq_per_week "
      "WHERE (name, region, default_recovery_hours, default_min_freq_per_week,"
      "       default_max_freq_per_week) IS NOT"
      "      (excluded.name, excluded.region, excluded.default_recovery_hours,"
      "       excluded.default_min_freq_per_week, excluded.default_max_freq_per_week);");
  if (!stmt_res.has_value()) {
    return make_error_reply<SeedMuscleGroupsReply>(stmt_res.error());
  }

  std::size_t written_count = 0;
  for (const auto& mg : request.muscle_groups) {
    auto res = StmtBinder(db_, stmt_res->get(), true)
                   .text(mg.id)
                   .text(mg.name)
                   .i32(enum_to_int(mg.region))
                   .i32(mg.default_recovery_hours)
                   .i32(mg.default_min_freq_per_week)
                   .i32(mg.default_max_freq_per_week)
                   .finish_step("seed muscle_group failed");
    if (!res.has_value()) {
      return make_error_reply<SeedMuscleGroupsReply>(res.error());
    }
    if (sqlite3_changes(db_) > 0) {
      ++written_count;
    }
  }

  auto total_res = count_table_rows(db_, "SELECT COUNT(*) FROM muscle_groups;");
  if (!total_res.has_value()) {
    return make_error_reply<SeedMuscleGroupsReply>(total_res.error());
  }
  if (auto com = tx.commit(); !com.has_value()) {
    return make_error_reply<SeedMuscleGroupsReply>(com.error());
  }

  const std::size_t inserted_count = *total_res - *before_res;
  return SeedMuscleGroupsReply{
      .ok = true,
      .error_code = PersistenceErrorCode::kNone,
      .error_message = {},
      .inserted_count = inserted_count,
      .total_count = *total_res,
      .updated_count = written_count - inserted_count,
  };
}

ListMuscleGroupsReply SqliteStore::list_muscle_groups() {
  std::scoped_lock lock(mutex_);
  if (db_ == nullptr) {
    return make_error_reply<ListMuscleGroupsReply>(PersistenceErrorCode::kNotRunning,
                                                   "database is not open");
  }

  auto stmt_res =
      prepare_stmt(db_,
                   "SELECT id, name, region, default_recovery_hours, default_min_freq_per_week,"
                   "       default_max_freq_per_week "
                   "FROM muscle_groups ORDER BY id ASC;");
  if (!stmt_res.has_value()) {
    return make_error_reply<ListMuscleGroupsReply>(stmt_res.error());
  }

  ListMuscleGroupsReply reply{};
  int rc = SQLITE_OK;
  while ((rc = sqlite3_step(stmt_res->get())) == SQLITE_ROW) {
    reply.muscle_groups.push_back(core::MuscleGroup{
        .id = col_text(stmt_res->get(), 0),
        .name = col_text(stmt_res->get(), 1),
        .region = int_to_enum<core::MuscleRegion>(col_int(stmt_res->get(), 2)),
        .default_recovery_hours = col_int(stmt_res->get(), 3),
        .default_min_freq_per_week = col_int(stmt_res->get(), 4),
        .default_max_freq_per_week = col_int(stmt_res->get(), 5),
    });
  }
  if (rc != SQLITE_DONE) {
    return make_error_reply<ListMuscleGroupsReply>(
        make_sqlite_error(db_, rc, "listing muscle_groups failed"));
  }
  reply.ok = true;
  return reply;
}

PersistenceResult<std::optional<core::MasterExercise>> SqliteStore::get_master_exercise_unlocked(
    const std::string& exercise_id) {
  auto stmt_res =
      prepare_stmt(db_,
                   "SELECT id, canonical_name, movement_pattern, equipment_category,"
                   "       primary_muscle_group_id, secondary_muscles_json, is_benchmark_eligible,"
                   "       biomechanical_profile, created_at_epoch_ms "
                   "FROM master_exercises WHERE id = ?;");
  if (!stmt_res.has_value()) {
    return ws::unexpected_error(std::move(stmt_res.error()));
  }
  if (auto r = StmtBinder(db_, stmt_res->get()).text(exercise_id).status(); !r.has_value()) {
    return ws::unexpected_error(std::move(r.error()));
  }
  const int rc = sqlite3_step(stmt_res->get());
  if (rc == SQLITE_DONE) {
    return std::optional<core::MasterExercise>{std::nullopt};
  }
  if (rc != SQLITE_ROW) {
    return ws::unexpected_error(make_sqlite_error(db_, rc, "get master_exercise failed"));
  }
  auto decoded = decode_master_exercise_row(stmt_res->get());
  if (!decoded.has_value()) {
    return ws::unexpected_error(std::move(decoded.error()));
  }
  return std::optional<core::MasterExercise>{std::move(*decoded)};
}

SeedMasterExercisesReply SqliteStore::seed_master_exercises(
    const SeedMasterExercisesRequest& request) {
  std::scoped_lock lock(mutex_);
  if (db_ == nullptr) {
    return make_error_reply<SeedMasterExercisesReply>(PersistenceErrorCode::kNotRunning,
                                                      "database is not open");
  }
  for (const auto& ex : request.exercises) {
    if (ex.id.empty() || ex.canonical_name.empty() || ex.primary_muscle_group_id.empty()) {
      return make_error_reply<SeedMasterExercisesReply>(
          PersistenceErrorCode::kInvalidArgument,
          "master exercise id, canonical_name, and primary_muscle_group_id must not be empty");
    }
  }

  TransactionGuard tx(db_);
  if (auto beg = tx.begin(); !beg.has_value()) {
    return make_error_reply<SeedMasterExercisesReply>(beg.error());
  }

  auto insert_stmt =
      prepare_stmt(db_,
                   "INSERT INTO master_exercises("
                   "  id, canonical_name, movement_pattern, equipment_category,"
                   "  primary_muscle_group_id, secondary_muscles_json, is_benchmark_eligible,"
                   "  biomechanical_profile, created_at_epoch_ms"
                   ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);");
  if (!insert_stmt.has_value()) {
    return make_error_reply<SeedMasterExercisesReply>(insert_stmt.error());
  }

  std::size_t inserted_count = 0;
  std::size_t skipped_count = 0;
  std::vector<std::string> conflicting_ids;
  for (const auto& ex : request.exercises) {
    auto existing_res = get_master_exercise_unlocked(ex.id);
    if (!existing_res.has_value()) {
      return make_error_reply<SeedMasterExercisesReply>(existing_res.error());
    }
    if (existing_res->has_value()) {
      // Append-only: the stored row wins over an edited seed entry.
      if (!master_exercise_immutable_fields_equal(**existing_res, ex)) {
        conflicting_ids.push_back(ex.id);
      }
      ++skipped_count;
      continue;
    }

    if (auto ins_res = insert_master_exercise_stmt(db_, insert_stmt->get(), ex);
        !ins_res.has_value()) {
      return make_error_reply<SeedMasterExercisesReply>(ins_res.error());
    }
    ++inserted_count;
  }

  auto total_res = count_table_rows(db_, "SELECT COUNT(*) FROM master_exercises;");
  if (!total_res.has_value()) {
    return make_error_reply<SeedMasterExercisesReply>(total_res.error());
  }
  if (auto com = tx.commit(); !com.has_value()) {
    return make_error_reply<SeedMasterExercisesReply>(com.error());
  }

  return SeedMasterExercisesReply{
      .ok = true,
      .error_code = PersistenceErrorCode::kNone,
      .error_message = {},
      .inserted_count = inserted_count,
      .skipped_count = skipped_count,
      .total_count = *total_res,
      .conflicting_ids = std::move(conflicting_ids),
  };
}

MasterExerciseReply SqliteStore::append_master_exercise(
    const AppendMasterExerciseRequest& request) {
  std::scoped_lock lock(mutex_);
  if (db_ == nullptr) {
    return make_error_reply<MasterExerciseReply>(PersistenceErrorCode::kNotRunning,
                                                 "database is not open");
  }
  const auto& ex = request.exercise;
  if (ex.id.empty() || ex.canonical_name.empty() || ex.primary_muscle_group_id.empty()) {
    return make_error_reply<MasterExerciseReply>(
        PersistenceErrorCode::kInvalidArgument,
        "master exercise id, canonical_name, and primary_muscle_group_id must not be empty");
  }

  TransactionGuard tx(db_);
  if (auto beg = tx.begin(); !beg.has_value()) {
    return make_error_reply<MasterExerciseReply>(beg.error());
  }

  auto existing_res = get_master_exercise_unlocked(ex.id);
  if (!existing_res.has_value()) {
    return make_error_reply<MasterExerciseReply>(existing_res.error());
  }
  if (existing_res->has_value()) {
    if (!master_exercise_immutable_fields_equal(**existing_res, ex)) {
      return make_error_reply<MasterExerciseReply>(
          PersistenceErrorCode::kImmutableViolation,
          "master_exercise '" + ex.id + "' is append-only and cannot be modified");
    }
    return make_error_reply<MasterExerciseReply>(PersistenceErrorCode::kAlreadyExists,
                                                 "master_exercise '" + ex.id + "' already exists");
  }

  auto insert_stmt =
      prepare_stmt(db_,
                   "INSERT INTO master_exercises("
                   "  id, canonical_name, movement_pattern, equipment_category,"
                   "  primary_muscle_group_id, secondary_muscles_json, is_benchmark_eligible,"
                   "  biomechanical_profile, created_at_epoch_ms"
                   ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);");
  if (!insert_stmt.has_value()) {
    return make_error_reply<MasterExerciseReply>(insert_stmt.error());
  }
  if (auto ins_res = insert_master_exercise_stmt(db_, insert_stmt->get(), ex);
      !ins_res.has_value()) {
    return make_error_reply<MasterExerciseReply>(ins_res.error());
  }

  if (auto com = tx.commit(); !com.has_value()) {
    return make_error_reply<MasterExerciseReply>(com.error());
  }

  return MasterExerciseReply{
      .ok = true,
      .error_code = PersistenceErrorCode::kNone,
      .error_message = {},
      .exercise = ex,
  };
}

MasterExerciseReply SqliteStore::get_master_exercise(const GetMasterExerciseRequest& request) {
  std::scoped_lock lock(mutex_);
  if (db_ == nullptr) {
    return make_error_reply<MasterExerciseReply>(PersistenceErrorCode::kNotRunning,
                                                 "database is not open");
  }
  if (request.exercise_id.empty()) {
    return make_error_reply<MasterExerciseReply>(PersistenceErrorCode::kInvalidArgument,
                                                 "exercise_id must not be empty");
  }

  auto res = get_master_exercise_unlocked(request.exercise_id);
  if (!res.has_value()) {
    return make_error_reply<MasterExerciseReply>(res.error());
  }
  if (!res->has_value()) {
    return make_error_reply<MasterExerciseReply>(
        PersistenceErrorCode::kNotFound, "master_exercise '" + request.exercise_id + "' not found");
  }
  return MasterExerciseReply{
      .ok = true,
      .error_code = PersistenceErrorCode::kNone,
      .error_message = {},
      .exercise = std::move(*res),
  };
}

ListMasterExercisesReply SqliteStore::list_master_exercises(
    const ListMasterExercisesRequest& request) {
  std::scoped_lock lock(mutex_);
  if (db_ == nullptr) {
    return make_error_reply<ListMasterExercisesReply>(PersistenceErrorCode::kNotRunning,
                                                      "database is not open");
  }

  std::string sql =
      "SELECT id, canonical_name, movement_pattern, equipment_category,"
      "       primary_muscle_group_id, secondary_muscles_json, is_benchmark_eligible,"
      "       biomechanical_profile, created_at_epoch_ms "
      "FROM master_exercises WHERE 1 = 1";
  const bool has_muscle = request.muscle_group_id.has_value() && !request.muscle_group_id->empty();
  const bool has_search = request.search_query.has_value() && !request.search_query->empty();
  if (has_muscle) {
    sql += " AND primary_muscle_group_id = ?";
  }
  if (has_search) {
    sql += " AND LOWER(canonical_name) LIKE ? ESCAPE '\\'";
  }
  sql += " ORDER BY canonical_name ASC, id ASC;";

  auto stmt_res = prepare_stmt(db_, sql);
  if (!stmt_res.has_value()) {
    return make_error_reply<ListMasterExercisesReply>(stmt_res.error());
  }

  StmtBinder binder(db_, stmt_res->get());
  if (has_muscle) {
    binder.text(*request.muscle_group_id);
  }
  if (has_search) {
    binder.text(escape_like_pattern(*request.search_query));
  }
  if (auto r = binder.status(); !r.has_value()) {
    return make_error_reply<ListMasterExercisesReply>(r.error());
  }

  ListMasterExercisesReply reply{};
  int rc = SQLITE_OK;
  while ((rc = sqlite3_step(stmt_res->get())) == SQLITE_ROW) {
    auto decoded = decode_master_exercise_row(stmt_res->get());
    if (!decoded.has_value()) {
      return make_error_reply<ListMasterExercisesReply>(decoded.error());
    }
    reply.exercises.push_back(std::move(*decoded));
  }
  if (rc != SQLITE_DONE) {
    return make_error_reply<ListMasterExercisesReply>(
        make_sqlite_error(db_, rc, "listing master_exercises failed"));
  }
  reply.ok = true;
  return reply;
}

UserExerciseOverlayReply SqliteStore::upsert_user_exercise_overlay(
    const UpsertUserExerciseOverlayRequest& request) {
  std::scoped_lock lock(mutex_);
  if (db_ == nullptr) {
    return make_error_reply<UserExerciseOverlayReply>(PersistenceErrorCode::kNotRunning,
                                                      "database is not open");
  }
  const auto& ov = request.overlay;
  if (ov.user_id.empty() || ov.exercise_ref_id.empty()) {
    return make_error_reply<UserExerciseOverlayReply>(
        PersistenceErrorCode::kInvalidArgument,
        "overlay user_id and exercise_ref_id must not be empty");
  }

  TransactionGuard tx(db_);
  if (auto beg = tx.begin(); !beg.has_value()) {
    return make_error_reply<UserExerciseOverlayReply>(beg.error());
  }

  auto stmt_res =
      prepare_stmt(db_,
                   "INSERT INTO user_exercise_overlays("
                   "  user_id, exercise_ref_id, master_exercise_id, is_custom, custom_name,"
                   "  custom_primary_muscle_id, custom_secondary_muscles_json,"
                   "  is_benchmark_eligible_override, is_archived, updated_at_epoch_ms, version"
                   ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) "
                   "ON CONFLICT(user_id, exercise_ref_id) DO UPDATE SET "
                   "  master_exercise_id = excluded.master_exercise_id,"
                   "  is_custom = excluded.is_custom,"
                   "  custom_name = excluded.custom_name,"
                   "  custom_primary_muscle_id = excluded.custom_primary_muscle_id,"
                   "  custom_secondary_muscles_json = excluded.custom_secondary_muscles_json,"
                   "  is_benchmark_eligible_override = excluded.is_benchmark_eligible_override,"
                   "  is_archived = excluded.is_archived,"
                   "  updated_at_epoch_ms = excluded.updated_at_epoch_ms,"
                   "  version = excluded.version "
                   "WHERE (excluded.version, excluded.updated_at_epoch_ms) >="
                   "      (user_exercise_overlays.version,"
                   "       user_exercise_overlays.updated_at_epoch_ms);");
  if (!stmt_res.has_value()) {
    return make_error_reply<UserExerciseOverlayReply>(stmt_res.error());
  }

  const std::string secondary_json = to_json(ov.custom_secondary_muscles).dump();
  auto step_res = StmtBinder(db_, stmt_res->get())
                      .text(ov.user_id)
                      .text(ov.exercise_ref_id)
                      .opt_text(ov.master_exercise_id)
                      .boolean(ov.is_custom)
                      .opt_text(ov.custom_name)
                      .opt_text(ov.custom_primary_muscle_id)
                      .text(secondary_json)
                      .opt_bool(ov.is_benchmark_eligible_override)
                      .boolean(ov.is_archived)
                      .i64(ov.updated_at_epoch_ms)
                      .i64(ov.version)
                      .finish_step("upsert user_exercise_overlay failed");
  if (!step_res.has_value()) {
    return make_error_reply<UserExerciseOverlayReply>(step_res.error());
  }

  auto sel_stmt = prepare_stmt(
      db_,
      "SELECT user_id, exercise_ref_id, master_exercise_id, is_custom, custom_name,"
      "       custom_primary_muscle_id, custom_secondary_muscles_json,"
      "       is_benchmark_eligible_override, is_archived, updated_at_epoch_ms, version "
      "FROM user_exercise_overlays WHERE user_id = ? AND exercise_ref_id = ?;");
  if (!sel_stmt.has_value()) {
    return make_error_reply<UserExerciseOverlayReply>(sel_stmt.error());
  }
  if (auto r = StmtBinder(db_, sel_stmt->get()).text(ov.user_id).text(ov.exercise_ref_id).status();
      !r.has_value()) {
    return make_error_reply<UserExerciseOverlayReply>(r.error());
  }
  const int rc = sqlite3_step(sel_stmt->get());
  if (rc != SQLITE_ROW) {
    return make_error_reply<UserExerciseOverlayReply>(
        make_sqlite_error(db_, rc, "re-reading user_exercise_overlay failed"));
  }
  auto stored = decode_overlay_row(sel_stmt->get());
  if (!stored.has_value()) {
    return make_error_reply<UserExerciseOverlayReply>(stored.error());
  }
  if (auto com = tx.commit(); !com.has_value()) {
    return make_error_reply<UserExerciseOverlayReply>(com.error());
  }

  const bool kept_newer = is_newer_than(*stored, ov);
  return UserExerciseOverlayReply{
      .ok = true,
      .error_code = PersistenceErrorCode::kNone,
      .error_message = {},
      .overlay = std::move(*stored),
      .kept_newer = kept_newer,
  };
}

ListUserExerciseOverlaysReply SqliteStore::list_user_exercise_overlays(
    const ListUserExerciseOverlaysRequest& request) {
  std::scoped_lock lock(mutex_);
  if (db_ == nullptr) {
    return make_error_reply<ListUserExerciseOverlaysReply>(PersistenceErrorCode::kNotRunning,
                                                           "database is not open");
  }
  if (request.user_id.empty()) {
    return make_error_reply<ListUserExerciseOverlaysReply>(PersistenceErrorCode::kInvalidArgument,
                                                           "user_id must not be empty");
  }

  std::string sql =
      "SELECT user_id, exercise_ref_id, master_exercise_id, is_custom, custom_name,"
      "       custom_primary_muscle_id, custom_secondary_muscles_json,"
      "       is_benchmark_eligible_override, is_archived, updated_at_epoch_ms, version "
      "FROM user_exercise_overlays WHERE user_id = ?";
  if (!request.include_archived) {
    sql += " AND is_archived = 0";
  }
  sql += " ORDER BY exercise_ref_id ASC;";

  auto stmt_res = prepare_stmt(db_, sql);
  if (!stmt_res.has_value()) {
    return make_error_reply<ListUserExerciseOverlaysReply>(stmt_res.error());
  }
  if (auto r = StmtBinder(db_, stmt_res->get()).text(request.user_id).status(); !r.has_value()) {
    return make_error_reply<ListUserExerciseOverlaysReply>(r.error());
  }

  ListUserExerciseOverlaysReply reply{};
  int rc = SQLITE_OK;
  while ((rc = sqlite3_step(stmt_res->get())) == SQLITE_ROW) {
    auto decoded = decode_overlay_row(stmt_res->get());
    if (!decoded.has_value()) {
      return make_error_reply<ListUserExerciseOverlaysReply>(decoded.error());
    }
    reply.overlays.push_back(std::move(*decoded));
  }
  if (rc != SQLITE_DONE) {
    return make_error_reply<ListUserExerciseOverlaysReply>(
        make_sqlite_error(db_, rc, "listing user_exercise_overlays failed"));
  }
  reply.ok = true;
  return reply;
}

EquipmentSetupProfileReply SqliteStore::save_equipment_setup_profile(
    const SaveEquipmentSetupProfileRequest& request) {
  std::scoped_lock lock(mutex_);
  if (db_ == nullptr) {
    return make_error_reply<EquipmentSetupProfileReply>(PersistenceErrorCode::kNotRunning,
                                                        "database is not open");
  }
  const auto& p = request.profile;
  if (p.id.empty() || p.user_id.empty() || p.exercise_ref_id.empty()) {
    return make_error_reply<EquipmentSetupProfileReply>(
        PersistenceErrorCode::kInvalidArgument,
        "equipment profile id, user_id, and exercise_ref_id must not be empty");
  }

  TransactionGuard tx(db_);
  if (auto beg = tx.begin(); !beg.has_value()) {
    return make_error_reply<EquipmentSetupProfileReply>(beg.error());
  }

  auto owner = stored_exercise_ref(db_,
                                   "SELECT exercise_ref_id FROM equipment_setup_profiles "
                                   "WHERE user_id = ? AND id = ?;",
                                   p.user_id, p.id);
  if (!owner.has_value()) {
    return make_error_reply<EquipmentSetupProfileReply>(owner.error());
  }
  if (owner->has_value() && **owner != p.exercise_ref_id) {
    return make_field_error_reply<EquipmentSetupProfileReply>(
        "equipment_setup_profile.exercise_ref_id", "immutable_field",
        "exercise_ref_id cannot change for an existing equipment profile");
  }

  auto stmt_res =
      prepare_stmt(db_,
                   "INSERT INTO equipment_setup_profiles("
                   "  user_id, id, exercise_ref_id, profile_name, is_default, attributes_json,"
                   "  load_increment_kg, updated_at_epoch_ms, version"
                   ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) "
                   "ON CONFLICT(user_id, id) DO UPDATE SET "
                   "  profile_name = excluded.profile_name,"
                   "  is_default = excluded.is_default,"
                   "  attributes_json = excluded.attributes_json,"
                   "  load_increment_kg = excluded.load_increment_kg,"
                   "  updated_at_epoch_ms = excluded.updated_at_epoch_ms,"
                   "  version = excluded.version "
                   "WHERE (excluded.version, excluded.updated_at_epoch_ms) >="
                   "      (equipment_setup_profiles.version,"
                   "       equipment_setup_profiles.updated_at_epoch_ms);");
  if (!stmt_res.has_value()) {
    return make_error_reply<EquipmentSetupProfileReply>(stmt_res.error());
  }

  const std::string attrs_json = to_json(p.attributes).dump();
  auto step_res = StmtBinder(db_, stmt_res->get())
                      .text(p.user_id)
                      .text(p.id)
                      .text(p.exercise_ref_id)
                      .text(p.profile_name)
                      .boolean(p.is_default)
                      .text(attrs_json)
                      .f64(p.load_increment_kg)
                      .i64(p.updated_at_epoch_ms)
                      .i64(p.version)
                      .finish_step("save equipment_setup_profile failed");
  if (!step_res.has_value()) {
    return make_error_reply<EquipmentSetupProfileReply>(step_res.error());
  }

  auto sel_stmt =
      prepare_stmt(db_,
                   "SELECT user_id, id, exercise_ref_id, profile_name, is_default, attributes_json,"
                   "       load_increment_kg, updated_at_epoch_ms, version "
                   "FROM equipment_setup_profiles WHERE user_id = ? AND id = ?;");
  if (!sel_stmt.has_value()) {
    return make_error_reply<EquipmentSetupProfileReply>(sel_stmt.error());
  }
  if (auto r = StmtBinder(db_, sel_stmt->get()).text(p.user_id).text(p.id).status();
      !r.has_value()) {
    return make_error_reply<EquipmentSetupProfileReply>(r.error());
  }
  const int rc = sqlite3_step(sel_stmt->get());
  if (rc != SQLITE_ROW) {
    return make_error_reply<EquipmentSetupProfileReply>(
        make_sqlite_error(db_, rc, "re-reading equipment_setup_profile failed"));
  }
  auto stored = decode_equipment_profile_row(sel_stmt->get());
  if (!stored.has_value()) {
    return make_error_reply<EquipmentSetupProfileReply>(stored.error());
  }
  const bool kept_newer = is_newer_than(*stored, p);

  // Only an applied write may take the default flag from siblings; each cleared
  // sibling becomes newer so an old copy of it cannot take the flag back.
  if (!kept_newer && p.is_default) {
    auto clear_stmt =
        prepare_stmt(db_,
                     "UPDATE equipment_setup_profiles SET is_default = 0, version = version + 1,"
                     "  updated_at_epoch_ms = MAX(updated_at_epoch_ms + 1, ?) "
                     "WHERE user_id = ? AND exercise_ref_id = ? AND id != ? AND is_default = 1;");
    if (!clear_stmt.has_value()) {
      return make_error_reply<EquipmentSetupProfileReply>(clear_stmt.error());
    }
    if (auto r = StmtBinder(db_, clear_stmt->get())
                     .i64(p.updated_at_epoch_ms)
                     .text(p.user_id)
                     .text(p.exercise_ref_id)
                     .text(p.id)
                     .finish_step("clearing default equipment profiles failed");
        !r.has_value()) {
      return make_error_reply<EquipmentSetupProfileReply>(r.error());
    }
  }

  if (auto com = tx.commit(); !com.has_value()) {
    return make_error_reply<EquipmentSetupProfileReply>(com.error());
  }

  return EquipmentSetupProfileReply{
      .ok = true,
      .error_code = PersistenceErrorCode::kNone,
      .error_message = {},
      .profile = std::move(*stored),
      .kept_newer = kept_newer,
  };
}

ListEquipmentSetupProfilesReply SqliteStore::list_equipment_setup_profiles(
    const ListEquipmentSetupProfilesRequest& request) {
  std::scoped_lock lock(mutex_);
  if (db_ == nullptr) {
    return make_error_reply<ListEquipmentSetupProfilesReply>(PersistenceErrorCode::kNotRunning,
                                                             "database is not open");
  }
  if (request.user_id.empty()) {
    return make_error_reply<ListEquipmentSetupProfilesReply>(PersistenceErrorCode::kInvalidArgument,
                                                             "user_id must not be empty");
  }

  const bool has_ex_ref = request.exercise_ref_id.has_value() && !request.exercise_ref_id->empty();
  std::string sql =
      "SELECT user_id, id, exercise_ref_id, profile_name, is_default, attributes_json,"
      "       load_increment_kg, updated_at_epoch_ms, version "
      "FROM equipment_setup_profiles WHERE user_id = ?";
  if (has_ex_ref) {
    sql += " AND exercise_ref_id = ?";
  }
  sql += " ORDER BY exercise_ref_id ASC, is_default DESC, profile_name ASC, id ASC;";

  auto stmt_res = prepare_stmt(db_, sql);
  if (!stmt_res.has_value()) {
    return make_error_reply<ListEquipmentSetupProfilesReply>(stmt_res.error());
  }
  StmtBinder binder(db_, stmt_res->get());
  binder.text(request.user_id);
  if (has_ex_ref) {
    binder.text(*request.exercise_ref_id);
  }
  if (auto r = binder.status(); !r.has_value()) {
    return make_error_reply<ListEquipmentSetupProfilesReply>(r.error());
  }

  ListEquipmentSetupProfilesReply reply{};
  int rc = SQLITE_OK;
  while ((rc = sqlite3_step(stmt_res->get())) == SQLITE_ROW) {
    auto decoded = decode_equipment_profile_row(stmt_res->get());
    if (!decoded.has_value()) {
      return make_error_reply<ListEquipmentSetupProfilesReply>(decoded.error());
    }
    reply.profiles.push_back(std::move(*decoded));
  }
  if (rc != SQLITE_DONE) {
    return make_error_reply<ListEquipmentSetupProfilesReply>(
        make_sqlite_error(db_, rc, "listing equipment_setup_profiles failed"));
  }
  reply.ok = true;
  return reply;
}

PinnedNoteReply SqliteStore::upsert_pinned_note(const UpsertPinnedNoteRequest& request) {
  std::scoped_lock lock(mutex_);
  if (db_ == nullptr) {
    return make_error_reply<PinnedNoteReply>(PersistenceErrorCode::kNotRunning,
                                             "database is not open");
  }
  const auto& n = request.note;
  if (n.id.empty() || n.user_id.empty() || n.exercise_ref_id.empty()) {
    return make_error_reply<PinnedNoteReply>(
        PersistenceErrorCode::kInvalidArgument,
        "pinned note id, user_id, and exercise_ref_id must not be empty");
  }

  TransactionGuard tx(db_);
  if (auto beg = tx.begin(); !beg.has_value()) {
    return make_error_reply<PinnedNoteReply>(beg.error());
  }

  auto owner = stored_exercise_ref(
      db_, "SELECT exercise_ref_id FROM pinned_notes WHERE user_id = ? AND id = ?;", n.user_id,
      n.id);
  if (!owner.has_value()) {
    return make_error_reply<PinnedNoteReply>(owner.error());
  }
  if (owner->has_value() && **owner != n.exercise_ref_id) {
    return make_field_error_reply<PinnedNoteReply>(
        "pinned_note.exercise_ref_id", "immutable_field",
        "exercise_ref_id cannot change for an existing pinned note");
  }

  auto stmt_res = prepare_stmt(
      db_,
      "INSERT INTO pinned_notes("
      "  user_id, id, exercise_ref_id, program_id, content, status, updated_at_epoch_ms, version"
      ") VALUES (?, ?, ?, ?, ?, ?, ?, ?) "
      "ON CONFLICT(user_id, id) DO UPDATE SET "
      "  program_id = excluded.program_id,"
      "  content = excluded.content,"
      "  status = excluded.status,"
      "  updated_at_epoch_ms = excluded.updated_at_epoch_ms,"
      "  version = excluded.version "
      "WHERE (excluded.version, excluded.updated_at_epoch_ms) >="
      "      (pinned_notes.version, pinned_notes.updated_at_epoch_ms);");
  if (!stmt_res.has_value()) {
    return make_error_reply<PinnedNoteReply>(stmt_res.error());
  }

  auto step_res = StmtBinder(db_, stmt_res->get())
                      .text(n.user_id)
                      .text(n.id)
                      .text(n.exercise_ref_id)
                      .opt_text(n.program_id)
                      .text(n.content)
                      .i32(enum_to_int(n.status))
                      .i64(n.updated_at_epoch_ms)
                      .i64(n.version)
                      .finish_step("upsert pinned_note failed");
  if (!step_res.has_value()) {
    return make_error_reply<PinnedNoteReply>(step_res.error());
  }

  auto sel_stmt = prepare_stmt(db_,
                               "SELECT user_id, id, exercise_ref_id, program_id, content, status,"
                               "       updated_at_epoch_ms, version "
                               "FROM pinned_notes WHERE user_id = ? AND id = ?;");
  if (!sel_stmt.has_value()) {
    return make_error_reply<PinnedNoteReply>(sel_stmt.error());
  }
  if (auto r = StmtBinder(db_, sel_stmt->get()).text(n.user_id).text(n.id).status();
      !r.has_value()) {
    return make_error_reply<PinnedNoteReply>(r.error());
  }
  const int rc = sqlite3_step(sel_stmt->get());
  if (rc != SQLITE_ROW) {
    return make_error_reply<PinnedNoteReply>(
        make_sqlite_error(db_, rc, "re-reading pinned_note failed"));
  }
  core::PinnedNote stored = decode_pinned_note_row(sel_stmt->get());
  if (auto com = tx.commit(); !com.has_value()) {
    return make_error_reply<PinnedNoteReply>(com.error());
  }

  const bool kept_newer = is_newer_than(stored, n);
  return PinnedNoteReply{
      .ok = true,
      .error_code = PersistenceErrorCode::kNone,
      .error_message = {},
      .note = std::move(stored),
      .kept_newer = kept_newer,
  };
}

PinnedNoteReply SqliteStore::dismiss_pinned_note(const DismissPinnedNoteRequest& request) {
  std::scoped_lock lock(mutex_);
  if (db_ == nullptr) {
    return make_error_reply<PinnedNoteReply>(PersistenceErrorCode::kNotRunning,
                                             "database is not open");
  }
  if (request.user_id.empty() || request.note_id.empty()) {
    return make_error_reply<PinnedNoteReply>(PersistenceErrorCode::kInvalidArgument,
                                             "user_id and note_id must not be empty");
  }

  TransactionGuard tx(db_);
  if (auto beg = tx.begin(); !beg.has_value()) {
    return make_error_reply<PinnedNoteReply>(beg.error());
  }

  auto upd_stmt = prepare_stmt(db_,
                               "UPDATE pinned_notes "
                               "SET status = ?, updated_at_epoch_ms = ?, version = version + 1 "
                               "WHERE user_id = ? AND id = ?;");
  if (!upd_stmt.has_value()) {
    return make_error_reply<PinnedNoteReply>(upd_stmt.error());
  }
  if (auto r = StmtBinder(db_, upd_stmt->get())
                   .i32(enum_to_int(core::PinnedNoteStatus::kDismissed))
                   .i64(request.updated_at_epoch_ms)
                   .text(request.user_id)
                   .text(request.note_id)
                   .finish_step("dismiss pinned_note failed");
      !r.has_value()) {
    return make_error_reply<PinnedNoteReply>(r.error());
  }
  if (sqlite3_changes(db_) == 0) {
    return make_error_reply<PinnedNoteReply>(PersistenceErrorCode::kNotFound,
                                             "pinned note '" + request.note_id + "' not found");
  }

  auto sel_stmt = prepare_stmt(db_,
                               "SELECT user_id, id, exercise_ref_id, program_id, content, status,"
                               "       updated_at_epoch_ms, version "
                               "FROM pinned_notes WHERE user_id = ? AND id = ?;");
  if (!sel_stmt.has_value()) {
    return make_error_reply<PinnedNoteReply>(sel_stmt.error());
  }
  if (auto r =
          StmtBinder(db_, sel_stmt->get()).text(request.user_id).text(request.note_id).status();
      !r.has_value()) {
    return make_error_reply<PinnedNoteReply>(r.error());
  }
  const int rc = sqlite3_step(sel_stmt->get());
  if (rc != SQLITE_ROW) {
    return make_error_reply<PinnedNoteReply>(
        make_sqlite_error(db_, rc, "re-reading dismissed pinned_note failed"));
  }
  core::PinnedNote updated = decode_pinned_note_row(sel_stmt->get());

  if (auto com = tx.commit(); !com.has_value()) {
    return make_error_reply<PinnedNoteReply>(com.error());
  }

  return PinnedNoteReply{
      .ok = true,
      .error_code = PersistenceErrorCode::kNone,
      .error_message = {},
      .note = std::move(updated),
  };
}

ListPinnedNotesReply SqliteStore::list_pinned_notes(const ListPinnedNotesRequest& request) {
  std::scoped_lock lock(mutex_);
  if (db_ == nullptr) {
    return make_error_reply<ListPinnedNotesReply>(PersistenceErrorCode::kNotRunning,
                                                  "database is not open");
  }
  if (request.user_id.empty()) {
    return make_error_reply<ListPinnedNotesReply>(PersistenceErrorCode::kInvalidArgument,
                                                  "user_id must not be empty");
  }

  const bool has_ex_ref = request.exercise_ref_id.has_value() && !request.exercise_ref_id->empty();
  std::string sql =
      "SELECT user_id, id, exercise_ref_id, program_id, content, status,"
      "       updated_at_epoch_ms, version "
      "FROM pinned_notes WHERE user_id = ?";
  if (has_ex_ref) {
    sql += " AND exercise_ref_id = ?";
  }
  if (!request.include_dismissed) {
    sql += " AND status != ?";
  }
  sql += " ORDER BY updated_at_epoch_ms DESC, id ASC;";

  auto stmt_res = prepare_stmt(db_, sql);
  if (!stmt_res.has_value()) {
    return make_error_reply<ListPinnedNotesReply>(stmt_res.error());
  }
  StmtBinder binder(db_, stmt_res->get());
  binder.text(request.user_id);
  if (has_ex_ref) {
    binder.text(*request.exercise_ref_id);
  }
  if (!request.include_dismissed) {
    binder.i32(enum_to_int(core::PinnedNoteStatus::kDismissed));
  }
  if (auto r = binder.status(); !r.has_value()) {
    return make_error_reply<ListPinnedNotesReply>(r.error());
  }

  ListPinnedNotesReply reply{};
  int rc = SQLITE_OK;
  while ((rc = sqlite3_step(stmt_res->get())) == SQLITE_ROW) {
    reply.notes.push_back(decode_pinned_note_row(stmt_res->get()));
  }
  if (rc != SQLITE_DONE) {
    return make_error_reply<ListPinnedNotesReply>(
        make_sqlite_error(db_, rc, "listing pinned_notes failed"));
  }
  reply.ok = true;
  return reply;
}

ProgramReply SqliteStore::save_program(const SaveProgramRequest& request) {
  std::scoped_lock lock(mutex_);
  if (db_ == nullptr) {
    return make_error_reply<ProgramReply>(PersistenceErrorCode::kNotRunning,
                                          "database is not open");
  }
  core::Program prog = request.program;
  if (auto v = validate_program_input(prog); !v.has_value()) {
    return make_error_reply<ProgramReply>(v.error());
  }

  TransactionGuard tx(db_);
  if (auto beg = tx.begin(); !beg.has_value()) {
    return make_error_reply<ProgramReply>(beg.error());
  }

  auto existing = get_program_unlocked(prog.user_id, prog.id);
  if (!existing.has_value()) {
    return make_error_reply<ProgramReply>(existing.error());
  }
  const std::optional<core::Program>& stored = *existing;

  const auto saved_reply = [this, &tx](const std::string& user_id,
                                       const std::string& program_id) -> ProgramReply {
    auto fetched = get_program_unlocked(user_id, program_id);
    if (!fetched.has_value()) {
      return make_error_reply<ProgramReply>(fetched.error());
    }
    auto cycles = list_mesocycles_unlocked(user_id, program_id);
    if (!cycles.has_value()) {
      return make_error_reply<ProgramReply>(cycles.error());
    }
    if (auto com = tx.commit(); !com.has_value()) {
      return make_error_reply<ProgramReply>(com.error());
    }
    ProgramReply reply{};
    reply.ok = true;
    reply.program = std::move(*fetched);
    reply.mesocycles = std::move(*cycles);
    return reply;
  };

  auto replayed = claim_next_version(stored, prog);
  if (!replayed.has_value()) {
    return make_error_reply<ProgramReply>(replayed.error());
  }
  if (*replayed) {
    return saved_reply(prog.user_id, prog.id);
  }

  if (auto rejected = check_mesocycle_change(db_, prog, stored); rejected.has_value()) {
    return std::move(*rejected);
  }

  const std::optional<std::string> active_meso_id =
      prog.active_mesocycle.has_value() ? std::optional<std::string>(prog.active_mesocycle->id)
                                        : std::nullopt;
  auto prog_stmt =
      prepare_stmt(db_,
                   "INSERT INTO programs("
                   "  user_id, id, name, goal, status, history_window_x, active_mesocycle_id,"
                   "  created_at_epoch_ms, updated_at_epoch_ms, version"
                   ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) "
                   "ON CONFLICT(user_id, id) DO UPDATE SET "
                   "  name = excluded.name,"
                   "  goal = excluded.goal,"
                   "  status = excluded.status,"
                   "  history_window_x = excluded.history_window_x,"
                   "  active_mesocycle_id = excluded.active_mesocycle_id,"
                   "  updated_at_epoch_ms = excluded.updated_at_epoch_ms,"
                   "  version = excluded.version;");
  if (!prog_stmt.has_value()) {
    return make_error_reply<ProgramReply>(prog_stmt.error());
  }
  if (auto r = StmtBinder(db_, prog_stmt->get())
                   .text(prog.user_id)
                   .text(prog.id)
                   .text(prog.name)
                   .text(prog.goal)
                   .i32(enum_to_int(prog.status))
                   .i32(prog.history_window_x)
                   .opt_text(active_meso_id)
                   .i64(prog.created_at_epoch_ms)
                   .i64(prog.updated_at_epoch_ms)
                   .i64(prog.version)
                   .finish_step("upsert program failed");
      !r.has_value()) {
    return make_error_reply<ProgramReply>(r.error());
  }

  if (auto r = replace_program_split_days(db_, prog); !r.has_value()) {
    return make_error_reply<ProgramReply>(r.error());
  }
  if (prog.active_mesocycle.has_value()) {
    if (auto r = upsert_program_mesocycle(db_, prog, *prog.active_mesocycle); !r.has_value()) {
      return make_error_reply<ProgramReply>(r.error());
    }
  }

  return saved_reply(prog.user_id, prog.id);
}

PersistenceResult<std::optional<core::Program>> SqliteStore::get_program_unlocked(
    const std::string& user_id, const std::string& program_id) {
  auto prog_stmt =
      prepare_stmt(db_,
                   "SELECT user_id, id, name, goal, status, history_window_x, active_mesocycle_id,"
                   "       created_at_epoch_ms, updated_at_epoch_ms, version "
                   "FROM programs WHERE user_id = ? AND id = ?;");
  if (!prog_stmt.has_value()) {
    return ws::unexpected_error(std::move(prog_stmt.error()));
  }
  if (auto r = StmtBinder(db_, prog_stmt->get()).text(user_id).text(program_id).status();
      !r.has_value()) {
    return ws::unexpected_error(std::move(r.error()));
  }
  const int rc = sqlite3_step(prog_stmt->get());
  if (rc == SQLITE_DONE) {
    return std::optional<core::Program>{std::nullopt};
  }
  if (rc != SQLITE_ROW) {
    return ws::unexpected_error(make_sqlite_error(db_, rc, "get program failed"));
  }

  core::Program program{
      .id = col_text(prog_stmt->get(), 1),
      .user_id = col_text(prog_stmt->get(), 0),
      .name = col_text(prog_stmt->get(), 2),
      .goal = col_text(prog_stmt->get(), 3),
      .status = int_to_enum<core::ProgramStatus>(col_int(prog_stmt->get(), 4)),
      .history_window_x = col_int(prog_stmt->get(), 5),
      .created_at_epoch_ms = col_int64(prog_stmt->get(), 7),
      .updated_at_epoch_ms = col_int64(prog_stmt->get(), 8),
      .split_days = {},
      .active_mesocycle = std::nullopt,
      .version = col_int64(prog_stmt->get(), 9),
  };
  const std::optional<std::string> active_meso_id = col_optional_text(prog_stmt->get(), 6);

  std::unordered_map<std::string, std::size_t> day_index_by_id;
  if (auto r =
          load_program_split_days(db_, user_id, program_id, program.split_days, day_index_by_id);
      !r.has_value()) {
    return ws::unexpected_error(std::move(r.error()));
  }
  if (auto r = load_program_slots(db_, user_id, program_id, day_index_by_id, program.split_days);
      !r.has_value()) {
    return ws::unexpected_error(std::move(r.error()));
  }

  if (active_meso_id.has_value()) {
    auto meso_res = get_mesocycle_unlocked(user_id, program_id, *active_meso_id);
    if (!meso_res.has_value()) {
      return ws::unexpected_error(std::move(meso_res.error()));
    }
    program.active_mesocycle = std::move(*meso_res);
  }

  return std::optional<core::Program>{std::move(program)};
}

PersistenceResult<std::optional<core::Mesocycle>> SqliteStore::get_mesocycle_unlocked(
    const std::string& user_id, const std::string& program_id, const std::string& mesocycle_id) {
  auto stmt_res =
      prepare_stmt(db_,
                   "SELECT user_id, id, program_id, cycle_number, current_phase,"
                   "       initial_weeks, intense_weeks, deload_weeks, benchmark_weeks,"
                   "       start_date_epoch_ms, end_date_epoch_ms, benchmark_discontinuous "
                   "FROM mesocycles WHERE user_id = ? AND program_id = ? AND id = ?;");
  if (!stmt_res.has_value()) {
    return ws::unexpected_error(std::move(stmt_res.error()));
  }
  if (auto r = StmtBinder(db_, stmt_res->get())
                   .text(user_id)
                   .text(program_id)
                   .text(mesocycle_id)
                   .status();
      !r.has_value()) {
    return ws::unexpected_error(std::move(r.error()));
  }
  const int rc = sqlite3_step(stmt_res->get());
  if (rc == SQLITE_DONE) {
    return std::optional<core::Mesocycle>{std::nullopt};
  }
  if (rc != SQLITE_ROW) {
    return ws::unexpected_error(make_sqlite_error(db_, rc, "loading mesocycle failed"));
  }
  return std::optional<core::Mesocycle>{decode_mesocycle_row(stmt_res->get())};
}

PersistenceResult<std::vector<core::Mesocycle>> SqliteStore::list_mesocycles_unlocked(
    const std::string& user_id, const std::string& program_id) {
  auto stmt_res =
      prepare_stmt(db_,
                   "SELECT user_id, id, program_id, cycle_number, current_phase,"
                   "       initial_weeks, intense_weeks, deload_weeks, benchmark_weeks,"
                   "       start_date_epoch_ms, end_date_epoch_ms, benchmark_discontinuous "
                   "FROM mesocycles WHERE user_id = ? AND program_id = ? "
                   "ORDER BY cycle_number ASC, start_date_epoch_ms ASC, id ASC;");
  if (!stmt_res.has_value()) {
    return ws::unexpected_error(std::move(stmt_res.error()));
  }
  if (auto r = StmtBinder(db_, stmt_res->get()).text(user_id).text(program_id).status();
      !r.has_value()) {
    return ws::unexpected_error(std::move(r.error()));
  }
  std::vector<core::Mesocycle> cycles;
  int rc = SQLITE_OK;
  while ((rc = sqlite3_step(stmt_res->get())) == SQLITE_ROW) {
    cycles.push_back(decode_mesocycle_row(stmt_res->get()));
  }
  if (rc != SQLITE_DONE) {
    return ws::unexpected_error(make_sqlite_error(db_, rc, "listing mesocycles failed"));
  }
  return cycles;
}

ProgramReply SqliteStore::get_program(const GetProgramRequest& request) {
  std::scoped_lock lock(mutex_);
  if (db_ == nullptr) {
    return make_error_reply<ProgramReply>(PersistenceErrorCode::kNotRunning,
                                          "database is not open");
  }
  if (request.user_id.empty() || request.program_id.empty()) {
    return make_error_reply<ProgramReply>(PersistenceErrorCode::kInvalidArgument,
                                          "user_id and program_id must not be empty");
  }
  auto res = get_program_unlocked(request.user_id, request.program_id);
  if (!res.has_value()) {
    return make_error_reply<ProgramReply>(res.error());
  }
  if (!res->has_value()) {
    return make_error_reply<ProgramReply>(PersistenceErrorCode::kNotFound,
                                          "program '" + request.program_id + "' not found");
  }
  auto cycles = list_mesocycles_unlocked(request.user_id, request.program_id);
  if (!cycles.has_value()) {
    return make_error_reply<ProgramReply>(cycles.error());
  }
  return ProgramReply{
      .ok = true,
      .error_code = PersistenceErrorCode::kNone,
      .error_message = {},
      .program = std::move(*res),
      .mesocycles = std::move(*cycles),
  };
}

namespace {

[[nodiscard]] PersistenceResult<void> attach_program_days_and_slots(
    sqlite3* db, const std::string& user_id,
    const std::unordered_map<std::string, std::size_t>& prog_idx_by_id,
    std::vector<core::Program>& programs) {
  std::unordered_map<std::string, std::pair<std::size_t, std::size_t>> day_loc_by_id;
  {
    auto days_stmt =
        prepare_stmt(db,
                     "SELECT id, program_id, day_index, name, target_muscle_group_ids_json "
                     "FROM workout_split_days WHERE user_id = ? "
                     "ORDER BY program_id ASC, day_index ASC, id ASC;");
    if (!days_stmt.has_value()) {
      return ws::unexpected_error(std::move(days_stmt.error()));
    }
    if (auto r = StmtBinder(db, days_stmt->get()).text(user_id).status(); !r.has_value()) {
      return r;
    }
    int drc = SQLITE_OK;
    while ((drc = sqlite3_step(days_stmt->get())) == SQLITE_ROW) {
      const std::string prog_id = col_text(days_stmt->get(), 1);
      const auto pit = prog_idx_by_id.find(prog_id);
      if (pit == prog_idx_by_id.end()) {
        continue;
      }
      auto muscles_res =
          parse_string_array_json(col_text(days_stmt->get(), 4), "target_muscle_group_ids_json");
      if (!muscles_res.has_value()) {
        return ws::unexpected_error(std::move(muscles_res.error()));
      }
      core::WorkoutSplitDay day{
          .id = col_text(days_stmt->get(), 0),
          .program_id = prog_id,
          .day_index = col_int(days_stmt->get(), 2),
          .name = col_text(days_stmt->get(), 3),
          .target_muscle_group_ids = std::move(*muscles_res),
          .slots = {},
      };
      const std::size_t p_idx = pit->second;
      const std::size_t d_idx = programs[p_idx].split_days.size();
      day_loc_by_id.emplace(day.id, std::make_pair(p_idx, d_idx));
      programs[p_idx].split_days.push_back(std::move(day));
    }
    if (drc != SQLITE_DONE) {
      return ws::unexpected_error(make_sqlite_error(db, drc, "bulk loading split days failed"));
    }
  }

  if (day_loc_by_id.empty()) {
    return {};
  }

  auto slots_stmt =
      prepare_stmt(db,
                   "SELECT user_id, id, split_day_id, order_index, exercise_ref_id,"
                   "       equipment_profile_id, structural_type, superset_group_id, is_benchmark,"
                   "       planned_warmups_json, target_sets, target_rep_spec_kind, target_rep_min,"
                   "       target_rep_max, target_total_rep_pool, starting_weight_kg, weight_unit,"
                   "       default_intensifier, program_comments "
                   "FROM program_exercise_slots WHERE user_id = ? "
                   "ORDER BY split_day_id ASC, order_index ASC, id ASC;");
  if (!slots_stmt.has_value()) {
    return ws::unexpected_error(std::move(slots_stmt.error()));
  }
  if (auto r = StmtBinder(db, slots_stmt->get()).text(user_id).status(); !r.has_value()) {
    return r;
  }
  int src = SQLITE_OK;
  while ((src = sqlite3_step(slots_stmt->get())) == SQLITE_ROW) {
    auto slot_res = decode_slot_row(slots_stmt->get());
    if (!slot_res.has_value()) {
      return ws::unexpected_error(std::move(slot_res.error()));
    }
    if (const auto dit = day_loc_by_id.find(slot_res->split_day_id); dit != day_loc_by_id.end()) {
      programs[dit->second.first].split_days[dit->second.second].slots.push_back(
          std::move(*slot_res));
    }
  }
  if (src != SQLITE_DONE) {
    return ws::unexpected_error(make_sqlite_error(db, src, "bulk loading slots failed"));
  }
  return {};
}

[[nodiscard]] PersistenceResult<void> attach_program_mesocycles(
    sqlite3* db, const std::string& user_id,
    const std::unordered_map<std::string, std::size_t>& prog_idx_by_id,
    const std::vector<std::optional<std::string>>& active_meso_ids,
    std::vector<core::Program>& programs) {
  auto meso_stmt =
      prepare_stmt(db,
                   "SELECT user_id, id, program_id, cycle_number, current_phase,"
                   "       initial_weeks, intense_weeks, deload_weeks, benchmark_weeks,"
                   "       start_date_epoch_ms, end_date_epoch_ms, benchmark_discontinuous "
                   "FROM mesocycles WHERE user_id = ?;");
  if (!meso_stmt.has_value()) {
    return ws::unexpected_error(std::move(meso_stmt.error()));
  }
  if (auto r = StmtBinder(db, meso_stmt->get()).text(user_id).status(); !r.has_value()) {
    return r;
  }
  int mrc = SQLITE_OK;
  while ((mrc = sqlite3_step(meso_stmt->get())) == SQLITE_ROW) {
    core::Mesocycle meso = decode_mesocycle_row(meso_stmt->get());
    const auto pit = prog_idx_by_id.find(meso.program_id);
    if (pit == prog_idx_by_id.end()) {
      continue;
    }
    const std::size_t p_idx = pit->second;
    const auto& active_id = active_meso_ids[p_idx];
    if (active_id.has_value() && *active_id == meso.id) {
      programs[p_idx].active_mesocycle = std::move(meso);
    }
  }
  if (mrc != SQLITE_DONE) {
    return ws::unexpected_error(make_sqlite_error(db, mrc, "bulk loading mesocycles failed"));
  }
  return {};
}

}  // namespace

PersistenceResult<std::vector<core::Program>> SqliteStore::list_programs_unlocked(
    const std::string& user_id, bool include_archived) {
  std::string sql =
      "SELECT user_id, id, name, goal, status, history_window_x, active_mesocycle_id,"
      "       created_at_epoch_ms, updated_at_epoch_ms, version "
      "FROM programs WHERE user_id = ?";
  if (!include_archived) {
    sql += " AND status != ?";
  }
  sql += " ORDER BY updated_at_epoch_ms DESC, id ASC;";

  auto prog_stmt = prepare_stmt(db_, sql);
  if (!prog_stmt.has_value()) {
    return ws::unexpected_error(std::move(prog_stmt.error()));
  }
  StmtBinder binder(db_, prog_stmt->get());
  binder.text(user_id);
  if (!include_archived) {
    binder.i32(enum_to_int(core::ProgramStatus::kArchived));
  }
  if (auto r = binder.status(); !r.has_value()) {
    return ws::unexpected_error(std::move(r.error()));
  }

  std::vector<core::Program> programs;
  std::unordered_map<std::string, std::size_t> prog_idx_by_id;
  std::vector<std::optional<std::string>> active_meso_ids;

  int rc = SQLITE_OK;
  while ((rc = sqlite3_step(prog_stmt->get())) == SQLITE_ROW) {
    core::Program program{
        .id = col_text(prog_stmt->get(), 1),
        .user_id = col_text(prog_stmt->get(), 0),
        .name = col_text(prog_stmt->get(), 2),
        .goal = col_text(prog_stmt->get(), 3),
        .status = int_to_enum<core::ProgramStatus>(col_int(prog_stmt->get(), 4)),
        .history_window_x = col_int(prog_stmt->get(), 5),
        .created_at_epoch_ms = col_int64(prog_stmt->get(), 7),
        .updated_at_epoch_ms = col_int64(prog_stmt->get(), 8),
        .split_days = {},
        .active_mesocycle = std::nullopt,
        .version = col_int64(prog_stmt->get(), 9),
    };
    prog_idx_by_id.emplace(program.id, programs.size());
    active_meso_ids.push_back(col_optional_text(prog_stmt->get(), 6));
    programs.push_back(std::move(program));
  }
  if (rc != SQLITE_DONE) {
    return ws::unexpected_error(make_sqlite_error(db_, rc, "listing programs failed"));
  }
  if (programs.empty()) {
    return programs;
  }

  if (auto r = attach_program_days_and_slots(db_, user_id, prog_idx_by_id, programs);
      !r.has_value()) {
    return ws::unexpected_error(std::move(r.error()));
  }
  if (auto r = attach_program_mesocycles(db_, user_id, prog_idx_by_id, active_meso_ids, programs);
      !r.has_value()) {
    return ws::unexpected_error(std::move(r.error()));
  }

  return programs;
}

ListProgramsReply SqliteStore::list_programs(const ListProgramsRequest& request) {
  std::scoped_lock lock(mutex_);
  if (db_ == nullptr) {
    return make_error_reply<ListProgramsReply>(PersistenceErrorCode::kNotRunning,
                                               "database is not open");
  }
  if (request.user_id.empty()) {
    return make_error_reply<ListProgramsReply>(PersistenceErrorCode::kInvalidArgument,
                                               "user_id must not be empty");
  }

  auto res = list_programs_unlocked(request.user_id, request.include_archived);
  if (!res.has_value()) {
    return make_error_reply<ListProgramsReply>(res.error());
  }
  return ListProgramsReply{
      .ok = true,
      .error_code = PersistenceErrorCode::kNone,
      .error_message = {},
      .programs = std::move(*res),
  };
}

// Children go with the programs row through ON DELETE CASCADE. Logged history has
// no foreign key to it, so a program with any is refused.
DeleteProgramReply SqliteStore::delete_program(const DeleteProgramRequest& request) {
  std::scoped_lock lock(mutex_);
  if (db_ == nullptr) {
    return make_error_reply<DeleteProgramReply>(PersistenceErrorCode::kNotRunning,
                                                "database is not open");
  }
  if (request.user_id.empty() || request.program_id.empty()) {
    return make_error_reply<DeleteProgramReply>(PersistenceErrorCode::kInvalidArgument,
                                                "user_id and program_id must not be empty");
  }

  TransactionGuard tx(db_);
  if (auto beg = tx.begin(); !beg.has_value()) {
    return make_error_reply<DeleteProgramReply>(beg.error());
  }

  auto ver_stmt = prepare_stmt(db_, "SELECT version FROM programs WHERE user_id = ? AND id = ?;");
  if (!ver_stmt.has_value()) {
    return make_error_reply<DeleteProgramReply>(ver_stmt.error());
  }
  if (auto r =
          StmtBinder(db_, ver_stmt->get()).text(request.user_id).text(request.program_id).status();
      !r.has_value()) {
    return make_error_reply<DeleteProgramReply>(r.error());
  }
  int rc = sqlite3_step(ver_stmt->get());
  if (rc == SQLITE_DONE) {
    return make_error_reply<DeleteProgramReply>(PersistenceErrorCode::kNotFound,
                                                "program '" + request.program_id + "' not found");
  }
  if (rc != SQLITE_ROW) {
    return make_error_reply<DeleteProgramReply>(
        make_sqlite_error(db_, rc, "reading program version failed"));
  }
  const std::int64_t stored_version = sqlite3_column_int64(ver_stmt->get(), 0);
  if (stored_version != request.version) {
    return make_error_reply<DeleteProgramReply>(
        PersistenceErrorCode::kVersionConflict,
        "program '" + request.program_id + "' was changed since it was loaded (stored version " +
            std::to_string(stored_version) + ", request version " +
            std::to_string(request.version) + ")");
  }

  auto hist_stmt =
      prepare_stmt(db_,
                   "SELECT 1 FROM mesocycles m WHERE m.user_id = ?1 AND m.program_id = ?2 AND ("
                   "  EXISTS (SELECT 1 FROM workout_sessions s"
                   "          WHERE s.user_id = m.user_id AND s.mesocycle_id = m.id)"
                   "  OR EXISTS (SELECT 1 FROM schedule_adjustments a"
                   "             WHERE a.user_id = m.user_id AND a.mesocycle_id = m.id)) "
                   "LIMIT 1;");
  if (!hist_stmt.has_value()) {
    return make_error_reply<DeleteProgramReply>(hist_stmt.error());
  }
  if (auto r =
          StmtBinder(db_, hist_stmt->get()).text(request.user_id).text(request.program_id).status();
      !r.has_value()) {
    return make_error_reply<DeleteProgramReply>(r.error());
  }
  rc = sqlite3_step(hist_stmt->get());
  if (rc == SQLITE_ROW) {
    return make_error_reply<DeleteProgramReply>(
        PersistenceErrorCode::kProgramHasHistory,
        "This program has logged workouts, so it cannot be deleted. Archive it instead.");
  }
  if (rc != SQLITE_DONE) {
    return make_error_reply<DeleteProgramReply>(
        make_sqlite_error(db_, rc, "checking program history failed"));
  }

  auto del_stmt = prepare_stmt(db_, "DELETE FROM programs WHERE user_id = ? AND id = ?;");
  if (!del_stmt.has_value()) {
    return make_error_reply<DeleteProgramReply>(del_stmt.error());
  }
  if (auto r = StmtBinder(db_, del_stmt->get())
                   .text(request.user_id)
                   .text(request.program_id)
                   .finish_step("delete program failed");
      !r.has_value()) {
    return make_error_reply<DeleteProgramReply>(r.error());
  }
  if (auto com = tx.commit(); !com.has_value()) {
    return make_error_reply<DeleteProgramReply>(com.error());
  }

  return DeleteProgramReply{
      .ok = true,
      .error_code = PersistenceErrorCode::kNone,
      .error_message = {},
      .program_id = request.program_id,
  };
}

MesocycleReply SqliteStore::advance_mesocycle_phase(const AdvanceMesocyclePhaseRequest& request) {
  std::scoped_lock lock(mutex_);
  if (db_ == nullptr) {
    return make_error_reply<MesocycleReply>(PersistenceErrorCode::kNotRunning,
                                            "database is not open");
  }
  const core::MesocyclePhase expected_phase = phase_before(request.next_phase);
  if (request.user_id.empty() || request.program_id.empty() || request.mesocycle_id.empty() ||
      expected_phase == core::MesocyclePhase::kUnspecified) {
    return make_error_reply<MesocycleReply>(
        PersistenceErrorCode::kInvalidArgument,
        "user_id, program_id, mesocycle_id, and non-unspecified next_phase are required");
  }

  TransactionGuard tx(db_);
  if (auto beg = tx.begin(); !beg.has_value()) {
    return make_error_reply<MesocycleReply>(beg.error());
  }

  auto program = get_program_unlocked(request.user_id, request.program_id);
  if (!program.has_value()) {
    return make_error_reply<MesocycleReply>(program.error());
  }
  auto current = get_mesocycle_unlocked(request.user_id, request.program_id, request.mesocycle_id);
  if (!current.has_value()) {
    return make_error_reply<MesocycleReply>(current.error());
  }
  if (!program->has_value() || !current->has_value()) {
    return make_error_reply<MesocycleReply>(PersistenceErrorCode::kNotFound,
                                            "mesocycle '" + request.mesocycle_id + "' not found");
  }
  const std::optional<core::Mesocycle>& active = (*program)->active_mesocycle;
  if (!active.has_value() || active->id != request.mesocycle_id) {
    return make_error_reply<MesocycleReply>(
        PersistenceErrorCode::kNotFound,
        "mesocycle '" + request.mesocycle_id + "' is not the active mesocycle");
  }
  if ((*current)->current_phase != expected_phase) {
    return make_error_reply<MesocycleReply>(
        PersistenceErrorCode::kVersionConflict,
        "mesocycle phase changed since it was read; reload the program");
  }

  const core::TimestampMs now =
      request.updated_at_epoch_ms > 0 ? request.updated_at_epoch_ms : current_epoch_ms();
  std::string active_id = request.mesocycle_id;
  if (request.next_phase == core::MesocyclePhase::kInitial) {
    auto next_id = start_next_cycle(db_, request.user_id, **current, now);
    if (!next_id.has_value()) {
      return make_error_reply<MesocycleReply>(next_id.error());
    }
    active_id = std::move(*next_id);
  } else {
    auto upd_stmt = prepare_stmt(db_,
                                 "UPDATE mesocycles "
                                 "SET current_phase = ?, updated_at_epoch_ms = ? "
                                 "WHERE user_id = ? AND id = ?;");
    if (!upd_stmt.has_value()) {
      return make_error_reply<MesocycleReply>(upd_stmt.error());
    }
    if (auto r = StmtBinder(db_, upd_stmt->get())
                     .i32(enum_to_int(request.next_phase))
                     .i64(now)
                     .text(request.user_id)
                     .text(request.mesocycle_id)
                     .finish_step("advance mesocycle phase failed");
        !r.has_value()) {
      return make_error_reply<MesocycleReply>(r.error());
    }
  }

  const std::int64_t program_version = (*program)->version + 1;
  auto prog_upd = prepare_stmt(db_,
                               "UPDATE programs SET active_mesocycle_id = ?, version = ?,"
                               "  updated_at_epoch_ms = ? WHERE user_id = ? AND id = ?;");
  if (!prog_upd.has_value()) {
    return make_error_reply<MesocycleReply>(prog_upd.error());
  }
  if (auto r = StmtBinder(db_, prog_upd->get())
                   .text(active_id)
                   .i64(program_version)
                   .i64(now)
                   .text(request.user_id)
                   .text(request.program_id)
                   .finish_step("updating program after advance failed");
      !r.has_value()) {
    return make_error_reply<MesocycleReply>(r.error());
  }

  auto meso_res = get_mesocycle_unlocked(request.user_id, request.program_id, active_id);
  if (!meso_res.has_value()) {
    return make_error_reply<MesocycleReply>(meso_res.error());
  }
  if (auto com = tx.commit(); !com.has_value()) {
    return make_error_reply<MesocycleReply>(com.error());
  }

  return MesocycleReply{
      .ok = true,
      .error_code = PersistenceErrorCode::kNone,
      .error_message = {},
      .mesocycle = std::move(*meso_res),
      .program_version = program_version,
  };
}

WorkoutSessionReply SqliteStore::append_workout_session(
    const AppendWorkoutSessionRequest& request) {
  std::scoped_lock lock(mutex_);
  if (db_ == nullptr) {
    return make_error_reply<WorkoutSessionReply>(PersistenceErrorCode::kNotRunning,
                                                 "database is not open");
  }
  if (auto valid = core::validate_workout_session(request.session); !valid) {
    return make_core_error_reply<WorkoutSessionReply>(valid.error());
  }
  core::WorkoutSession session = normalized_session(request.session);

  // One write transaction, so no program delete can slip in between the checks
  // and the insert.
  TransactionGuard tx(db_);
  if (auto beg = tx.begin(); !beg.has_value()) {
    return make_error_reply<WorkoutSessionReply>(beg.error());
  }

  // A repeat is answered before the references are checked: they may be gone.
  auto stored = load_session_unlocked(session.user_id, session.id);
  if (!stored.has_value()) {
    return make_error_reply<WorkoutSessionReply>(stored.error());
  }
  bool inserted = false;
  if (stored->has_value()) {
    core::WorkoutSession& existing = **stored;
    existing.sync_status = core::SessionSyncStatus::kSynced;
    if (existing != session) {
      return make_error_reply<WorkoutSessionReply>(
          PersistenceErrorCode::kContentConflict,
          "session '" + session.id + "' is already stored with other content");
    }
  } else {
    if (auto rejection = check_session_references(db_, session); rejection.has_value()) {
      return std::move(*rejection);
    }
    if (auto r = insert_session(db_, session); !r.has_value()) {
      if (r.error().code == PersistenceErrorCode::kAlreadyExists) {
        return make_error_reply<WorkoutSessionReply>(
            PersistenceErrorCode::kContentConflict,
            "session '" + session.id + "' reuses a child id of another session");
      }
      return make_error_reply<WorkoutSessionReply>(r.error());
    }
    if (auto com = tx.commit(); !com.has_value()) {
      return make_error_reply<WorkoutSessionReply>(com.error());
    }
    inserted = true;
  }

  WorkoutSessionReply reply{};
  reply.ok = true;
  reply.session = std::move(session);
  reply.inserted = inserted;
  return reply;
}

ScheduleAdjustmentReply SqliteStore::append_schedule_adjustment(
    const AppendScheduleAdjustmentRequest& request) {
  std::scoped_lock lock(mutex_);
  if (db_ == nullptr) {
    return make_error_reply<ScheduleAdjustmentReply>(PersistenceErrorCode::kNotRunning,
                                                     "database is not open");
  }
  const core::ScheduleAdjustment& adjustment = request.adjustment;
  if (auto valid = core::validate_schedule_adjustment(adjustment); !valid) {
    return make_core_error_reply<ScheduleAdjustmentReply>(valid.error());
  }

  TransactionGuard tx(db_);
  if (auto beg = tx.begin(); !beg.has_value()) {
    return make_error_reply<ScheduleAdjustmentReply>(beg.error());
  }

  const auto stored = load_adjustment(db_, adjustment.user_id, adjustment.id);
  if (!stored.has_value()) {
    return make_error_reply<ScheduleAdjustmentReply>(stored.error());
  }
  bool inserted = false;
  if (stored->has_value()) {
    if (**stored != adjustment) {
      return make_error_reply<ScheduleAdjustmentReply>(
          PersistenceErrorCode::kContentConflict,
          "schedule adjustment '" + adjustment.id + "' is already stored with other content");
    }
  } else {
    const auto meso = mesocycle_exists(db_, adjustment.user_id, adjustment.mesocycle_id);
    if (!meso.has_value()) {
      return make_error_reply<ScheduleAdjustmentReply>(meso.error());
    }
    if (!*meso) {
      return make_mesocycle_not_found_reply<ScheduleAdjustmentReply>(adjustment.mesocycle_id);
    }
    if (auto r = insert_adjustment(db_, adjustment); !r.has_value()) {
      return make_error_reply<ScheduleAdjustmentReply>(r.error());
    }
    if (auto com = tx.commit(); !com.has_value()) {
      return make_error_reply<ScheduleAdjustmentReply>(com.error());
    }
    inserted = true;
  }

  ScheduleAdjustmentReply reply{};
  reply.ok = true;
  reply.adjustment = adjustment;
  reply.inserted = inserted;
  return reply;
}

PersistenceResult<std::optional<core::WorkoutSession>> SqliteStore::load_session_unlocked(
    const std::string& user_id, const std::string& session_id) {
  auto stmt = prepare_stmt(
      db_, "SELECT started_at_epoch_ms FROM workout_sessions WHERE user_id = ? AND id = ?;");
  if (!stmt.has_value()) {
    return ws::unexpected_error(std::move(stmt.error()));
  }
  if (auto r = StmtBinder(db_, stmt->get()).text(user_id).text(session_id).status();
      !r.has_value()) {
    return ws::unexpected_error(std::move(r.error()));
  }
  const int rc = sqlite3_step(stmt->get());
  if (rc == SQLITE_DONE) {
    return std::optional<core::WorkoutSession>{};
  }
  if (rc != SQLITE_ROW) {
    return ws::unexpected_error(make_sqlite_error(db_, rc, "reading workout_session failed"));
  }

  // The window at its start time holds it, with any session started alongside.
  const core::TimestampMs started_at = col_int64(stmt->get(), 0);
  auto window = query_sessions_window_unlocked(user_id, started_at, started_at);
  if (!window.has_value()) {
    return ws::unexpected_error(std::move(window.error()));
  }
  for (auto& session : *window) {
    if (session.id == session_id) {
      return std::optional<core::WorkoutSession>{std::move(session)};
    }
  }
  return std::optional<core::WorkoutSession>{};
}

QueryExerciseHistoryReply SqliteStore::query_exercise_history(
    const QueryExerciseHistoryRequest& request) {
  std::scoped_lock lock(mutex_);
  if (db_ == nullptr) {
    return make_error_reply<QueryExerciseHistoryReply>(PersistenceErrorCode::kNotRunning,
                                                       "database is not open");
  }
  const bool bad_entry = std::ranges::any_of(request.exercises, [](const auto& wanted) {
    return wanted.exercise_ref_id.empty() || wanted.limit < 0;
  });
  if (request.user_id.empty() || bad_entry) {
    return make_error_reply<QueryExerciseHistoryReply>(
        PersistenceErrorCode::kInvalidArgument,
        "user_id and exercise_ref_id must not be empty and limit must be >= 0");
  }

  TransactionGuard tx(db_);
  if (auto beg = tx.begin_read(); !beg.has_value()) {
    return make_error_reply<QueryExerciseHistoryReply>(beg.error());
  }
  ExerciseHistoryReader reader(db_, request.user_id);
  if (auto r = reader.prepare(); !r.has_value()) {
    return make_error_reply<QueryExerciseHistoryReply>(r.error());
  }

  QueryExerciseHistoryReply reply{};
  reply.exercises.reserve(request.exercises.size());
  for (const auto& wanted : request.exercises) {
    auto entries = reader.read(wanted);
    if (!entries.has_value()) {
      return make_error_reply<QueryExerciseHistoryReply>(entries.error());
    }
    reply.exercises.push_back(
        ExerciseHistory{.exercise_ref_id = wanted.exercise_ref_id, .entries = std::move(*entries)});
  }
  reply.ok = true;
  return reply;
}

QueryLastWorkingSessionsReply SqliteStore::query_last_working_sessions(
    const QueryLastWorkingSessionsRequest& request) {
  std::scoped_lock lock(mutex_);
  if (db_ == nullptr) {
    return make_error_reply<QueryLastWorkingSessionsReply>(PersistenceErrorCode::kNotRunning,
                                                           "database is not open");
  }
  if (request.user_id.empty() || request.as_of_epoch_ms <= 0) {
    return make_error_reply<QueryLastWorkingSessionsReply>(
        PersistenceErrorCode::kInvalidArgument,
        "user_id must not be empty and as_of_epoch_ms must be > 0");
  }

  TransactionGuard tx(db_);
  if (auto beg = tx.begin_read(); !beg.has_value()) {
    return make_error_reply<QueryLastWorkingSessionsReply>(beg.error());
  }
  auto latest = load_last_working_sessions(db_, request.user_id, request.as_of_epoch_ms);
  if (!latest.has_value()) {
    return make_error_reply<QueryLastWorkingSessionsReply>(latest.error());
  }

  QueryLastWorkingSessionsReply reply{};
  std::unordered_set<std::string> loaded;
  for (const auto& item : *latest) {
    if (!loaded.insert(item.session_id).second) {
      continue;
    }
    auto session = load_session_unlocked(request.user_id, item.session_id);
    if (!session.has_value()) {
      return make_error_reply<QueryLastWorkingSessionsReply>(session.error());
    }
    if (session->has_value()) {
      reply.sessions.push_back(std::move(**session));
    }
  }
  std::ranges::sort(reply.sessions, [](const auto& lhs, const auto& rhs) {
    return std::tie(lhs.started_at_epoch_ms, lhs.id) < std::tie(rhs.started_at_epoch_ms, rhs.id);
  });
  reply.exercises = std::move(*latest);
  reply.ok = true;
  return reply;
}

QueryLatestMesocycleRecordsReply SqliteStore::query_latest_mesocycle_records(
    const QueryLatestMesocycleRecordsRequest& request) {
  std::scoped_lock lock(mutex_);
  if (db_ == nullptr) {
    return make_error_reply<QueryLatestMesocycleRecordsReply>(PersistenceErrorCode::kNotRunning,
                                                              "database is not open");
  }
  if (request.user_id.empty() || request.mesocycle_id.empty() || request.as_of_epoch_ms <= 0) {
    return make_error_reply<QueryLatestMesocycleRecordsReply>(
        PersistenceErrorCode::kInvalidArgument,
        "user_id and mesocycle_id must not be empty and as_of_epoch_ms must be > 0");
  }

  TransactionGuard tx(db_);
  if (auto beg = tx.begin_read(); !beg.has_value()) {
    return make_error_reply<QueryLatestMesocycleRecordsReply>(beg.error());
  }
  const auto session_id =
      newest_session_id(db_, request.user_id, request.mesocycle_id, request.as_of_epoch_ms);
  if (!session_id.has_value()) {
    return make_error_reply<QueryLatestMesocycleRecordsReply>(session_id.error());
  }
  QueryLatestMesocycleRecordsReply reply{};
  if (session_id->has_value()) {
    auto session = load_session_unlocked(request.user_id, **session_id);
    if (!session.has_value()) {
      return make_error_reply<QueryLatestMesocycleRecordsReply>(session.error());
    }
    reply.session = std::move(*session);
  }
  auto skipped =
      newest_skipped_day(db_, request.user_id, request.mesocycle_id, request.as_of_epoch_ms);
  if (!skipped.has_value()) {
    return make_error_reply<QueryLatestMesocycleRecordsReply>(skipped.error());
  }
  reply.skipped_day = std::move(*skipped);
  reply.ok = true;
  return reply;
}

PersistenceResult<std::vector<core::WorkoutSession>> SqliteStore::query_sessions_window_unlocked(
    const std::string& user_id, core::TimestampMs since_epoch_ms,
    core::TimestampMs until_epoch_ms) {
  std::vector<core::WorkoutSession> sessions;
  std::unordered_map<std::string, std::size_t> session_idx_by_id;

  auto sess_stmt = prepare_stmt(
      db_, sql_of("SELECT ", kSessionColumns,
                  " FROM workout_sessions "
                  "WHERE user_id = ? AND started_at_epoch_ms >= ? AND started_at_epoch_ms <= ? "
                  "ORDER BY started_at_epoch_ms ASC, id ASC;"));
  if (!sess_stmt.has_value()) {
    return ws::unexpected_error(std::move(sess_stmt.error()));
  }
  if (auto r = StmtBinder(db_, sess_stmt->get())
                   .text(user_id)
                   .i64(since_epoch_ms)
                   .i64(until_epoch_ms)
                   .status();
      !r.has_value()) {
    return ws::unexpected_error(std::move(r.error()));
  }

  int rc = SQLITE_OK;
  while ((rc = sqlite3_step(sess_stmt->get())) == SQLITE_ROW) {
    auto sess = decode_session_row(sess_stmt->get());
    if (!sess.has_value()) {
      return ws::unexpected_error(std::move(sess.error()));
    }
    session_idx_by_id.emplace(sess->id, sessions.size());
    sessions.push_back(std::move(*sess));
  }
  if (rc != SQLITE_DONE) {
    return ws::unexpected_error(make_sqlite_error(db_, rc, "querying workout_sessions failed"));
  }
  if (sessions.empty()) {
    return sessions;
  }

  std::unordered_map<std::string, std::pair<std::size_t, std::size_t>> ex_loc_by_id;
  ex_loc_by_id.reserve(sessions.size() * 5);
  if (auto r = load_window_exercises(db_, user_id, since_epoch_ms, until_epoch_ms,
                                     session_idx_by_id, sessions, ex_loc_by_id);
      !r.has_value()) {
    return ws::unexpected_error(std::move(r.error()));
  }
  if (!ex_loc_by_id.empty()) {
    if (auto r = load_window_sets_and_clusters(db_, user_id, since_epoch_ms, until_epoch_ms,
                                               ex_loc_by_id, sessions);
        !r.has_value()) {
      return ws::unexpected_error(std::move(r.error()));
    }
  }
  if (auto r = load_window_notes(db_, user_id, since_epoch_ms, until_epoch_ms, session_idx_by_id,
                                 sessions);
      !r.has_value()) {
    return ws::unexpected_error(std::move(r.error()));
  }

  sort_session_children(sessions);
  return sessions;
}

QuerySessionsWindowReply SqliteStore::query_sessions_window(
    const QuerySessionsWindowRequest& request) {
  std::scoped_lock lock(mutex_);
  if (db_ == nullptr) {
    return make_error_reply<QuerySessionsWindowReply>(PersistenceErrorCode::kNotRunning,
                                                      "database is not open");
  }
  if (request.user_id.empty()) {
    return make_error_reply<QuerySessionsWindowReply>(PersistenceErrorCode::kInvalidArgument,
                                                      "user_id must not be empty");
  }
  if (request.since_epoch_ms > request.until_epoch_ms) {
    return make_error_reply<QuerySessionsWindowReply>(
        PersistenceErrorCode::kInvalidArgument,
        "since_epoch_ms must be less than or equal to until_epoch_ms");
  }

  auto res = query_sessions_window_unlocked(request.user_id, request.since_epoch_ms,
                                            request.until_epoch_ms);
  if (!res.has_value()) {
    return make_error_reply<QuerySessionsWindowReply>(res.error());
  }
  return QuerySessionsWindowReply{
      .ok = true,
      .error_code = PersistenceErrorCode::kNone,
      .error_message = {},
      .sessions = std::move(*res),
  };
}

PersistenceResult<WalCheckpointResult> SqliteStore::checkpoint_wal(bool truncate) {
  std::scoped_lock lock(mutex_);
  if (db_ == nullptr) {
    return ws::unexpected_error(PersistenceErrorCode::kNotRunning, "database is not open",
                                std::string(kErrorSource));
  }

  int log_frames = 0;
  int checkpointed_frames = 0;
  const int mode = truncate ? SQLITE_CHECKPOINT_TRUNCATE : SQLITE_CHECKPOINT_PASSIVE;
  const int rc = sqlite3_wal_checkpoint_v2(db_, nullptr, mode, &log_frames, &checkpointed_frames);
  if (rc != SQLITE_OK) {
    return ws::unexpected_error(make_sqlite_error(db_, rc, "sqlite3_wal_checkpoint_v2 failed"));
  }
  return WalCheckpointResult{
      .log_frames = log_frames,
      .checkpointed_frames = checkpointed_frames,
  };
}

PersistenceResult<std::string> SqliteStore::latest_migration_version_unlocked() {
  auto stmt_res =
      prepare_stmt(db_, "SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 1;");
  if (!stmt_res.has_value()) {
    return ws::unexpected_error(std::move(stmt_res.error()));
  }
  const int rc = sqlite3_step(stmt_res->get());
  if (rc == SQLITE_DONE) {
    return std::string{};
  }
  if (rc != SQLITE_ROW) {
    return ws::unexpected_error(make_sqlite_error(db_, rc, "reading latest migration failed"));
  }
  return col_text(stmt_res->get(), 0);
}

ExportUserDataReply SqliteStore::export_user_data(const ExportUserDataRequest& request) {
  std::scoped_lock lock(mutex_);
  if (db_ == nullptr) {
    return make_error_reply<ExportUserDataReply>(PersistenceErrorCode::kNotRunning,
                                                 "database is not open");
  }
  if (request.user_id.empty()) {
    return make_error_reply<ExportUserDataReply>(PersistenceErrorCode::kInvalidArgument,
                                                 "user_id must not be empty");
  }

  try {
    TransactionGuard tx(db_);
    if (auto beg = tx.begin_read(); !beg.has_value()) {
      return make_error_reply<ExportUserDataReply>(beg.error());
    }
    auto schema_ver_res = latest_migration_version_unlocked();
    if (!schema_ver_res.has_value()) {
      return make_error_reply<ExportUserDataReply>(schema_ver_res.error());
    }
    auto global_cat = export_global_catalog_json(db_);
    if (!global_cat.has_value()) {
      return make_error_reply<ExportUserDataReply>(global_cat.error());
    }
    auto user_cat = export_user_catalog_tables(db_, request.user_id);
    if (!user_cat.has_value()) {
      return make_error_reply<ExportUserDataReply>(user_cat.error());
    }
    auto progs_res = list_programs_unlocked(request.user_id, true);
    if (!progs_res.has_value()) {
      return make_error_reply<ExportUserDataReply>(progs_res.error());
    }
    auto sess_res = query_sessions_window_unlocked(request.user_id,
                                                   std::numeric_limits<core::TimestampMs>::min(),
                                                   std::numeric_limits<core::TimestampMs>::max());
    if (!sess_res.has_value()) {
      return make_error_reply<ExportUserDataReply>(sess_res.error());
    }
    auto adaptive_cat = export_user_adaptive_tables(db_, request.user_id);
    if (!adaptive_cat.has_value()) {
      return make_error_reply<ExportUserDataReply>(adaptive_cat.error());
    }

    nlohmann::json progs_arr = nlohmann::json::array();
    nlohmann::json meso_arr = nlohmann::json::array();
    for (const auto& p : *progs_res) {
      progs_arr.push_back(to_json(p));
      auto cycles = list_mesocycles_unlocked(request.user_id, p.id);
      if (!cycles.has_value()) {
        return make_error_reply<ExportUserDataReply>(cycles.error());
      }
      for (const auto& meso : *cycles) {
        meso_arr.push_back(to_json(meso));
      }
    }
    nlohmann::json sess_arr = nlohmann::json::array();
    for (const auto& s : *sess_res) {
      sess_arr.push_back(to_json(s));
    }

    const nlohmann::json export_doc{
        {"schema_version", *schema_ver_res},
        {"user_id", request.user_id},
        {"global_catalog", std::move(*global_cat)},
        {"user_data",
         {
             {"exercise_overlays", std::move((*user_cat)["exercise_overlays"])},
             {"equipment_setup_profiles", std::move((*user_cat)["equipment_setup_profiles"])},
             {"pinned_notes", std::move((*user_cat)["pinned_notes"])},
             {"programs", std::move(progs_arr)},
             {"mesocycles", std::move(meso_arr)},
             {"workout_sessions", std::move(sess_arr)},
             {"schedule_adjustments", std::move((*adaptive_cat)["schedule_adjustments"])},
             {"recommendations", std::move((*adaptive_cat)["recommendations"])},
         }},
    };

    if (auto com = tx.commit(); !com.has_value()) {
      return make_error_reply<ExportUserDataReply>(com.error());
    }

    return ExportUserDataReply{
        .ok = true,
        .error_code = PersistenceErrorCode::kNone,
        .error_message = {},
        .json_payload = export_doc.dump(),
    };
  } catch (const std::exception& ex) {
    return make_error_reply<ExportUserDataReply>(
        PersistenceErrorCode::kDatabaseError, std::string("export_user_data failed: ") + ex.what());
  }
}

}  // namespace lift_lab::persistence
