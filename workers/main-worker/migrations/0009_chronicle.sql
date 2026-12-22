-- Chronicle keeps its own history. No operation overwrites a hand-written dossier
-- or journal entry. The primary key also serializes concurrent writers.
CREATE TABLE IF NOT EXISTS chronicle_revisions (
  campaign_id TEXT NOT NULL,
  record_id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision > 0),
  source_revision INTEGER NOT NULL,
  previous_source INTEGER NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('publish','undo')),
  payload TEXT,
  changed_at TEXT NOT NULL,
  author TEXT NOT NULL,
  PRIMARY KEY (campaign_id,record_id,revision),
  CHECK ((action = 'publish' AND source_revision = revision AND payload IS NOT NULL)
      OR (action = 'undo' AND source_revision < revision AND payload IS NULL))
) WITHOUT ROWID;
