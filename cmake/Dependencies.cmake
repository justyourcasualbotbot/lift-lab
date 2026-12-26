# Resolve lift-lab C++23 dependencies from deps.json.
# Prefers synced $WS_ROOT/ws-libs/<name> via add_subdirectory(... EXCLUDE_FROM_ALL),
# and falls back to FetchContent pinned to the exact url + 40-char commit SHA from deps.json
# when $WS_ROOT/ws-libs/<name> is absent (e.g. Docker runtime builds or GitHub Actions CI).

include(FetchContent)

set(LIFT_LAB_DEPS_FILE "${CMAKE_CURRENT_SOURCE_DIR}/deps.json")
set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS "${LIFT_LAB_DEPS_FILE}")
file(READ "${LIFT_LAB_DEPS_FILE}" LIFT_LAB_DEPS_JSON)

# Append existing search_paths from deps.json to CMAKE_PREFIX_PATH.
string(JSON _lift_lab_search_paths_len ERROR_VARIABLE _lift_lab_search_paths_err
  LENGTH "${LIFT_LAB_DEPS_JSON}" third_party search_paths
)
if(NOT _lift_lab_search_paths_err)
  math(EXPR _lift_lab_search_paths_last "${_lift_lab_search_paths_len} - 1")
  if(_lift_lab_search_paths_last GREATER_EQUAL 0)
    foreach(_idx RANGE 0 ${_lift_lab_search_paths_last})
      string(JSON _raw_path GET "${LIFT_LAB_DEPS_JSON}" third_party search_paths ${_idx})
      if(DEFINED ENV{WS_ROOT} AND NOT "$ENV{WS_ROOT}" STREQUAL "")
        string(REPLACE "$WS_ROOT" "$ENV{WS_ROOT}" _resolved_path "${_raw_path}")
      else()
        set(_resolved_path "")
      endif()
      if(NOT "${_resolved_path}" STREQUAL "" AND EXISTS "${_resolved_path}")
        list(APPEND CMAKE_PREFIX_PATH "${_resolved_path}")
      endif()
    endforeach()
  endif()
endif()

# Resolve third_party.dir (typically "$WS_ROOT/ws-libs").
set(LIFT_LAB_WS_LIBS_DIR "")
string(JSON _lift_lab_raw_libs_dir ERROR_VARIABLE _lift_lab_raw_libs_dir_err
  GET "${LIFT_LAB_DEPS_JSON}" third_party dir
)
if(NOT _lift_lab_raw_libs_dir_err AND DEFINED ENV{WS_ROOT} AND NOT "$ENV{WS_ROOT}" STREQUAL "")
  string(REPLACE "$WS_ROOT" "$ENV{WS_ROOT}" LIFT_LAB_WS_LIBS_DIR "${_lift_lab_raw_libs_dir}")
endif()

# Read pinned minimum versions for container/system CMake packages.
set(LIFT_LAB_CATCH2_MIN_VERSION "3.7.0")
string(JSON _catch2_min ERROR_VARIABLE _catch2_min_err
  GET "${LIFT_LAB_DEPS_JSON}" third_party system_packages Catch2 min_version
)
if(NOT _catch2_min_err AND NOT "${_catch2_min}" STREQUAL "")
  set(LIFT_LAB_CATCH2_MIN_VERSION "${_catch2_min}")
endif()

set(LIFT_LAB_NLOHMANN_JSON_MIN_VERSION "3.11.0")
string(JSON _nlohmann_min ERROR_VARIABLE _nlohmann_min_err
  GET "${LIFT_LAB_DEPS_JSON}" third_party system_packages nlohmann_json min_version
)
if(NOT _nlohmann_min_err AND NOT "${_nlohmann_min}" STREQUAL "")
  set(LIFT_LAB_NLOHMANN_JSON_MIN_VERSION "${_nlohmann_min}")
endif()

set(LIFT_LAB_BOOST_MIN_VERSION "1.83.0")
string(JSON _boost_min ERROR_VARIABLE _boost_min_err
  GET "${LIFT_LAB_DEPS_JSON}" third_party system_packages Boost min_version
)
if(NOT _boost_min_err AND NOT "${_boost_min}" STREQUAL "")
  set(LIFT_LAB_BOOST_MIN_VERSION "${_boost_min}")
endif()

set(LIFT_LAB_SQLITE3_MIN_VERSION "3.45.0")
string(JSON _sqlite3_min ERROR_VARIABLE _sqlite3_min_err
  GET "${LIFT_LAB_DEPS_JSON}" third_party system_packages SQLite3 min_version
)
if(NOT _sqlite3_min_err AND NOT "${_sqlite3_min}" STREQUAL "")
  set(LIFT_LAB_SQLITE3_MIN_VERSION "${_sqlite3_min}")
endif()

set(LIFT_LAB_PROTOBUF_MIN_VERSION "3.21.0")
string(JSON _protobuf_min ERROR_VARIABLE _protobuf_min_err
  GET "${LIFT_LAB_DEPS_JSON}" third_party system_packages Protobuf min_version
)
if(NOT _protobuf_min_err AND NOT "${_protobuf_min}" STREQUAL "")
  set(LIFT_LAB_PROTOBUF_MIN_VERSION "${_protobuf_min}")
endif()

# Keep sub-library unit tests disabled when consumed by lift-lab.
set(WS_ERROR_BUILD_TESTS OFF CACHE BOOL "Disable ws-error-cpp23 tests inside lift-lab" FORCE)
set(WS_BUS_BUILD_TESTS OFF CACHE BOOL "Disable ws-bus-cpp23 tests inside lift-lab" FORCE)
set(WS_CONFIG_BUILD_TESTS OFF CACHE BOOL "Disable ws-config-cpp23 tests inside lift-lab" FORCE)

function(lift_lab_resolve_cpp_lib lib_name expected_target)
  if(TARGET ${expected_target})
    return()
  endif()

  string(JSON _url ERROR_VARIABLE _url_err
    GET "${LIFT_LAB_DEPS_JSON}" third_party external_libs "${lib_name}" url
  )
  string(JSON _ref ERROR_VARIABLE _ref_err
    GET "${LIFT_LAB_DEPS_JSON}" third_party external_libs "${lib_name}" ref
  )
  string(JSON _commit ERROR_VARIABLE _commit_err
    GET "${LIFT_LAB_DEPS_JSON}" third_party external_libs "${lib_name}" commit
  )
  if(_url_err OR _ref_err OR _commit_err)
    message(FATAL_ERROR "lift_lab: missing url/ref/commit entry for '${lib_name}' in deps.json")
  endif()

  set(_local_dir "")
  if(NOT "${LIFT_LAB_WS_LIBS_DIR}" STREQUAL "")
    set(_local_dir "${LIFT_LAB_WS_LIBS_DIR}/${lib_name}")
  endif()

  if(NOT "${_local_dir}" STREQUAL "" AND EXISTS "${_local_dir}/CMakeLists.txt")
    message(STATUS "lift_lab: resolving ${lib_name} (${_ref}) from ws-libs: ${_local_dir}")
    add_subdirectory("${_local_dir}" "${CMAKE_BINARY_DIR}/_ws_libs/${lib_name}" EXCLUDE_FROM_ALL)
  else()
    message(STATUS "lift_lab: resolving ${lib_name} (${_ref} @ ${_commit}) via FetchContent from ${_url}")
    FetchContent_Declare(${lib_name}
      GIT_REPOSITORY "${_url}"
      GIT_TAG "${_commit}"
      GIT_SHALLOW FALSE
      EXCLUDE_FROM_ALL
    )
    FetchContent_MakeAvailable(${lib_name})
  endif()

  if(NOT TARGET ${expected_target})
    message(FATAL_ERROR "lift_lab: resolved '${lib_name}' but expected target '${expected_target}' was not defined")
  endif()
endfunction()

# Always resolve ws-error-cpp23 first (required on all presets including Emscripten WASM,
# and consumed as a pre-existing target by ws-bus-cpp23 and ws-config-cpp23).
lift_lab_resolve_cpp_lib(ws-error-cpp23 ws::error)

# Native-only base libraries (require Threads / nlohmann_json / Boost headers / SQLite3 / Protobuf).
if(NOT EMSCRIPTEN)
  find_package(Threads REQUIRED)
  find_package(nlohmann_json ${LIFT_LAB_NLOHMANN_JSON_MIN_VERSION} CONFIG REQUIRED)
  find_package(Boost ${LIFT_LAB_BOOST_MIN_VERSION} CONFIG REQUIRED)
  find_package(SQLite3 ${LIFT_LAB_SQLITE3_MIN_VERSION} REQUIRED)
  find_package(Protobuf ${LIFT_LAB_PROTOBUF_MIN_VERSION} REQUIRED)

  if(NOT TARGET lift_lab_boost_headers)
    add_library(lift_lab_boost_headers INTERFACE)
    add_library(lift_lab::boost_headers ALIAS lift_lab_boost_headers)
    if(TARGET Boost::headers)
      get_target_property(_boost_inc Boost::headers INTERFACE_INCLUDE_DIRECTORIES)
      if(_boost_inc)
        target_include_directories(lift_lab_boost_headers SYSTEM INTERFACE ${_boost_inc})
      endif()
      target_link_libraries(lift_lab_boost_headers INTERFACE Boost::headers Threads::Threads)
    elseif(DEFINED Boost_INCLUDE_DIRS)
      target_include_directories(lift_lab_boost_headers SYSTEM INTERFACE ${Boost_INCLUDE_DIRS})
      target_link_libraries(lift_lab_boost_headers INTERFACE Threads::Threads)
    else()
      message(FATAL_ERROR "lift_lab: Boost was found, but neither Boost::headers nor Boost_INCLUDE_DIRS is available")
    endif()

    # Boost.Asio's std_fenced_block calls std::atomic_thread_fence, which GCC rejects under
    # -fsanitize=thread -Werror=tsan. Use Boost.Asio's official TSan-compatible switch.
    set(_lift_lab_all_cxx_flags "${CMAKE_CXX_FLAGS} ${CMAKE_CXX_FLAGS_DEBUG} ${CMAKE_CXX_FLAGS_RELEASE} ${CMAKE_CXX_FLAGS_RELWITHDEBINFO}")
    if(_lift_lab_all_cxx_flags MATCHES "fsanitize=thread")
      target_compile_definitions(lift_lab_boost_headers INTERFACE BOOST_ASIO_DISABLE_FENCED_BLOCK)
    endif()
  endif()

  lift_lab_resolve_cpp_lib(ws-bus-cpp23 ws::bus)
  lift_lab_resolve_cpp_lib(ws-config-cpp23 ws::config)
endif()
