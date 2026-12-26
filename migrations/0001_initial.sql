-- Lift Lab initial schema migration (version 0001_initial)
-- Standard SQL designed for SQLite WAL today and straightforward PostgreSQL migration later.
-- All user-owned tables include user_id in their primary key and leading covering indexes
-- to guarantee strict multi-tenant isolation.

CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at_epoch_ms INTEGER NOT NULL
);

-- =============================================================================
-- Global catalog tables (append-only master exercise registry)
-- =============================================================================

CREATE TABLE IF NOT EXISTS muscle_groups (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  region INTEGER NOT NULL,
  default_recovery_hours INTEGER NOT NULL,
  default_min_freq_per_week INTEGER NOT NULL,
  default_max_freq_per_week INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS master_exercises (
  id TEXT PRIMARY KEY,
  canonical_name TEXT NOT NULL,
  movement_pattern INTEGER NOT NULL,
  equipment_category INTEGER NOT NULL,
  primary_muscle_group_id TEXT NOT NULL,
  secondary_muscles_json TEXT NOT NULL DEFAULT '[]',
  is_benchmark_eligible INTEGER NOT NULL DEFAULT 0,
  biomechanical_profile TEXT NOT NULL DEFAULT '',
  created_at_epoch_ms INTEGER NOT NULL,
  FOREIGN KEY (primary_muscle_group_id) REFERENCES muscle_groups(id)
);

CREATE INDEX IF NOT EXISTS idx_master_exercises_primary_muscle
  ON master_exercises(primary_muscle_group_id, canonical_name);

CREATE INDEX IF NOT EXISTS idx_master_exercises_canonical_name
  ON master_exercises(canonical_name);

CREATE TRIGGER IF NOT EXISTS trg_master_exercises_no_update
BEFORE UPDATE ON master_exercises
BEGIN
  SELECT RAISE(ABORT, 'master_exercises is append-only: UPDATE is forbidden');
END;

CREATE TRIGGER IF NOT EXISTS trg_master_exercises_no_delete
BEFORE DELETE ON master_exercises
BEGIN
  SELECT RAISE(ABORT, 'master_exercises is append-only: DELETE is forbidden');
END;

-- =============================================================================
-- User-scoped exercise overlays, equipment setup profiles, and pinned notes
-- =============================================================================

CREATE TABLE IF NOT EXISTS user_exercise_overlays (
  user_id TEXT NOT NULL,
  exercise_ref_id TEXT NOT NULL,
  master_exercise_id TEXT,
  is_custom INTEGER NOT NULL DEFAULT 0,
  custom_name TEXT,
  custom_primary_muscle_id TEXT,
  custom_secondary_muscles_json TEXT NOT NULL DEFAULT '[]',
  is_benchmark_eligible_override INTEGER,
  is_archived INTEGER NOT NULL DEFAULT 0,
  updated_at_epoch_ms INTEGER NOT NULL,
  version INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, exercise_ref_id),
  FOREIGN KEY (master_exercise_id) REFERENCES master_exercises(id),
  FOREIGN KEY (custom_primary_muscle_id) REFERENCES muscle_groups(id)
);

CREATE INDEX IF NOT EXISTS idx_user_exercise_overlays_user_archived
  ON user_exercise_overlays(user_id, is_archived, exercise_ref_id);

CREATE TABLE IF NOT EXISTS equipment_setup_profiles (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  exercise_ref_id TEXT NOT NULL,
  profile_name TEXT NOT NULL,
  is_default INTEGER NOT NULL DEFAULT 0,
  attributes_json TEXT NOT NULL DEFAULT '{}',
  load_increment_kg REAL NOT NULL DEFAULT 0.0,
  updated_at_epoch_ms INTEGER NOT NULL,
  version INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, id)
);

CREATE INDEX IF NOT EXISTS idx_equipment_setup_profiles_user_exercise
  ON equipment_setup_profiles(user_id, exercise_ref_id, is_default, profile_name);

CREATE TABLE IF NOT EXISTS pinned_notes (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  exercise_ref_id TEXT NOT NULL,
  program_id TEXT,
  content TEXT NOT NULL,
  status INTEGER NOT NULL,
  updated_at_epoch_ms INTEGER NOT NULL,
  version INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, id)
);

CREATE INDEX IF NOT EXISTS idx_pinned_notes_user_exercise_status
  ON pinned_notes(user_id, exercise_ref_id, status, updated_at_epoch_ms);

-- =============================================================================
-- User-scoped programs, mesocycles, split days, and exercise slots
-- =============================================================================

CREATE TABLE IF NOT EXISTS programs (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  goal TEXT NOT NULL DEFAULT '',
  status INTEGER NOT NULL,
  history_window_x INTEGER NOT NULL,
  active_mesocycle_id TEXT,
  created_at_epoch_ms INTEGER NOT NULL,
  updated_at_epoch_ms INTEGER NOT NULL,
  PRIMARY KEY (user_id, id)
);

CREATE INDEX IF NOT EXISTS idx_programs_user_status
  ON programs(user_id, status, updated_at_epoch_ms);

CREATE TABLE IF NOT EXISTS mesocycles (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  program_id TEXT NOT NULL,
  cycle_number INTEGER NOT NULL,
  current_phase INTEGER NOT NULL,
  initial_weeks INTEGER NOT NULL,
  intense_weeks INTEGER NOT NULL,
  deload_weeks INTEGER NOT NULL,
  benchmark_weeks INTEGER NOT NULL,
  start_date_epoch_ms INTEGER NOT NULL,
  end_date_epoch_ms INTEGER,
  benchmark_discontinuous INTEGER NOT NULL DEFAULT 0,
  updated_at_epoch_ms INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, id),
  FOREIGN KEY (user_id, program_id) REFERENCES programs(user_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_mesocycles_user_program
  ON mesocycles(user_id, program_id, cycle_number);

CREATE TABLE IF NOT EXISTS workout_split_days (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  program_id TEXT NOT NULL,
  day_index INTEGER NOT NULL,
  name TEXT NOT NULL,
  target_muscle_group_ids_json TEXT NOT NULL DEFAULT '[]',
  PRIMARY KEY (user_id, id),
  FOREIGN KEY (user_id, program_id) REFERENCES programs(user_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_workout_split_days_user_program
  ON workout_split_days(user_id, program_id, day_index);

CREATE TABLE IF NOT EXISTS program_exercise_slots (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  split_day_id TEXT NOT NULL,
  order_index INTEGER NOT NULL,
  exercise_ref_id TEXT NOT NULL,
  equipment_profile_id TEXT,
  structural_type INTEGER NOT NULL,
  superset_group_id TEXT,
  is_benchmark INTEGER NOT NULL DEFAULT 0,
  planned_warmups_json TEXT NOT NULL DEFAULT '[]',
  target_sets INTEGER NOT NULL,
  target_rep_spec_kind INTEGER NOT NULL DEFAULT 0,
  target_rep_min INTEGER,
  target_rep_max INTEGER,
  target_total_rep_pool INTEGER,
  starting_weight_kg REAL,
  weight_unit INTEGER NOT NULL,
  default_intensifier INTEGER NOT NULL,
  program_comments TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (user_id, id),
  FOREIGN KEY (user_id, split_day_id) REFERENCES workout_split_days(user_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_program_exercise_slots_user_split_day
  ON program_exercise_slots(user_id, split_day_id, order_index);

-- =============================================================================
-- User-scoped workout ledger: sessions, performed exercises/sets, and log notes
-- =============================================================================

CREATE TABLE IF NOT EXISTS workout_sessions (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  mesocycle_id TEXT NOT NULL,
  split_day_id TEXT NOT NULL,
  phase_tag INTEGER NOT NULL,
  started_at_epoch_ms INTEGER NOT NULL,
  completed_at_epoch_ms INTEGER,
  device_id TEXT NOT NULL DEFAULT '',
  sync_status INTEGER NOT NULL,
  readiness_tag INTEGER,
  context_tags_json TEXT NOT NULL DEFAULT '[]',
  PRIMARY KEY (user_id, id)
);

CREATE INDEX IF NOT EXISTS idx_workout_sessions_user_started
  ON workout_sessions(user_id, started_at_epoch_ms, id);

CREATE INDEX IF NOT EXISTS idx_workout_sessions_user_mesocycle
  ON workout_sessions(user_id, mesocycle_id, started_at_epoch_ms);

CREATE TABLE IF NOT EXISTS performed_exercises (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  program_slot_id TEXT,
  planned_exercise_ref_id TEXT NOT NULL,
  actual_exercise_ref_id TEXT NOT NULL,
  swap_reason TEXT,
  superset_group_id TEXT,
  execution_order INTEGER NOT NULL,
  structural_type INTEGER NOT NULL,
  equipment_profile_snapshot_json TEXT,
  rep_target_established INTEGER,
  total_rep_pool_target INTEGER,
  timer_enabled INTEGER NOT NULL DEFAULT 0,
  joint_flag INTEGER,
  stimulus_rating INTEGER,
  PRIMARY KEY (user_id, id),
  FOREIGN KEY (user_id, session_id) REFERENCES workout_sessions(user_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_performed_exercises_user_session
  ON performed_exercises(user_id, session_id, execution_order, id);

CREATE INDEX IF NOT EXISTS idx_performed_exercises_user_actual
  ON performed_exercises(user_id, actual_exercise_ref_id);

CREATE TABLE IF NOT EXISTS performed_sets (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  performed_exercise_id TEXT NOT NULL,
  set_index INTEGER NOT NULL,
  set_kind INTEGER NOT NULL,
  rest_before_sec INTEGER,
  set_duration_sec INTEGER,
  avg_rep_time_sec REAL,
  prescribed_target_weight_kg REAL,
  prescribed_target_reps INTEGER,
  prescribed_target_rir REAL,
  prescribed_policy_version TEXT,
  PRIMARY KEY (user_id, id),
  FOREIGN KEY (user_id, performed_exercise_id) REFERENCES performed_exercises(user_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_performed_sets_user_exercise
  ON performed_sets(user_id, performed_exercise_id, set_index, id);

CREATE TABLE IF NOT EXISTS performed_set_clusters (
  user_id TEXT NOT NULL,
  performed_set_id TEXT NOT NULL,
  cluster_index INTEGER NOT NULL,
  cluster_type INTEGER NOT NULL,
  weight_kg REAL NOT NULL,
  weight_unit INTEGER NOT NULL,
  reps_completed INTEGER NOT NULL,
  rir REAL,
  failure_rep_marker INTEGER,
  predicted_failure_rep INTEGER,
  followup_next_cluster_type INTEGER,
  followup_target_weight_kg REAL,
  followup_target_reps INTEGER,
  intra_cluster_rest_sec INTEGER,
  PRIMARY KEY (user_id, performed_set_id, cluster_index),
  FOREIGN KEY (user_id, performed_set_id) REFERENCES performed_sets(user_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS session_log_notes (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  performed_exercise_id TEXT,
  content TEXT NOT NULL,
  created_at_epoch_ms INTEGER NOT NULL,
  PRIMARY KEY (user_id, id),
  FOREIGN KEY (user_id, session_id) REFERENCES workout_sessions(user_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_session_log_notes_user_session
  ON session_log_notes(user_id, session_id, created_at_epoch_ms);

-- =============================================================================
-- User-scoped schedule adjustments and adaptive recommendations
-- =============================================================================

CREATE TABLE IF NOT EXISTS schedule_adjustments (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  mesocycle_id TEXT NOT NULL,
  planned_split_day_id TEXT NOT NULL,
  occurred_date TEXT NOT NULL,
  kind INTEGER NOT NULL,
  resolution_mode INTEGER NOT NULL,
  replaced_muscle_group_id TEXT,
  substitute_muscle_group_id TEXT,
  reason TEXT,
  apply_to_future_proposal_flag INTEGER NOT NULL DEFAULT 0,
  created_at_epoch_ms INTEGER NOT NULL,
  PRIMARY KEY (user_id, id)
);

CREATE INDEX IF NOT EXISTS idx_schedule_adjustments_user_mesocycle
  ON schedule_adjustments(user_id, mesocycle_id, occurred_date);

CREATE TABLE IF NOT EXISTS recommendations (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  program_id TEXT NOT NULL,
  program_slot_id TEXT,
  kind INTEGER NOT NULL,
  status INTEGER NOT NULL,
  title TEXT NOT NULL,
  rationale TEXT NOT NULL,
  evidence_json TEXT NOT NULL DEFAULT '{}',
  created_at_epoch_ms INTEGER NOT NULL,
  resolved_at_epoch_ms INTEGER,
  PRIMARY KEY (user_id, id),
  FOREIGN KEY (user_id, program_id) REFERENCES programs(user_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_recommendations_user_program_status
  ON recommendations(user_id, program_id, status, created_at_epoch_ms);
