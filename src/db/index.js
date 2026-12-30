import fs from 'node:fs';
import path from 'node:path';
import * as sqlite from 'node:sqlite';

const DatabaseCtor = sqlite.Database || sqlite.DatabaseSync;

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS contacts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  phone TEXT UNIQUE,
  bsuid TEXT UNIQUE,
  username TEXT,
  display_name TEXT,
  source TEXT NOT NULL DEFAULT 'webhook',
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  opted_out INTEGER NOT NULL DEFAULT 0,
  opted_out_at TEXT,
  manually_excluded INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS drafts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mode TEXT NOT NULL,
  topic TEXT,
  language TEXT NOT NULL DEFAULT 'hi',
  theme TEXT NOT NULL DEFAULT 'auto',
  orientation TEXT NOT NULL DEFAULT 'portrait',
  custom_palette TEXT,
  badge_text TEXT NOT NULL,
  title TEXT NOT NULL,
  body_text TEXT NOT NULL,
  caption TEXT NOT NULL,
  company_name TEXT NOT NULL,
  company_tagline TEXT,
  company_contact TEXT,
  illustration_prompt TEXT,
  bg_image_path TEXT,
  bg_opacity REAL NOT NULL DEFAULT 0.96,
  status TEXT NOT NULL DEFAULT 'pending',
  media_id TEXT,
  media_uploaded_at TEXT,
  media_hash TEXT,
  send_mode TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  approved_at TEXT,
  sent_at TEXT
);

CREATE TABLE IF NOT EXISTS send_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  draft_id INTEGER NOT NULL REFERENCES drafts(id) ON DELETE CASCADE,
  contact_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  recipient_identifier TEXT NOT NULL,
  wa_message_id TEXT,
  status TEXT NOT NULL,
  error_code TEXT,
  error_message TEXT,
  attempted_at TEXT NOT NULL,
  UNIQUE(draft_id, contact_id)
);

CREATE TABLE IF NOT EXISTS seen_events (
  wamid TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  received_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sync_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_contacts_last_seen_at ON contacts(last_seen_at DESC);
CREATE INDEX IF NOT EXISTS idx_drafts_created_at ON drafts(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_send_logs_draft_id ON send_logs(draft_id);
CREATE INDEX IF NOT EXISTS idx_send_logs_wa_message_id ON send_logs(wa_message_id);
`;

const DRAFT_MIGRATIONS = [
  { name: 'language', sql: "ALTER TABLE drafts ADD COLUMN language TEXT NOT NULL DEFAULT 'hi'" },
  { name: 'theme', sql: "ALTER TABLE drafts ADD COLUMN theme TEXT NOT NULL DEFAULT 'warm_paper'" },
  { name: 'orientation', sql: "ALTER TABLE drafts ADD COLUMN orientation TEXT NOT NULL DEFAULT 'portrait'" },
  { name: 'custom_palette', sql: 'ALTER TABLE drafts ADD COLUMN custom_palette TEXT' },
  { name: 'illustration_prompt', sql: 'ALTER TABLE drafts ADD COLUMN illustration_prompt TEXT' },
  { name: 'bg_image_path', sql: 'ALTER TABLE drafts ADD COLUMN bg_image_path TEXT' },
  { name: 'bg_opacity', sql: 'ALTER TABLE drafts ADD COLUMN bg_opacity REAL NOT NULL DEFAULT 0.96' },
];

function runMigrations(db) {
  const existingCols = new Set(
    db.prepare('PRAGMA table_info(drafts)').all().map((row) => String(row.name)),
  );
  for (const col of DRAFT_MIGRATIONS) {
    if (!existingCols.has(col.name)) {
      db.exec(col.sql);
    }
  }
}

export function createDatabase(dbPath) {
  if (!DatabaseCtor) {
    throw new Error('Built-in node:sqlite Database/DatabaseSync constructor is unavailable in this Node version.');
  }

  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseCtor(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA_SQL);
  runMigrations(db);

  return {
    db,
    close() {
      db.close();
    },
  };
}
