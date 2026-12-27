import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const SCHEMA = `
CREATE TABLE IF NOT EXISTS sessions (
  id         INTEGER PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  last_seen  INTEGER NOT NULL
) STRICT;

-- Depois de 'ended' ou 'expired', só restam o código e a fase.
CREATE TABLE IF NOT EXISTS rooms (
  id               INTEGER PRIMARY KEY,
  code             TEXT NOT NULL UNIQUE,
  phase            TEXT NOT NULL CHECK (phase IN ('open','closed','ended','expired')),
  host_session     INTEGER REFERENCES sessions(id) ON DELETE SET NULL,
  request_id       TEXT,
  host_name        TEXT NOT NULL,
  words_per_person INTEGER NOT NULL,
  settings         TEXT NOT NULL,
  package          TEXT,
  last_activity    INTEGER NOT NULL,
  UNIQUE (host_session, request_id)
) STRICT;

CREATE TABLE IF NOT EXISTS members (
  id         INTEGER PRIMARY KEY,
  public_id  TEXT NOT NULL UNIQUE,
  room_id    INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  name_key   TEXT NOT NULL,
  team       INTEGER NOT NULL CHECK (team IN (0, 1)),
  is_host    INTEGER NOT NULL,
  ready      INTEGER NOT NULL DEFAULT 0,
  UNIQUE (room_id, session_id),
  UNIQUE (room_id, name_key)
) STRICT;

CREATE TABLE IF NOT EXISTS words (
  member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  position  INTEGER NOT NULL,
  text      TEXT NOT NULL,
  PRIMARY KEY (member_id, position)
) STRICT;
`

export type Db = DatabaseSync

export function openDb(path: string): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const db = new DatabaseSync(path, { timeout: 5000 })
  // secure_delete zera no arquivo as páginas de palavras apagadas.
  db.exec('PRAGMA journal_mode = WAL; PRAGMA secure_delete = ON;')
  db.exec(SCHEMA)
  return db
}

/** Todas as consultas são síncronas, então a transação nunca intercala com outra requisição. */
export function transaction<T>(db: Db, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const out = fn()
    db.exec('COMMIT')
    return out
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
}
