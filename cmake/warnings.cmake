include_guard(GLOBAL)

add_library(lift_lab_warnings INTERFACE)
add_library(lift_lab::warnings ALIAS lift_lab_warnings)

if(CMAKE_CXX_COMPILER_ID MATCHES "GNU|Clang")
  target_compile_options(lift_lab_warnings INTERFACE
    -Wall
    -Wextra
    -Werror
  )
endif()

function(lift_lab_enable_warnings target_name)
  if(NOT TARGET "${target_name}")
    message(FATAL_ERROR "lift_lab_enable_warnings: target '${target_name}' does not exist")
  endif()

  get_target_property(_target_type "${target_name}" TYPE)
  if(_target_type STREQUAL "INTERFACE_LIBRARY")
    target_link_libraries("${target_name}" INTERFACE lift_lab::warnings)
  else()
    target_link_libraries("${target_name}" PRIVATE lift_lab::warnings)
  endif()
endfunction()
