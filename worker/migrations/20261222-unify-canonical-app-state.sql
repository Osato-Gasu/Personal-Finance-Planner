-- Unify canonical state storage onto app_state safely and idempotently.
-- D1 does not authorize TEMP objects, so the working table is a regular one.
-- `wrangler d1 execute --file` rolls everything back if a statement fails.
-- 0. Record whether the retired local_first_state table existed BEFORE this migration.
DROP TABLE IF EXISTS _pfp_migration_20261222;
CREATE TABLE _pfp_migration_20261222 (
  hadLegacy INTEGER NOT NULL,
  legacyRows INTEGER NOT NULL,
  CONSTRAINT "Migration aborted: local_first_state is not empty" CHECK (legacyRows = 0)
);
INSERT INTO _pfp_migration_20261222 (hadLegacy, legacyRows)
SELECT EXISTS (
  SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'local_first_state'
), 0;

-- Ensure the retired table name resolves cleanly for the empty-check guard on re-runs.
CREATE TABLE IF NOT EXISTS local_first_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  revision INTEGER NOT NULL CHECK (revision > 0),
  document TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);

-- 1. Abort if the retired local_first_state table contains any rows
--    (prevents accidental data loss if legacy rows exist).
UPDATE _pfp_migration_20261222
SET legacyRows = (SELECT COUNT(*) FROM local_first_state);

-- 2. Only on the initial migration (when retired local_first_state actually existed),
--    remove orphaned local_first_ops entries that were never stamped on canonical
--    app_state or app_state_history. Re-runs after canonical unification never touch
--    local_first_ops (even for revisions older than the 30-generation history window).
DELETE FROM local_first_ops
WHERE (SELECT hadLegacy FROM _pfp_migration_20261222) = 1
  AND NOT EXISTS (
    SELECT 1 FROM app_state WHERE id = 1 AND savedAt LIKE '%|' || local_first_ops.operationId
  )
  AND NOT EXISTS (
    SELECT 1 FROM app_state_history WHERE savedAt LIKE '%|' || local_first_ops.operationId
  );

DROP TABLE _pfp_migration_20261222;

-- 3. Drop the retired, verified-empty local_first_state table.
DROP TABLE local_first_state;
