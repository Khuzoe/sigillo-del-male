-- Only the request and the validated answer persist. The actor is read afresh.
CREATE TABLE IF NOT EXISTS automation_requests (
  id TEXT PRIMARY KEY,
  campaign TEXT NOT NULL,
  owner TEXT NOT NULL,
  world TEXT NOT NULL,
  actor TEXT NOT NULL,
  item TEXT NOT NULL,
  npc TEXT NOT NULL,
  ability TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('pending','working','question','ready','approved','cancelled')),
  version INTEGER NOT NULL DEFAULT 1,
  notice_version INTEGER NOT NULL DEFAULT 1,
  processor TEXT,
  history TEXT NOT NULL CHECK(json_valid(history)),
  answer TEXT CHECK(answer IS NULL OR json_valid(answer)),
  created TEXT NOT NULL,
  updated TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS automation_open_item
  ON automation_requests(campaign, owner, world, actor, item) WHERE state <> 'cancelled';
CREATE INDEX IF NOT EXISTS automation_inbox ON automation_requests(campaign, state, updated);
CREATE INDEX IF NOT EXISTS automation_owner ON automation_requests(campaign, owner, world, actor);
