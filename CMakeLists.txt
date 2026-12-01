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

include(CTest)
include(cmake/warnings.cmake)

# Consume deps.json for shared library search paths and pinned dependency versions.
set(LIFT_LAB_DEPS_FILE "${CMAKE_CURRENT_SOURCE_DIR}/deps.json")
set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS "${LIFT_LAB_DEPS_FILE}")
file(READ "${LIFT_LAB_DEPS_FILE}" LIFT_LAB_DEPS_JSON)

string(JSON LIFT_LAB_SEARCH_PATHS_LEN LENGTH "${LIFT_LAB_DEPS_JSON}" search_paths)
math(EXPR LIFT_LAB_SEARCH_PATHS_LAST "${LIFT_LAB_SEARCH_PATHS_LEN} - 1")
if(LIFT_LAB_SEARCH_PATHS_LAST GREATER_EQUAL 0)
  foreach(_idx RANGE 0 ${LIFT_LAB_SEARCH_PATHS_LAST})
    string(JSON _raw_path GET "${LIFT_LAB_DEPS_JSON}" search_paths ${_idx})
    if(DEFINED ENV{WS_ROOT} AND NOT "$ENV{WS_ROOT}" STREQUAL "")
      string(REPLACE "$WS_ROOT" "$ENV{WS_ROOT}" _resolved_path "${_raw_path}")
    else()
      set(_resolved_path "${_raw_path}")
    endif()
    if(EXISTS "${_resolved_path}")
      list(APPEND CMAKE_PREFIX_PATH "${_resolved_path}")
    endif()
  endforeach()
endif()

set(LIFT_LAB_CATCH2_MIN_VERSION "3.7.0")
string(JSON LIFT_LAB_DEPS_LEN LENGTH "${LIFT_LAB_DEPS_JSON}" dependencies)
math(EXPR LIFT_LAB_DEPS_LAST "${LIFT_LAB_DEPS_LEN} - 1")
if(LIFT_LAB_DEPS_LAST GREATER_EQUAL 0)
  foreach(_idx RANGE 0 ${LIFT_LAB_DEPS_LAST})
    string(JSON _dep_name GET "${LIFT_LAB_DEPS_JSON}" dependencies ${_idx} name)
    if(_dep_name STREQUAL "Catch2")
      string(JSON LIFT_LAB_CATCH2_MIN_VERSION GET "${LIFT_LAB_DEPS_JSON}" dependencies ${_idx} min_version)
    endif()
  endforeach()
endif()

# Tiny C++23 smoke static library built on all presets (including Emscripten/WASM).
add_library(lift_lab_smoke STATIC
  tests/cpp/smoke_test.cpp
)
add_library(lift_lab::smoke ALIAS lift_lab_smoke)
target_compile_features(lift_lab_smoke PUBLIC cxx_std_23)
target_compile_definitions(lift_lab_smoke PRIVATE LIFT_LAB_SMOKE_LIB_ONLY)
lift_lab_enable_warnings(lift_lab_smoke)

if(EMSCRIPTEN)
  message(STATUS "lift_lab: Emscripten/WASM preset active; skipping host Catch2 test executables")
elseif(BUILD_TESTING AND LIFT_LAB_BUILD_TESTS)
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
endif()
