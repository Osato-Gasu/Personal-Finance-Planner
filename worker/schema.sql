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
CREATE TABLE local_first_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  revision INTEGER NOT NULL CHECK (revision > 0),
  document TEXT NOT NULL CHECK (length(CAST(document AS BLOB)) <= 1999000),
  updatedAt TEXT NOT NULL
);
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
