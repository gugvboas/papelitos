import type { Pool, PoolClient } from 'pg'

// Datas em milissegundos (BIGINT). JSON fica em TEXT para o pacote voltar idêntico.
const SCHEMA = `
BEGIN;
SELECT pg_advisory_xact_lock(7263548);
CREATE TABLE IF NOT EXISTS sessions (
  id         INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  last_seen  BIGINT NOT NULL
);
-- Depois de 'ended' ou 'expired', só restam o código e a fase.
CREATE TABLE IF NOT EXISTS rooms (
  id               INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code             TEXT NOT NULL UNIQUE,
  phase            TEXT NOT NULL CHECK (phase IN ('open','closed','ended','expired')),
  host_session     INTEGER REFERENCES sessions(id) ON DELETE SET NULL,
  request_id       TEXT,
  host_name        TEXT NOT NULL,
  words_per_person INTEGER NOT NULL,
  settings         TEXT NOT NULL,
  package          TEXT,
  last_activity    BIGINT NOT NULL,
  UNIQUE (host_session, request_id)
);
CREATE TABLE IF NOT EXISTS members (
  id         INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  public_id  TEXT NOT NULL UNIQUE,
  room_id    INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  name_key   TEXT NOT NULL,
  team       INTEGER NOT NULL CHECK (team IN (0, 1)),
  is_host    BOOLEAN NOT NULL,
  ready      BOOLEAN NOT NULL DEFAULT FALSE,
  UNIQUE (room_id, session_id),
  UNIQUE (room_id, name_key)
);
CREATE TABLE IF NOT EXISTS words (
  member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  position  INTEGER NOT NULL,
  text      TEXT NOT NULL,
  PRIMARY KEY (member_id, position)
);
CREATE TABLE IF NOT EXISTS rate_limits (
  key      TEXT PRIMARY KEY,
  count    INTEGER NOT NULL,
  reset_at BIGINT NOT NULL
);
-- Quem entra por um celular emprestado não tem sessão própria (session_id nulo).
-- A checagem evita travar a tabela a cada início da função.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = current_schema() AND table_name = 'members' AND column_name = 'added_by') THEN
    ALTER TABLE members
      ALTER COLUMN session_id DROP NOT NULL,
      ADD COLUMN added_by INTEGER REFERENCES sessions(id) ON DELETE SET NULL,
      ADD COLUMN request_id TEXT;
  END IF;
END $$;
COMMIT;
`

export interface Queries {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>
}
export interface Db extends Queries {
  transaction<T>(fn: (tx: Queries) => Promise<T>): Promise<T>
  close(): Promise<void>
}

/** Postgres de verdade. `onPool` permite à Vercel fechar conexões ociosas ao suspender. */
export async function openPostgres(url: string, onPool?: (pool: Pool) => void): Promise<Db> {
  const { default: pg } = await import('pg')
  pg.types.setTypeParser(pg.types.builtins.INT8, Number)
  const pool = new pg.Pool({ connectionString: url, max: 5, idleTimeoutMillis: 5000, connectionTimeoutMillis: 8000 })
  // Conexão ociosa derrubada pelo banco: o pool abre outra na próxima consulta.
  pool.on('error', (e) => console.error('Conexão ociosa perdida:', e.name))
  onPool?.(pool)
  const on = (c: Pool | PoolClient): Queries => ({
    query: async <T>(sql: string, params: unknown[] = []) => (await c.query(sql, params)).rows as T[],
  })
  await pool.query(SCHEMA)
  return {
    ...on(pool),
    async transaction(fn) {
      const client = await pool.connect()
      let broken = false
      try {
        await client.query('BEGIN')
        const out = await fn(on(client))
        await client.query('COMMIT')
        return out
      } catch (e) {
        await client.query('ROLLBACK').catch(() => { broken = true })
        throw e
      } finally {
        client.release(broken)
      }
    },
    close: () => pool.end(),
  }
}

/** Postgres embutido, para desenvolver e testar sem instalar banco. Sem `dir`, fica em memória. */
export async function openEmbedded(dir?: string): Promise<Db> {
  const { PGlite } = await import('@electric-sql/pglite')
  const lite = await PGlite.create(dir)
  await lite.exec(SCHEMA)
  return {
    query: async <T>(sql: string, params: unknown[] = []) => (await lite.query<T>(sql, params)).rows,
    transaction: (fn) =>
      lite.transaction((tx) => fn({ query: async <T>(sql: string, params: unknown[] = []) => (await tx.query<T>(sql, params)).rows })),
    close: () => lite.close(),
  }
}
