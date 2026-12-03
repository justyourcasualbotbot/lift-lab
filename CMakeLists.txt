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
endif()
