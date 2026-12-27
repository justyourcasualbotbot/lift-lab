cmake_minimum_required(VERSION 4.0)

project(lift_lab
  VERSION 0.1.0
  LANGUAGES C CXX
)

set(CMAKE_CXX_STANDARD 23)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
set(CMAKE_CXX_SCAN_FOR_MODULES OFF)

option(LIFT_LAB_BUILD_TESTS "Build host C++ unit tests" ON)
set(LIFT_LAB_DEFAULT_TEST_TIMEOUT 5 CACHE STRING "Default CTest timeout in seconds for unit tests")
set(LIFT_LAB_INTEGRATION_TEST_TIMEOUT 30 CACHE STRING
  "CTest timeout in seconds for integration tests")

include(CTest)
include(cmake/warnings.cmake)
include(cmake/Dependencies.cmake)

# Tiny C++23 smoke static library built on all presets (including Emscripten/WASM).
add_library(lift_lab_smoke STATIC
  tests/cpp/smoke_test.cpp
)
add_library(lift_lab::smoke ALIAS lift_lab_smoke)
target_compile_features(lift_lab_smoke PUBLIC cxx_std_23)
target_compile_definitions(lift_lab_smoke PRIVATE LIFT_LAB_SMOKE_LIB_ONLY)
target_link_libraries(lift_lab_smoke PUBLIC ws::error)
lift_lab_enable_warnings(lift_lab_smoke)

# Pure C++23 domain core (zero I/O, zero SQLite/Boost/Protobuf); builds on native and WASM.
add_subdirectory(src/core/lift_core)

if(EMSCRIPTEN)
  message(STATUS "lift_lab: Emscripten/WASM preset active; skipping host server, systems, and Catch2 tests")
else()
  # Generated Protobuf C++ wire bindings (host-only; project -Werror intentionally not enabled).
  add_library(lift_lab_proto STATIC
    generated/cpp/common.pb.cc
    generated/cpp/domain.pb.cc
    generated/cpp/catalog_api.pb.cc
    generated/cpp/sync_api.pb.cc
  )
  add_library(lift_lab::proto ALIAS lift_lab_proto)
  target_compile_features(lift_lab_proto PUBLIC cxx_std_23)
  target_include_directories(lift_lab_proto
    SYSTEM PUBLIC
      "${CMAKE_CURRENT_SOURCE_DIR}/generated/cpp"
  )
  target_link_libraries(lift_lab_proto
    PUBLIC
      protobuf::libprotobuf
  )

  # Artifact 2 of the 4-artifact App layer: generated user_types.h re-exporting
  # system *_types.hpp headers without exposing src/ to user targets.
  set(LIFT_LAB_SYSTEM_TYPE_HEADERS
    "${CMAKE_CURRENT_SOURCE_DIR}/src/core/lift_core/include/lift_core/core_types.hpp"
    "${CMAKE_CURRENT_SOURCE_DIR}/src/systems/config/config_types.hpp"
    "${CMAKE_CURRENT_SOURCE_DIR}/src/systems/transport/transport_types.hpp"
    "${CMAKE_CURRENT_SOURCE_DIR}/src/systems/persistence/persistence_types.hpp"
    "${CMAKE_CURRENT_SOURCE_DIR}/src/systems/catalog_program/catalog_program_types.hpp"
    "${CMAKE_CURRENT_SOURCE_DIR}/src/systems/session_sync/session_sync_types.hpp"
  )
  string(JOIN "|" LIFT_LAB_SYSTEM_TYPE_HEADERS_JOINED ${LIFT_LAB_SYSTEM_TYPE_HEADERS})
  set(LIFT_LAB_GENERATED_USER_TYPES_H
    "${CMAKE_BINARY_DIR}/generated/include/user/user_types.h"
  )

  add_custom_command(
    OUTPUT "${LIFT_LAB_GENERATED_USER_TYPES_H}"
    COMMAND "${CMAKE_COMMAND}"
      "-DSOURCE_DIR=${CMAKE_CURRENT_SOURCE_DIR}"
      "-DOUTPUT_FILE=${LIFT_LAB_GENERATED_USER_TYPES_H}"
      "-DINPUT_FILES=${LIFT_LAB_SYSTEM_TYPE_HEADERS_JOINED}"
      -P "${CMAKE_CURRENT_SOURCE_DIR}/cmake/gen_user_types.cmake"
    DEPENDS
      ${LIFT_LAB_SYSTEM_TYPE_HEADERS}
      "${CMAKE_CURRENT_SOURCE_DIR}/cmake/gen_user_types.cmake"
    COMMENT "Generating user_types.h from system type headers"
    VERBATIM
  )

  add_custom_target(lift_lab_generate_user_types
    DEPENDS "${LIFT_LAB_GENERATED_USER_TYPES_H}"
  )

  add_library(lift_lab_user_types INTERFACE)
  add_library(lift_lab::user_types ALIAS lift_lab_user_types)
  add_dependencies(lift_lab_user_types lift_lab_generate_user_types)
  target_include_directories(lift_lab_user_types
    INTERFACE
      "${CMAKE_BINARY_DIR}/generated/include"
  )

  # Config system (standalone library; no transport dependency).
  add_library(lift_lab_config_system STATIC
    src/systems/config/config_system.cpp
  )
  add_library(lift_lab::config_system ALIAS lift_lab_config_system)
  target_compile_features(lift_lab_config_system PUBLIC cxx_std_23)
  target_include_directories(lift_lab_config_system
    PUBLIC
      "${CMAKE_CURRENT_SOURCE_DIR}/src"
  )
  target_link_libraries(lift_lab_config_system
    PUBLIC
      ws::error
      ws::bus
      ws::config
      nlohmann_json::nlohmann_json
  )
  lift_lab_enable_warnings(lift_lab_config_system)

  # Transport system (standalone Boost.Beast library; communicates with peer systems only via ws::Bus).
  add_library(lift_lab_transport_system STATIC
    src/systems/transport/api_response.cpp
    src/systems/transport/proto_mapping.cpp
    src/systems/transport/routes_catalog.cpp
    src/systems/transport/routes_sync.cpp
    src/systems/transport/transport_system.cpp
  )
  add_library(lift_lab::transport_system ALIAS lift_lab_transport_system)
  target_compile_features(lift_lab_transport_system PUBLIC cxx_std_23)
  target_include_directories(lift_lab_transport_system
    PUBLIC
      "${CMAKE_CURRENT_SOURCE_DIR}/src"
  )
  target_link_libraries(lift_lab_transport_system
    PUBLIC
      ws::error
      ws::bus
    PRIVATE
      lift_lab::boost_headers
      lift_lab::core
      lift_lab::proto
      nlohmann_json::nlohmann_json
  )
  lift_lab_enable_warnings(lift_lab_transport_system)

  # Persistence system (standalone SQLite WAL repository & migrations; communicates via ws::Bus).
  if(TARGET SQLite3::SQLite3)
    set(LIFT_LAB_SQLITE3_TARGET SQLite3::SQLite3)
  else()
    set(LIFT_LAB_SQLITE3_TARGET SQLite::SQLite3)
  endif()

  add_library(lift_lab_persistence_system STATIC
    src/systems/persistence/sqlite_store.cpp
    src/systems/persistence/persistence_system.cpp
  )
  add_library(lift_lab::persistence_system ALIAS lift_lab_persistence_system)
  target_compile_features(lift_lab_persistence_system PUBLIC cxx_std_23)
  target_include_directories(lift_lab_persistence_system
    PUBLIC
      "${CMAKE_CURRENT_SOURCE_DIR}/src"
  )
  target_link_libraries(lift_lab_persistence_system
    PUBLIC
      ws::error
      ws::bus
      lift_lab::core
    PRIVATE
      ${LIFT_LAB_SQLITE3_TARGET}
      nlohmann_json::nlohmann_json
  )
  lift_lab_enable_warnings(lift_lab_persistence_system)

  # Catalog & Program system (domain validation, seeding, balance preview; communicates with persistence only via ws::Bus).
  add_library(lift_lab_catalog_program_system STATIC
    src/systems/catalog_program/catalog_program_system.cpp
  )
  add_library(lift_lab::catalog_program_system ALIAS lift_lab_catalog_program_system)
  target_compile_features(lift_lab_catalog_program_system PUBLIC cxx_std_23)
  target_include_directories(lift_lab_catalog_program_system
    PUBLIC
      "${CMAKE_CURRENT_SOURCE_DIR}/src"
  )
  target_link_libraries(lift_lab_catalog_program_system
    PUBLIC
      ws::error
      ws::bus
      lift_lab::core
    PRIVATE
      nlohmann_json::nlohmann_json
  )
  lift_lab_enable_warnings(lift_lab_catalog_program_system)

  # Session sync system (hydration and upload; communicates with persistence and
  # catalog_program only via ws::Bus).
  add_library(lift_lab_session_sync_system STATIC
    src/systems/session_sync/session_sync_system.cpp
  )
  add_library(lift_lab::session_sync_system ALIAS lift_lab_session_sync_system)
  target_compile_features(lift_lab_session_sync_system PUBLIC cxx_std_23)
  target_include_directories(lift_lab_session_sync_system
    PUBLIC
      "${CMAKE_CURRENT_SOURCE_DIR}/src"
  )
  target_link_libraries(lift_lab_session_sync_system
    PUBLIC
      ws::error
      ws::bus
      lift_lab::core
  )
  lift_lab_enable_warnings(lift_lab_session_sync_system)

  # Artifact 1 + 3: public user_api.h + hidden Pimpl src/app/app_api.cpp.
  # src/ and system targets are strictly PRIVATE so user code cannot include internal headers.
  add_library(lift_lab_user_api STATIC
    src/app/app_api.cpp
  )
  add_library(lift_lab::user_api ALIAS lift_lab_user_api)
  target_compile_features(lift_lab_user_api PUBLIC cxx_std_23)
  target_include_directories(lift_lab_user_api
    PUBLIC
      "${CMAKE_CURRENT_SOURCE_DIR}/include"
    PRIVATE
      "${CMAKE_CURRENT_SOURCE_DIR}/src"
  )
  target_link_libraries(lift_lab_user_api
    PUBLIC
      ws::error
      lift_lab::user_types
    PRIVATE
      lift_lab::config_system
      lift_lab::persistence_system
      lift_lab::catalog_program_system
      lift_lab::session_sync_system
      lift_lab::transport_system
      ws::bus
  )
  lift_lab_enable_warnings(lift_lab_user_api)

  # Enforce at configure time that lift_lab_user_api does not leak src/ publicly.
  get_target_property(_user_api_pub_inc lift_lab_user_api INTERFACE_INCLUDE_DIRECTORIES)
  foreach(_inc_dir IN LISTS _user_api_pub_inc)
    if("${_inc_dir}" STREQUAL "${CMAKE_CURRENT_SOURCE_DIR}/src")
      message(FATAL_ERROR "lift_lab_user_api must not expose src/ in INTERFACE_INCLUDE_DIRECTORIES")
    endif()
  endforeach()

  # Artifact 4: user entry point linking ONLY lift_lab::user_api.
  add_executable(lift-lab-server
    app/main.cpp
  )
  target_compile_features(lift-lab-server PRIVATE cxx_std_23)
  target_link_libraries(lift-lab-server
    PRIVATE
      lift_lab::user_api
  )
  lift_lab_enable_warnings(lift-lab-server)

  if(BUILD_TESTING AND LIFT_LAB_BUILD_TESTS)
    find_package(Catch2 ${LIFT_LAB_CATCH2_MIN_VERSION} CONFIG REQUIRED)
    include(Catch)

    add_executable(lift_lab_smoke_test
      tests/cpp/smoke_test.cpp
    )
    target_compile_features(lift_lab_smoke_test PRIVATE cxx_std_23)
    target_link_libraries(lift_lab_smoke_test
      PRIVATE
        lift_lab::smoke
        Catch2::Catch2WithMain
    )
    lift_lab_enable_warnings(lift_lab_smoke_test)

    catch_discover_tests(lift_lab_smoke_test
      DISCOVERY_MODE PRE_TEST
      PROPERTIES TIMEOUT ${LIFT_LAB_DEFAULT_TEST_TIMEOUT}
    )

    add_executable(lift_lab_base_libs_smoke_test
      tests/cpp/base_libs_smoke_test.cpp
    )
    target_compile_features(lift_lab_base_libs_smoke_test PRIVATE cxx_std_23)
    target_link_libraries(lift_lab_base_libs_smoke_test
      PRIVATE
        ws::error
        ws::bus
        ws::config
        Catch2::Catch2WithMain
    )
    lift_lab_enable_warnings(lift_lab_base_libs_smoke_test)

    catch_discover_tests(lift_lab_base_libs_smoke_test
      DISCOVERY_MODE PRE_TEST
      PROPERTIES TIMEOUT ${LIFT_LAB_DEFAULT_TEST_TIMEOUT}
    )

    add_executable(lift_lab_config_system_test
      tests/cpp/config_system_test.cpp
    )
    target_compile_features(lift_lab_config_system_test PRIVATE cxx_std_23)
    target_link_libraries(lift_lab_config_system_test
      PRIVATE
        lift_lab::config_system
        Catch2::Catch2WithMain
    )
    lift_lab_enable_warnings(lift_lab_config_system_test)

    catch_discover_tests(lift_lab_config_system_test
      DISCOVERY_MODE PRE_TEST
      PROPERTIES TIMEOUT ${LIFT_LAB_DEFAULT_TEST_TIMEOUT}
    )

    add_executable(lift_lab_transport_system_test
      tests/cpp/transport_system_test.cpp
    )
    target_compile_features(lift_lab_transport_system_test PRIVATE cxx_std_23)
    target_link_libraries(lift_lab_transport_system_test
      PRIVATE
        lift_lab::transport_system
        lift_lab::core
        lift_lab::boost_headers
        nlohmann_json::nlohmann_json
        Catch2::Catch2WithMain
    )
    lift_lab_enable_warnings(lift_lab_transport_system_test)

    catch_discover_tests(lift_lab_transport_system_test
      DISCOVERY_MODE PRE_TEST
      PROPERTIES TIMEOUT ${LIFT_LAB_DEFAULT_TEST_TIMEOUT}
    )

    add_executable(lift_lab_app_boundary_test
      tests/cpp/app_boundary_test.cpp
    )
    target_compile_features(lift_lab_app_boundary_test PRIVATE cxx_std_23)
    target_link_libraries(lift_lab_app_boundary_test
      PRIVATE
        lift_lab::user_api
        lift_lab::boost_headers
        nlohmann_json::nlohmann_json
        Catch2::Catch2WithMain
    )
    lift_lab_enable_warnings(lift_lab_app_boundary_test)

    catch_discover_tests(lift_lab_app_boundary_test
      WORKING_DIRECTORY "${CMAKE_CURRENT_SOURCE_DIR}"
      DISCOVERY_MODE PRE_TEST
      PROPERTIES TIMEOUT ${LIFT_LAB_DEFAULT_TEST_TIMEOUT}
    )

    add_executable(lift_lab_lift_core_domain_test
      tests/cpp/lift_core_domain_test.cpp
    )
    target_compile_features(lift_lab_lift_core_domain_test PRIVATE cxx_std_23)
    target_link_libraries(lift_lab_lift_core_domain_test
      PRIVATE
        lift_lab::core
        Catch2::Catch2WithMain
    )
    lift_lab_enable_warnings(lift_lab_lift_core_domain_test)

    catch_discover_tests(lift_lab_lift_core_domain_test
      DISCOVERY_MODE PRE_TEST
      PROPERTIES TIMEOUT ${LIFT_LAB_DEFAULT_TEST_TIMEOUT}
    )

    add_executable(lift_lab_sync_contract_test
      tests/cpp/sync_contract_test.cpp
    )
    target_compile_features(lift_lab_sync_contract_test PRIVATE cxx_std_23)
    target_link_libraries(lift_lab_sync_contract_test
      PRIVATE
        lift_lab::proto
        Catch2::Catch2WithMain
    )
    lift_lab_enable_warnings(lift_lab_sync_contract_test)

    catch_discover_tests(lift_lab_sync_contract_test
      DISCOVERY_MODE PRE_TEST
      PROPERTIES TIMEOUT ${LIFT_LAB_DEFAULT_TEST_TIMEOUT}
    )

    add_executable(lift_lab_persistence_system_test
      tests/cpp/persistence_system_test.cpp
    )
    target_compile_features(lift_lab_persistence_system_test PRIVATE cxx_std_23)
    target_link_libraries(lift_lab_persistence_system_test
      PRIVATE
        lift_lab::persistence_system
        ${LIFT_LAB_SQLITE3_TARGET}
        nlohmann_json::nlohmann_json
        Catch2::Catch2WithMain
    )
    lift_lab_enable_warnings(lift_lab_persistence_system_test)

    catch_discover_tests(lift_lab_persistence_system_test
      WORKING_DIRECTORY "${CMAKE_CURRENT_SOURCE_DIR}"
      DISCOVERY_MODE PRE_TEST
      PROPERTIES TIMEOUT ${LIFT_LAB_DEFAULT_TEST_TIMEOUT}
    )

    add_executable(lift_lab_data_integrity_test
      tests/cpp/data_integrity_test.cpp
    )
    target_compile_features(lift_lab_data_integrity_test PRIVATE cxx_std_23)
    target_link_libraries(lift_lab_data_integrity_test
      PRIVATE
        lift_lab::persistence_system
        ${LIFT_LAB_SQLITE3_TARGET}
        nlohmann_json::nlohmann_json
        Catch2::Catch2WithMain
    )
    lift_lab_enable_warnings(lift_lab_data_integrity_test)

    catch_discover_tests(lift_lab_data_integrity_test
      WORKING_DIRECTORY "${CMAKE_CURRENT_SOURCE_DIR}"
      DISCOVERY_MODE PRE_TEST
      PROPERTIES TIMEOUT ${LIFT_LAB_DEFAULT_TEST_TIMEOUT}
    )

    add_executable(lift_lab_catalog_program_system_test
      tests/cpp/catalog_program_system_test.cpp
    )
    target_compile_features(lift_lab_catalog_program_system_test PRIVATE cxx_std_23)
    target_link_libraries(lift_lab_catalog_program_system_test
      PRIVATE
        lift_lab::catalog_program_system
        nlohmann_json::nlohmann_json
        Catch2::Catch2WithMain
    )
    lift_lab_enable_warnings(lift_lab_catalog_program_system_test)

    catch_discover_tests(lift_lab_catalog_program_system_test
      WORKING_DIRECTORY "${CMAKE_CURRENT_SOURCE_DIR}"
      DISCOVERY_MODE PRE_TEST
      PROPERTIES TIMEOUT ${LIFT_LAB_DEFAULT_TEST_TIMEOUT}
    )

    add_executable(lift_lab_session_sync_system_test
      tests/cpp/session_sync_system_test.cpp
    )
    target_compile_features(lift_lab_session_sync_system_test PRIVATE cxx_std_23)
    target_link_libraries(lift_lab_session_sync_system_test
      PRIVATE
        lift_lab::session_sync_system
        lift_lab::transport_system
        lift_lab::proto
        Catch2::Catch2WithMain
    )
    lift_lab_enable_warnings(lift_lab_session_sync_system_test)

    catch_discover_tests(lift_lab_session_sync_system_test
      DISCOVERY_MODE PRE_TEST
      PROPERTIES TIMEOUT ${LIFT_LAB_DEFAULT_TEST_TIMEOUT}
    )

    add_executable(lift_lab_app_hardening_test
      tests/cpp/app_hardening_test.cpp
    )
    target_compile_features(lift_lab_app_hardening_test PRIVATE cxx_std_23)
    target_link_libraries(lift_lab_app_hardening_test
      PRIVATE
        lift_lab::user_api
        lift_lab::proto
        lift_lab::boost_headers
        ${LIFT_LAB_SQLITE3_TARGET}
        nlohmann_json::nlohmann_json
        Catch2::Catch2WithMain
    )
    lift_lab_enable_warnings(lift_lab_app_hardening_test)

    catch_discover_tests(lift_lab_app_hardening_test
      WORKING_DIRECTORY "${CMAKE_CURRENT_SOURCE_DIR}"
      DISCOVERY_MODE PRE_TEST
      PROPERTIES
        LABELS "integration"
        TIMEOUT ${LIFT_LAB_INTEGRATION_TEST_TIMEOUT}
    )

    add_executable(lift_lab_phase1_integration_test
      tests/cpp/phase1_integration_test.cpp
    )
    target_compile_features(lift_lab_phase1_integration_test PRIVATE cxx_std_23)
    target_link_libraries(lift_lab_phase1_integration_test
      PRIVATE
        lift_lab::user_api
        lift_lab::proto
        lift_lab::boost_headers
        nlohmann_json::nlohmann_json
        Catch2::Catch2WithMain
    )
    lift_lab_enable_warnings(lift_lab_phase1_integration_test)

    catch_discover_tests(lift_lab_phase1_integration_test
      WORKING_DIRECTORY "${CMAKE_CURRENT_SOURCE_DIR}"
      DISCOVERY_MODE PRE_TEST
      PROPERTIES
        LABELS "integration"
        TIMEOUT ${LIFT_LAB_INTEGRATION_TEST_TIMEOUT}
    )

    add_executable(lift_lab_phase2_sync_integration_test
      tests/cpp/phase2_sync_integration_test.cpp
    )
    target_compile_features(lift_lab_phase2_sync_integration_test PRIVATE cxx_std_23)
    target_link_libraries(lift_lab_phase2_sync_integration_test
      PRIVATE
        lift_lab::user_api
        lift_lab::proto
        lift_lab::boost_headers
        ${LIFT_LAB_SQLITE3_TARGET}
        nlohmann_json::nlohmann_json
        Catch2::Catch2WithMain
    )
    lift_lab_enable_warnings(lift_lab_phase2_sync_integration_test)

    catch_discover_tests(lift_lab_phase2_sync_integration_test
      WORKING_DIRECTORY "${CMAKE_CURRENT_SOURCE_DIR}"
      DISCOVERY_MODE PRE_TEST
      PROPERTIES
        LABELS "integration"
        TIMEOUT ${LIFT_LAB_INTEGRATION_TEST_TIMEOUT}
    )
  endif()
endif()
