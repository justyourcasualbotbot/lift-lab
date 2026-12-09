#include <user/user_api.h>

#include <chrono>
#include <csignal>
#include <iostream>
#include <string>
#include <string_view>
#include <thread>

namespace {

volatile std::sig_atomic_t g_stop_requested = 0;

void handle_shutdown_signal(int /*signal*/) noexcept { g_stop_requested = 1; }

void print_usage() {
  std::cout << "Usage: lift-lab-server [--config <path>] [--user-config <path>]\n";
}

}  // namespace

int main(int argc, char** argv) {
  lift_lab::AppConfig config;

  for (int i = 1; i < argc; ++i) {
    const std::string_view arg(argv[i]);
    if (arg == "-h" || arg == "--help") {
      print_usage();
      return 0;
    }
    if (arg == "--config" && i + 1 < argc) {
      config.config_path = argv[++i];
      continue;
    }
    if (arg == "--user-config" && i + 1 < argc) {
      config.user_config_path = std::string(argv[++i]);
      continue;
    }
    std::cerr << "error: unrecognized or incomplete argument '" << arg << "'\n";
    print_usage();
    return 2;
  }

  std::signal(SIGINT, handle_shutdown_signal);
  std::signal(SIGTERM, handle_shutdown_signal);

  lift_lab::App app(config);
  if (auto start_res = app.start(); !start_res.has_value()) {
    std::cerr << "error: failed to start lift-lab-server: "
              << lift_lab::format_app_error(start_res.error()) << '\n';
    return 1;
  }

  const lift_lab::AppStatus status = app.status();
  std::cout << "lift-lab-server listening on http://" << status.bind_address << ':'
            << status.bound_port << '\n'
            << std::flush;

  while (g_stop_requested == 0) {
    std::this_thread::sleep_for(std::chrono::milliseconds(50));
  }

  if (auto stop_res = app.stop(); !stop_res.has_value()) {
    std::cerr << "error: failed to stop lift-lab-server cleanly: "
              << lift_lab::format_app_error(stop_res.error()) << '\n';
    return 1;
  }
  return 0;
}
