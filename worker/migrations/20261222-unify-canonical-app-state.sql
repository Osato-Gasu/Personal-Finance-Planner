-- Unify canonical state storage onto app_state safely and idempotently.
-- 0. Record whether the retired local_first_state table existed BEFORE this migration.
CREATE TEMP TABLE IF NOT EXISTS _pfp_had_legacy_table (had INTEGER NOT NULL);
DELETE FROM _pfp_had_legacy_table;
INSERT INTO _pfp_had_legacy_table (had)
SELECT EXISTS (
  SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'local_first_state'
);

-- Ensure the retired table name resolves cleanly for the empty-check guard on re-runs.
CREATE TABLE IF NOT EXISTS local_first_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  revision INTEGER NOT NULL CHECK (revision > 0),
  document TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);

-- 1. Abort if the retired local_first_state table contains any rows
--    (prevents accidental data loss if legacy rows exist).
CREATE TEMP TABLE IF NOT EXISTS _pfp_migration_guard (id INTEGER PRIMARY KEY);
DROP TRIGGER IF EXISTS temp._pfp_guard_non_empty_local_first_state;
CREATE TEMP TRIGGER _pfp_guard_non_empty_local_first_state
BEFORE INSERT ON _pfp_migration_guard
WHEN (SELECT COUNT(*) FROM local_first_state) > 0
BEGIN
  SELECT RAISE(ABORT, 'Migration aborted: local_first_state is not empty');
END;
INSERT OR REPLACE INTO _pfp_migration_guard (id) VALUES (1);
DROP TRIGGER IF EXISTS temp._pfp_guard_non_empty_local_first_state;
DROP TABLE IF EXISTS _pfp_migration_guard;

-- 2. Only on the initial migration (when retired local_first_state actually existed),
--    remove orphaned local_first_ops entries that were never stamped on canonical
--    app_state or app_state_history. Re-runs after canonical unification never touch
--    local_first_ops (even for revisions older than the 30-generation history window).
DELETE FROM local_first_ops
WHERE (SELECT had FROM _pfp_had_legacy_table) = 1
  AND NOT EXISTS (
    SELECT 1 FROM app_state WHERE id = 1 AND savedAt LIKE '%|' || local_first_ops.operationId
  )
  AND NOT EXISTS (
    SELECT 1 FROM app_state_history WHERE savedAt LIKE '%|' || local_first_ops.operationId
  );

DROP TABLE IF EXISTS _pfp_had_legacy_table;

-- 3. Drop the retired, verified-empty local_first_state table.
DROP TABLE IF EXISTS local_first_state;
