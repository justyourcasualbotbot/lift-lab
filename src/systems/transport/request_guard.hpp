#ifndef LIFT_LAB_SYSTEMS_TRANSPORT_REQUEST_GUARD_HPP_
#define LIFT_LAB_SYSTEMS_TRANSPORT_REQUEST_GUARD_HPP_

// Host and Origin rules that keep other sites (cross-site requests, DNS
// rebinding) away from the unauthenticated LAN API.

#include <algorithm>
#include <boost/asio/ip/address_v4.hpp>
#include <boost/asio/ip/address_v6.hpp>
#include <charconv>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <system_error>
#include <vector>

namespace lift_lab::transport {

struct Authority {
  std::string host;  // lower case, without brackets or a trailing dot
  std::optional<std::uint16_t> port;
  bool bracketed = false;
};

[[nodiscard]] inline std::string ascii_lower(std::string_view input) {
  std::string out(input);
  std::ranges::transform(out, out.begin(), [](char ch) {
    return (ch >= 'A' && ch <= 'Z') ? static_cast<char>(ch - 'A' + 'a') : ch;
  });
  return out;
}

// Parses "host", "host:port" or "[ipv6]:port". Anything else is rejected.
[[nodiscard]] inline std::optional<Authority> parse_authority(std::string_view text) {
  Authority out;
  std::string_view port_part;
  bool has_port = false;

  if (text.starts_with('[')) {
    const std::size_t end = text.find(']');
    if (end == std::string_view::npos) {
      return std::nullopt;
    }
    out.bracketed = true;
    out.host = ascii_lower(text.substr(1, end - 1));
    const std::string_view rest = text.substr(end + 1);
    if (!rest.empty()) {
      if (rest.front() != ':') {
        return std::nullopt;
      }
      has_port = true;
      port_part = rest.substr(1);
    }
    boost::system::error_code ec;
    (void)boost::asio::ip::make_address_v6(out.host, ec);
    if (ec) {
      return std::nullopt;
    }
  } else {
    const std::size_t colon = text.find(':');
    out.host = ascii_lower(text.substr(0, colon));
    if (colon != std::string_view::npos) {
      has_port = true;
      port_part = text.substr(colon + 1);
    }
    if (out.host.ends_with('.')) {
      out.host.pop_back();
    }
    const bool valid = !out.host.empty() && std::ranges::all_of(out.host, [](char ch) {
      return (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') || ch == '.' || ch == '-' ||
             ch == '_';
    });
    if (!valid) {
      return std::nullopt;
    }
  }

  if (has_port && !port_part.empty()) {
    std::uint16_t port = 0;
    const char* end = port_part.data() + port_part.size();
    const auto [ptr, ec] = std::from_chars(port_part.data(), end, port);
    if (ec != std::errc{} || ptr != end) {
      return std::nullopt;
    }
    out.port = port;
  }
  return out;
}

// Reduces a configured entry to the host name compared against Host: any scheme,
// path and port are dropped. Returns an empty string for an unusable entry.
[[nodiscard]] inline std::string normalize_allowed_host(std::string_view entry) {
  if (const std::size_t scheme = entry.find("://"); scheme != std::string_view::npos) {
    entry.remove_prefix(scheme + 3);
  }
  entry = entry.substr(0, entry.find('/'));
  // A bare IPv6 address has several colons and no brackets.
  if (!entry.starts_with('[') && std::ranges::count(entry, ':') > 1) {
    return ascii_lower(entry);
  }
  const auto authority = parse_authority(entry);
  return authority.has_value() ? authority->host : std::string{};
}

// IP literals, localhost and *.localhost cannot be rebound by another site's DNS.
[[nodiscard]] inline bool is_host_allowed(const Authority& host,
                                          const std::vector<std::string>& allowed) {
  if (host.bracketed) {
    return true;  // parse_authority accepted it as an IPv6 literal
  }
  boost::system::error_code ec;
  (void)boost::asio::ip::make_address_v4(host.host, ec);
  if (!ec || host.host == "localhost" || host.host.ends_with(".localhost")) {
    return true;
  }
  return std::ranges::find(allowed, host.host) != allowed.end();
}

// The scheme is not compared with the connection: TLS ends at the proxy, so this
// server sees http while the browser's Origin says https. It only supplies the
// default port for both sides.
[[nodiscard]] inline bool origin_matches_host(std::string_view origin, const Authority& host) {
  const std::size_t sep = origin.find("://");
  if (sep == std::string_view::npos) {
    return false;  // includes "null"
  }
  const std::string scheme = ascii_lower(origin.substr(0, sep));
  if (scheme != "http" && scheme != "https") {
    return false;
  }
  const auto authority = parse_authority(origin.substr(sep + 3));
  if (!authority.has_value()) {
    return false;
  }
  const std::uint16_t default_port = scheme == "https" ? 443 : 80;
  return authority->host == host.host && authority->bracketed == host.bracketed &&
         authority->port.value_or(default_port) == host.port.value_or(default_port);
}

}  // namespace lift_lab::transport

#endif  // LIFT_LAB_SYSTEMS_TRANSPORT_REQUEST_GUARD_HPP_
