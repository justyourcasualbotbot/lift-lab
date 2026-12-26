-- Lift Lab migration 0002: optimistic locking for programs.
-- Existing rows become version 1, so the next update must send 1.
ALTER TABLE programs ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
