// App-level hardening through the public user_api.h only.
#include <sqlite3.h>
#include <user/user_api.h>

#include <atomic>
#include <boost/asio/io_context.hpp>
#include <boost/asio/ip/tcp.hpp>
#include <boost/beast/core.hpp>
#include <boost/beast/http.hpp>
#include <catch2/catch_test_macros.hpp>
#include <chrono>
#include <cstdint>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <memory>
#include <nlohmann/json.hpp>
#include <string>
#include <string_view>
#include <thread>
#include <vector>

#include "catalog_api.pb.h"
#include "domain.pb.h"

namespace {

namespace asio = boost::asio;
namespace beast = boost::beast;
namespace http = beast::http;
namespace pb = liftlab::v1;
using tcp = asio::ip::tcp;
using namespace std::chrono_literals;

class TempDir {
 public:
  TempDir() {
    static std::atomic<std::uint64_t> counter{0};
    path_ = std::filesystem::temp_directory_path() /
            ("lift_lab_hardening_" +
             std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()) + "_" +
             std::to_string(++counter));
    std::filesystem::create_directories(path_);
  }
  ~TempDir() {
    std::error_code ec;
    std::filesystem::remove_all(path_, ec);
  }
  TempDir(const TempDir&) = delete;
  TempDir& operator=(const TempDir&) = delete;

  [[nodiscard]] const std::filesystem::path& path() const noexcept { return path_; }

  [[nodiscard]] std::filesystem::path write(const std::string& relative,
                                            const std::string& content) const {
    const auto full = path_ / relative;
    std::filesystem::create_directories(full.parent_path());
    std::ofstream out(full, std::ios::binary | std::ios::trunc);
    out << content;
    return full;
  }

 private:
  std::filesystem::path path_;
};

class WorkingDirectory {
 public:
  explicit WorkingDirectory(const std::filesystem::path& next)
      : previous_(std::filesystem::current_path()) {
    std::filesystem::current_path(next);
  }
  ~WorkingDirectory() {
    std::error_code ec;
    std::filesystem::current_path(previous_, ec);
  }
  WorkingDirectory(const WorkingDirectory&) = delete;
  WorkingDirectory& operator=(const WorkingDirectory&) = delete;

 private:
  std::filesystem::path previous_;
};

class Client {
 public:
  explicit Client(std::uint16_t port) : stream_(ioc_) {
    stream_.socket().connect({asio::ip::make_address("127.0.0.1"), port});
  }

  void send(http::verb method, const std::string& target, const std::string& body = {},
            const std::string& host = "127.0.0.1") {
    http::request<http::string_body> req{method, target, 11};
    req.set(http::field::host, host);
    req.set(http::field::connection, "close");
    if (!body.empty()) {
      req.set(http::field::content_type, "application/x-protobuf");
      req.body() = body;
      req.prepare_payload();
    }
    http::write(stream_, req);
  }

  [[nodiscard]] http::response<http::string_body> receive() {
    http::response<http::string_body> res;
    beast::flat_buffer buffer;
    beast::error_code ec;
    http::read(stream_, buffer, res, ec);
    if (!ec) {
      return res;
    }
    http::response<http::string_body> failed;
    failed.result(http::status::unknown);
    return failed;
  }

 private:
  asio::io_context ioc_;
  beast::tcp_stream stream_;
};

[[nodiscard]] http::response<http::string_body> get(std::uint16_t port, const std::string& target,
                                                    const std::string& host = "127.0.0.1") {
  Client client(port);
  client.send(http::verb::get, target, {}, host);
  return client.receive();
}

// The repository root: CTest runs this binary there.
[[nodiscard]] std::filesystem::path source_root() {
  static const std::filesystem::path root = std::filesystem::current_path();
  return root;
}

// A complete installation: config/, migrations/ and ui/dist below one root.
[[nodiscard]] std::filesystem::path install_app(const TempDir& dir) {
  const auto root = source_root();
  std::filesystem::create_directories(dir.path() / "config");
  std::filesystem::copy_file(root / "config/ui.json", dir.path() / "config/ui.json");
  std::filesystem::copy_file(root / "config/master_exercises_seed.json",
                             dir.path() / "config/master_exercises_seed.json");
  std::filesystem::copy(root / "migrations", dir.path() / "migrations");
  [[maybe_unused]] const auto index = dir.write("ui/dist/index.html", "installed app");
  const nlohmann::json app_json{
      {"bind_address", "127.0.0.1"},        {"port", 0},
      {"static_dist_dir", "ui/dist"},       {"auth_mode", "local_single_user"},
      {"max_payload_bytes", 1048576},       {"ui_config_path", "config/ui.json"},
      {"allowed_hosts", {"from-file.lan"}},
  };
  return dir.write("config/app.json", app_json.dump(2));
}

[[nodiscard]] lift_lab::AppConfig installed_config(const TempDir& install,
                                                   const std::filesystem::path& config_path) {
  return {.config_path = config_path.string(),
          .port_override = static_cast<std::uint16_t>(0),
          .data_dir_override = (install.path() / "data").string()};
}

// The hosts whose /health status differs from the expected one.
[[nodiscard]] std::string host_mismatches(std::uint16_t port, const std::vector<std::string>& hosts,
                                          unsigned expected) {
  std::string out;
  for (const auto& host : hosts) {
    if (get(port, "/health", host).result_int() != expected) {
      out += host + " ";
    }
  }
  return out;
}

// Starts an app, reports the mismatching hosts and stops it again.
[[nodiscard]] std::string check_app_hosts(const lift_lab::AppConfig& config,
                                          const std::vector<std::string>& served,
                                          const std::vector<std::string>& refused) {
  lift_lab::App app(config);
  if (!app.start().has_value()) {
    return "App::start failed";
  }
  return host_mismatches(app.bound_port(), served, 200) +
         host_mismatches(app.bound_port(), refused, 421);
}

[[nodiscard]] std::string pinned_note_body(int index) {
  pb::UpsertPinnedNoteRequest request;
  auto* note = request.mutable_note();
  note->set_id("note-" + std::to_string(index));
  note->set_exercise_ref_id("ex-barbell-bench-press");
  note->set_content("cue");
  note->mutable_updated_at()->set_epoch_ms(1700000000000LL);
  note->set_version(1);
  return request.SerializeAsString();
}

[[nodiscard]] std::vector<std::unique_ptr<Client>> send_note_saves(std::uint16_t port, int count) {
  std::vector<std::unique_ptr<Client>> clients;
  for (int i = 0; i < count; ++i) {
    clients.push_back(std::make_unique<Client>(port));
    clients.back()->send(http::verb::put, "/api/v1/notes/pinned", pinned_note_body(i));
  }
  return clients;
}

[[nodiscard]] int succeeded_count(std::vector<std::unique_ptr<Client>>& clients) {
  int succeeded = 0;
  for (auto& client : clients) {
    succeeded += client->receive().result_int() == 200 ? 1 : 0;
  }
  return succeeded;
}

// Another process holding SQLite's write lock.
class WriteLock {
 public:
  explicit WriteLock(const std::filesystem::path& db_path) {
    REQUIRE(sqlite3_open(db_path.string().c_str(), &db_) == SQLITE_OK);
    REQUIRE(sqlite3_exec(db_, "BEGIN IMMEDIATE;", nullptr, nullptr, nullptr) == SQLITE_OK);
  }
  ~WriteLock() { release(); }
  WriteLock(const WriteLock&) = delete;
  WriteLock& operator=(const WriteLock&) = delete;

  void release() {
    if (db_ != nullptr) {
      (void)sqlite3_exec(db_, "COMMIT;", nullptr, nullptr, nullptr);
      (void)sqlite3_close(db_);
      db_ = nullptr;
    }
  }

 private:
  sqlite3* db_ = nullptr;
};

}  // namespace

TEST_CASE("App resolves its files from the app root and the data dir from the working directory",
          "[app][app_root]") {
  const TempDir install;
  const TempDir elsewhere;
  const auto config_path = install_app(install);
  const WorkingDirectory cwd(elsewhere.path());

  lift_lab::App app(lift_lab::AppConfig{.config_path = config_path.string(),
                                        .data_dir_override = "data",
                                        .apply_env_overrides = false});
  REQUIRE(app.start().has_value());
  CHECK(get(app.bound_port(), "/").body() == "installed app");
  CHECK(get(app.bound_port(), "/config/ui").result_int() == 200);
  CHECK(get(app.bound_port(), "/api/v1/registry/muscle-groups").result_int() == 200);
  CHECK(std::filesystem::exists(elsewhere.path() / "data/lift_lab.db"));
  CHECK(!std::filesystem::exists(install.path() / "data"));
}

TEST_CASE("LIFT_LAB_ALLOWED_HOSTS takes commas or spaces and replaces allowed_hosts",
          "[app][hosts]") {
  const TempDir install;
  const auto config = installed_config(install, install_app(install));

  REQUIRE(unsetenv("LIFT_LAB_ALLOWED_HOSTS") == 0);
  CHECK(check_app_hosts(config, {"from-file.lan"}, {"one.example"}).empty());
  REQUIRE(setenv("LIFT_LAB_ALLOWED_HOSTS", " one.example, Two.example:8443\tthree.example ,", 1) ==
          0);
  CHECK(check_app_hosts(config, {"one.example", "two.example", "THREE.example:20643", "127.0.0.1"},
                        {"from-file.lan"})
            .empty());
  REQUIRE(unsetenv("LIFT_LAB_ALLOWED_HOSTS") == 0);
}

TEST_CASE("App::stop stops transport before the bus, so requests in flight succeed",
          "[app][shutdown]") {
  const TempDir install;
  lift_lab::AppConfig config = installed_config(install, install_app(install));
  config.apply_env_overrides = false;
  lift_lab::App app(config);
  REQUIRE(app.start().has_value());

  // The saves wait inside the handlers. There are more of them than worker
  // threads, so some have not reached the bus yet when stop() is called.
  WriteLock lock(install.path() / "data/lift_lab.db");
  auto clients = send_note_saves(app.bound_port(), 20);
  std::this_thread::sleep_for(200ms);

  bool stopped = false;
  std::thread stopper([&]() { stopped = app.stop().has_value(); });
  std::this_thread::sleep_for(200ms);
  lock.release();

  const int succeeded = succeeded_count(clients);
  stopper.join();
  CHECK(succeeded == 20);
  CHECK(stopped);
}
