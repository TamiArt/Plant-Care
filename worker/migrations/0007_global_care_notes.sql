PRAGMA foreign_keys = ON;

-- Global care notes belong to the authenticated account, not a single device.
-- Keep deletions as tombstones so another device cannot resurrect old notes.
CREATE TABLE IF NOT EXISTS global_care_notes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  date TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  FOREIGN KEY (user_id)
    REFERENCES app_users(id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_global_care_notes_user_updated
ON global_care_notes(user_id, updated_at);

CREATE INDEX IF NOT EXISTS idx_global_care_notes_user_date
ON global_care_notes(user_id, date);
