-- 003_backup_upload: Backups können auch hochgeladen werden (Wiederherstellung von einem anderen Gerät).
-- SQLite kann CHECK-Bedingungen nicht ändern – Tabelle wird neu aufgebaut, Daten bleiben erhalten.

CREATE TABLE backup_jobs_new (
  id                    INTEGER PRIMARY KEY,
  trigger               TEXT    NOT NULL CHECK (trigger IN ('scheduled','manual','pre_restore','pre_migration','uploaded')),
  status                TEXT    NOT NULL CHECK (status IN ('running','ok','failed')),
  started_at            TEXT    NOT NULL,
  finished_at           TEXT,
  file_name             TEXT,
  size_bytes            INTEGER,
  sha256                TEXT,
  verified_at           TEXT,
  picked_up_at          TEXT,                 -- vom Windows-Agenten in den OneDrive-Ordner übernommen
  error_message         TEXT,
  deleted_at            TEXT
);
INSERT INTO backup_jobs_new SELECT * FROM backup_jobs;
DROP TABLE backup_jobs;
ALTER TABLE backup_jobs_new RENAME TO backup_jobs;
CREATE INDEX idx_backup_jobs_started ON backup_jobs(started_at);
CREATE UNIQUE INDEX idx_backup_jobs_file ON backup_jobs(file_name) WHERE file_name IS NOT NULL AND deleted_at IS NULL;
