-- Keep the processed months of savings actuals (TASK-207).
-- Apply before the Worker that needs it: that Worker refuses a restore without
-- this table. Additive and safe to run again; app_state is not changed.
-- Months of savings actuals that a new version of app_state no longer holds.
-- They were already entered or cleared, so the legacy conversion must skip
-- them, also after their member returns. No amounts, and nothing deletes rows.
-- A trigger keeps this in the same commit as every write, by any Worker version.
CREATE TABLE IF NOT EXISTS savings_processed_months (
  memberId TEXT NOT NULL,
  month TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('member-absent', 'key-missing')),
  PRIMARY KEY (memberId, month)
);
DROP TRIGGER IF EXISTS keep_savings_processed;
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
-- Start from what the stored versions still show. Nothing else is guessed.
INSERT OR IGNORE INTO savings_processed_months (memberId, month, reason)
SELECT memberId, month,
  CASE WHEN memberId IN (
    SELECT json_extract(value, '$.id') FROM json_each((SELECT payload FROM app_state WHERE id = 1), '$.members')
  ) THEN 'key-missing' ELSE 'member-absent' END
FROM (
  SELECT json_extract(record.value, '$.memberId') AS memberId, entry.key AS month
  FROM app_state_history AS version, json_each(version.payload, '$.savingsActuals') AS record, json_each(record.value, '$.months') AS entry
  UNION
  SELECT json_extract(record.value, '$.memberId'), entry.key
  FROM app_state_history AS version, json_each(version.payload, '$.savingsActuals') AS record, json_each(record.value, '$.cleared') AS entry
)
WHERE (memberId, month) NOT IN (
  SELECT json_extract(record.value, '$.memberId') AS memberId, entry.key AS month
  FROM json_each((SELECT payload FROM app_state WHERE id = 1), '$.savingsActuals') AS record, json_each(record.value, '$.months') AS entry
  UNION
  SELECT json_extract(record.value, '$.memberId'), entry.key
  FROM json_each((SELECT payload FROM app_state WHERE id = 1), '$.savingsActuals') AS record, json_each(record.value, '$.cleared') AS entry
);
