CREATE TABLE app_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  revision INTEGER NOT NULL CHECK (revision > 0),
  schemaVersion INTEGER NOT NULL CHECK (schemaVersion = 10),
  payload TEXT NOT NULL CHECK (length(CAST(payload AS BLOB)) <= 1999000),
  savedAt TEXT NOT NULL
);
CREATE TABLE app_state_history (
  revision INTEGER PRIMARY KEY,
  schemaVersion INTEGER NOT NULL,
  payload TEXT NOT NULL,
  savedAt TEXT NOT NULL
);
CREATE TRIGGER archive_state AFTER UPDATE ON app_state
BEGIN
  INSERT INTO app_state_history VALUES (OLD.revision, OLD.schemaVersion, OLD.payload, OLD.savedAt);
  DELETE FROM app_state_history WHERE revision <= NEW.revision - 31;
END;
CREATE TABLE local_first_ops (
  operationId TEXT PRIMARY KEY,
  revision INTEGER NOT NULL,
  createdAt TEXT NOT NULL
);
CREATE TABLE local_first_tombstones (
  collection TEXT NOT NULL,
  rowId TEXT NOT NULL,
  deletedAt TEXT NOT NULL,
  PRIMARY KEY (collection, rowId)
);
-- Months of savings actuals that a new version of app_state no longer holds.
-- They were already entered or cleared, so the legacy conversion must skip
-- them, also after their member returns. No amounts, and nothing deletes rows.
-- A trigger keeps this in the same commit as every write, by any Worker version.
CREATE TABLE savings_processed_months (
  memberId TEXT NOT NULL,
  month TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('member-absent', 'key-missing')),
  PRIMARY KEY (memberId, month)
);
CREATE TRIGGER keep_savings_processed AFTER UPDATE OF payload ON app_state
BEGIN
  INSERT OR IGNORE INTO savings_processed_months (memberId, month, reason)
  SELECT memberId, month,
    CASE WHEN memberId IN (
      SELECT json_extract(value, '$.id') FROM json_each(NEW.payload, '$.members')
    ) THEN 'key-missing' ELSE 'member-absent' END
  FROM (
    SELECT json_extract(record.value, '$.memberId') AS memberId, entry.key AS month
    FROM json_each(OLD.payload, '$.savingsActuals') AS record, json_each(record.value, '$.months') AS entry
    UNION
    SELECT json_extract(record.value, '$.memberId'), entry.key
    FROM json_each(OLD.payload, '$.savingsActuals') AS record, json_each(record.value, '$.cleared') AS entry
  )
  WHERE (memberId, month) NOT IN (
    SELECT json_extract(record.value, '$.memberId') AS memberId, entry.key AS month
    FROM json_each(NEW.payload, '$.savingsActuals') AS record, json_each(record.value, '$.months') AS entry
    UNION
    SELECT json_extract(record.value, '$.memberId'), entry.key
    FROM json_each(NEW.payload, '$.savingsActuals') AS record, json_each(record.value, '$.cleared') AS entry
  );
END;
