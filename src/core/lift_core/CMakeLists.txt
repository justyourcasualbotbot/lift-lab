add_library(lift_core STATIC
  src/balance.cpp
  src/metrics.cpp
  src/validators.cpp
)
add_library(lift_lab::core ALIAS lift_core)

target_compile_features(lift_core PUBLIC cxx_std_23)

target_include_directories(lift_core
  PUBLIC
    "${CMAKE_CURRENT_SOURCE_DIR}/include"
)

# Zero I/O, zero SQLite, zero Boost, zero Protobuf runtime: ws::error + C++23 stdlib ONLY.
target_link_libraries(lift_core
  PUBLIC
    ws::error
)

if(COMMAND lift_lab_enable_warnings)
  lift_lab_enable_warnings(lift_core)
else()
  if(CMAKE_CXX_COMPILER_ID MATCHES "GNU|Clang|AppleClang")
    target_compile_options(lift_core PRIVATE -Wall -Wextra -Werror)
  endif()
endif()
