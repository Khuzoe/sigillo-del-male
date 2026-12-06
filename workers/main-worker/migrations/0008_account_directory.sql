CREATE TABLE wiki_campaigns (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  dm_account_id TEXT NOT NULL,
  custom INTEGER NOT NULL CHECK (custom IN (0, 1)),
  revision INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE wiki_accounts (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  discord_id TEXT UNIQUE,
  active INTEGER NOT NULL CHECK (active IN (0, 1)),
  code_hash TEXT UNIQUE,
  session_version INTEGER NOT NULL DEFAULT 0,
  revision INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE wiki_players (
  campaign_id TEXT NOT NULL,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  account_id TEXT NOT NULL,
  active INTEGER NOT NULL CHECK (active IN (0, 1)),
  override_owner INTEGER NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('wiki', 'foundry', 'static')),
  revision INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (campaign_id, id)
);
