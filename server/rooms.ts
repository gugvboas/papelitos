import { createHash, randomBytes, randomInt } from 'node:crypto'
import {
  CODE_ALPHABET, CODE_LENGTH, MAX_MEMBERS, NAME_MAX, ROOM_TTL_MS, TURN_SECONDS, WORDS_PER_PERSON,
} from '../shared/config.ts'
import { closeBlockers } from '../shared/lobby.ts'
import { cryptoRng, randomId, shuffle } from '../shared/random.ts'
import { isValidRoundRules } from '../shared/rules.ts'
import { checkWords, cleanText, isValidCode, isValidName, isValidTeamName, normalizeCode, textKey } from '../shared/text.ts'
import type { CreateRoomInput, GamePackage, MemberView, RoomSettings, RoomView, TeamIndex } from '../shared/types.ts'
import type { Db, Queries } from './db.ts'
import { ApiError } from './errors.ts'

interface RoomRow {
  id: number
  code: string
  phase: 'open' | 'closed' | 'ended' | 'expired'
  host_session: number | null
  host_name: string
  words_per_person: number
  settings: string
  package: string | null
  last_activity: number
}
interface MemberRow {
  id: number
  public_id: string
  /** Nulo para quem entrou por um celular emprestado. */
  session_id: number | null
  added_by: number | null
  request_id: string | null
  name: string
  name_key: string
  team: TeamIndex
  is_host: boolean
  ready: boolean
}

const TOUCH_EVERY_MS = 5 * 60 * 1000
const TOMBSTONE_MS = 7 * 24 * 60 * 60 * 1000
const SESSION_MS = 30 * 24 * 60 * 60 * 1000

const hash = (token: string) => createHash('sha256').update(token).digest('hex')
const invalid = (message: string, extra?: Record<string, unknown>) => new ApiError(400, 'invalid', message, extra)
const closed = () => new ApiError(409, 'room_closed', 'A sala já foi fechada. Esta alteração não entrou na partida.')

const notMember = (room: RoomRow) =>
  new ApiError(403, 'not_member', 'Entre na sala para continuar.', { phase: room.phase })

const isRequestId = (v: unknown): v is string => typeof v === 'string' && v.length >= 8 && v.length <= 64

type Body = Record<string, unknown>
export const asBody = (v: unknown): Body => {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw invalid('Requisição inválida.')
  return v as Body
}

function parseWordList(v: unknown): string[] {
  if (!Array.isArray(v) || !v.every((w) => typeof w === 'string')) throw invalid('Lista inválida.')
  return v as string[]
}

function parseSettings(b: Body): RoomSettings {
  const { turnSeconds, rules, teamNames } = b
  if (!(TURN_SECONDS.options as readonly unknown[]).includes(turnSeconds)) throw invalid('Duração do turno inválida.')
  if (!isValidRoundRules(rules)) throw invalid('Regras de pulo inválidas.')
  if (!Array.isArray(teamNames) || teamNames.length !== 2 || !teamNames.every((n) => typeof n === 'string' && isValidTeamName(n))) {
    throw invalid('Nome de time inválido.')
  }
  const names = teamNames.map(cleanText) as [string, string]
  if (textKey(names[0]) === textKey(names[1])) throw invalid('Os times precisam de nomes diferentes.')
  return {
    turnSeconds: turnSeconds as number,
    rules: rules.map(({ mode, limit, scope, costPoints }) => ({ mode, limit, scope, costPoints })) as RoomSettings['rules'],
    teamNames: names,
  }
}

function parseName(v: unknown): string {
  if (typeof v !== 'string' || !isValidName(v)) throw invalid(`Use um nome de 1 a ${NAME_MAX} caracteres.`)
  return cleanText(v)
}

export class Rooms {
  private db: Db
  private now: () => number
  constructor(db: Db, now: () => number = Date.now) {
    this.db = db
    this.now = now
  }

  // ---------- sessões ----------

  async createSession(): Promise<string> {
    const token = randomBytes(32).toString('base64url')
    await this.db.query('INSERT INTO sessions (token_hash, last_seen) VALUES ($1, $2)', [hash(token), this.now()])
    return token
  }

  async findSession(token: string | undefined): Promise<number | null> {
    if (!token) return null
    const [row] = await this.db.query<{ id: number; last_seen: number }>(
      'SELECT id, last_seen FROM sessions WHERE token_hash = $1', [hash(token)],
    )
    if (!row) return null
    if (this.now() - row.last_seen > TOUCH_EVERY_MS) {
      await this.db.query('UPDATE sessions SET last_seen = $1 WHERE id = $2', [this.now(), row.id])
    }
    return row.id
  }

  // ---------- acesso ----------

  /** Com `lock`, alterações na mesma sala entram em fila até o fim da transação. */
  private async room(q: Queries, rawCode: string, lock = false): Promise<RoomRow> {
    const code = normalizeCode(rawCode)
    const [row] = isValidCode(code)
      ? await q.query<RoomRow>(`SELECT * FROM rooms WHERE code = $1 ${lock ? 'FOR UPDATE' : ''}`, [code])
      : []
    if (!row) throw new ApiError(404, 'room_not_found', 'Não achamos essa sala. Confira o código.')
    if (row.phase === 'ended') throw new ApiError(410, 'room_ended', 'Esta sala foi encerrada pelo anfitrião.')
    if (row.phase === 'expired' || this.now() - row.last_activity > ROOM_TTL_MS) {
      throw new ApiError(410, 'room_expired', 'Esta sala expirou por falta de uso. Peça um convite novo.')
    }
    return row
  }

  /** Executa `fn` com a sala travada e registra a atividade. */
  private change<T>(code: string, fn: (q: Queries, room: RoomRow) => Promise<T>): Promise<T> {
    return this.db.transaction(async (q) => {
      const room = await this.room(q, code, true)
      const out = await fn(q, room)
      await q.query('UPDATE rooms SET last_activity = $1 WHERE id = $2', [this.now(), room.id])
      return out
    })
  }

  private assertHost(session: number, room: RoomRow) {
    if (room.host_session !== session) throw new ApiError(403, 'not_host', 'Só o anfitrião pode fazer isso.')
  }

  /** Alteração que só o anfitrião faz, e só com a sala aberta. */
  private hostChange(session: number, code: string, fn: (q: Queries, room: RoomRow) => Promise<unknown>): Promise<void> {
    return this.change(code, async (q, room) => {
      this.assertHost(session, room)
      if (room.phase !== 'open') throw closed()
      await fn(q, room)
    })
  }

  private members(q: Queries, roomId: number): Promise<MemberRow[]> {
    return q.query<MemberRow>('SELECT * FROM members WHERE room_id = $1 ORDER BY id', [roomId])
  }

  private async me(q: Queries, session: number, room: RoomRow): Promise<MemberRow> {
    const [row] = await q.query<MemberRow>('SELECT * FROM members WHERE room_id = $1 AND session_id = $2', [room.id, session])
    if (!row) throw notMember(room)
    return row
  }

  // ---------- sala ----------

  async create(session: number, raw: unknown): Promise<{ code: string }> {
    const b = asBody(raw) as Body & Partial<CreateRoomInput>
    const settings = parseSettings(b)
    const hostName = parseName(b.hostName)
    const { requestId, hostPlays, wordsPerPerson: n } = b
    if (!isRequestId(requestId)) throw invalid('Requisição inválida.')
    if (typeof hostPlays !== 'boolean') throw invalid('Requisição inválida.')
    if (!Number.isInteger(n) || n! < WORDS_PER_PERSON.min || n! > WORDS_PER_PERSON.max) {
      throw invalid(`Cada pessoa envia de ${WORDS_PER_PERSON.min} a ${WORDS_PER_PERSON.max} palavras.`)
    }
    return this.db.transaction(async (q) => {
      for (;;) {
        const code = Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('')
        const [room] = await q.query<{ id: number }>(
          `INSERT INTO rooms (code, phase, host_session, request_id, host_name, words_per_person, settings, last_activity)
           VALUES ($1, 'open', $2, $3, $4, $5, $6, $7) ON CONFLICT DO NOTHING RETURNING id`,
          [code, session, requestId, hostName, n, JSON.stringify(settings), this.now()],
        )
        if (room) {
          if (hostPlays) await this.insertMember(q, room.id, session, hostName, 0, true)
          return { code }
        }
        // Conflito: ou é o reenvio da mesma criação, ou o código sorteado já existe.
        const [existing] = await q.query<{ code: string }>(
          'SELECT code FROM rooms WHERE host_session = $1 AND request_id = $2', [session, requestId],
        )
        if (existing) return existing
      }
    })
  }

  private async insertMember(
    q: Queries, roomId: number, session: number | null, name: string, team: TeamIndex, isHost: boolean,
    guest: { addedBy: number; requestId: string } | null = null,
  ): Promise<number> {
    const [row] = await q.query<{ id: number }>(
      `INSERT INTO members (public_id, room_id, session_id, name, name_key, team, is_host, added_by, request_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
      [randomId(), roomId, session, name, textKey(name), team, isHost, guest?.addedBy ?? null, guest?.requestId ?? null],
    )
    return row!.id
  }

  /** Confere vaga e nome livre e devolve o time com menos gente. */
  private placeFor(members: MemberRow[], name: string): TeamIndex {
    if (members.length >= MAX_MEMBERS) throw new ApiError(409, 'room_full', 'A sala está cheia.')
    const taken = new Set(members.map((m) => m.name_key))
    if (taken.has(textKey(name))) {
      throw new ApiError(409, 'name_taken', 'Já tem alguém com esse nome.', { suggestion: suggestName(name, taken) })
    }
    const count = (t: TeamIndex) => members.filter((m) => m.team === t).length
    return count(1) < count(0) ? 1 : 0
  }

  async join(session: number, code: string, raw: unknown): Promise<void> {
    const name = parseName(asBody(raw).name)
    await this.change(code, async (q, room) => {
      // Repetir a entrada (rede instável, toque duplo) mantém a inscrição existente.
      const members = await this.members(q, room.id)
      if (members.some((m) => m.session_id === session)) return
      if (room.phase !== 'open') throw new ApiError(409, 'room_closed', 'A coleta desta sala já terminou.')
      if (room.host_session === session) throw new ApiError(409, 'is_host', 'Você está organizando esta sala.')
      await this.insertMember(q, room.id, session, name, this.placeFor(members, name), false)
    })
  }

  /** Quem já está na sala inscreve outra pessoa pelo próprio aparelho. Idempotente pelo `requestId`. */
  async addGuest(session: number, code: string, raw: unknown): Promise<void> {
    const b = asBody(raw)
    const { requestId } = b
    if (!isRequestId(requestId)) throw invalid('Requisição inválida.')
    const name = parseName(b.name)
    const words = parseWordList(b.words)
    await this.change(code, async (q, room) => {
      const members = await this.members(q, room.id)
      if (room.host_session !== session && !members.some((m) => m.session_id === session)) throw notMember(room)
      if (members.some((m) => m.added_by === session && m.request_id === requestId)) return
      if (room.phase !== 'open') throw closed()
      const id = await this.insertMember(q, room.id, null, name, this.placeFor(members, name), false, { addedBy: session, requestId })
      await this.putWords(q, room, id, words)
    })
  }

  async view(session: number, code: string, inviteOrigin: string | null): Promise<RoomView> {
    const room = await this.room(this.db, code)
    const isHost = room.host_session === session
    const rows = await this.members(this.db, room.id)
    const me = rows.find((m) => m.session_id === session)
    if (!isHost && !me) throw notMember(room)
    if (this.now() - room.last_activity > TOUCH_EVERY_MS) {
      await this.db.query('UPDATE rooms SET last_activity = $1 WHERE id = $2', [this.now(), room.id])
    }
    return {
      ...(JSON.parse(room.settings) as RoomSettings),
      code: room.code,
      phase: room.phase as 'open' | 'closed',
      hostName: room.host_name,
      wordsPerPerson: room.words_per_person,
      members: rows.map((m) => toView(m, session)),
      isHost,
      meId: me?.public_id ?? null,
      inviteUrl: isHost && inviteOrigin ? `${inviteOrigin}/sala/${room.code}` : null,
    }
  }

  async updateSettings(session: number, code: string, raw: unknown): Promise<void> {
    const settings = parseSettings(asBody(raw))
    await this.hostChange(session, code, (q, room) =>
      q.query('UPDATE rooms SET settings = $1 WHERE id = $2', [JSON.stringify(settings), room.id]))
  }

  async shuffleTeams(session: number, code: string): Promise<void> {
    await this.hostChange(session, code, async (q, room) => {
      const first = randomInt(2)
      for (const [i, m] of shuffle(await this.members(q, room.id), cryptoRng).entries()) {
        await q.query('UPDATE members SET team = $1 WHERE id = $2', [(i + first) % 2, m.id])
      }
    })
  }

  async moveMember(session: number, code: string, memberId: string, raw: unknown): Promise<void> {
    const { team } = asBody(raw)
    if (team !== 0 && team !== 1) throw invalid('Time inválido.')
    await this.hostChange(session, code, (q, room) =>
      q.query('UPDATE members SET team = $1 WHERE room_id = $2 AND public_id = $3', [team, room.id, memberId]))
  }

  /** O anfitrião remove qualquer pessoa; os demais, só quem inscreveram pelo próprio aparelho. */
  async removeMember(session: number, code: string, memberId: string): Promise<void> {
    await this.change(code, async (q, room) => {
      if (room.host_session !== session) {
        const members = await this.members(q, room.id)
        const inRoom = members.some((m) => m.session_id === session)
        if (!inRoom || !members.some((m) => m.public_id === memberId && m.added_by === session)) this.assertHost(session, room)
      }
      if (room.phase !== 'open') throw closed()
      await q.query('DELETE FROM members WHERE room_id = $1 AND public_id = $2', [room.id, memberId])
    })
  }

  // ---------- palavras ----------

  async myWords(session: number, code: string): Promise<string[]> {
    const room = await this.room(this.db, code)
    const me = await this.me(this.db, session, room)
    if (room.phase !== 'open') throw closed()
    const rows = await this.db.query<{ text: string }>('SELECT text FROM words WHERE member_id = $1 ORDER BY position', [me.id])
    return rows.map((r) => r.text)
  }

  async saveWords(session: number, code: string, raw: unknown): Promise<void> {
    const words = parseWordList(asBody(raw).words)
    await this.change(code, async (q, room) => {
      const me = await this.me(q, session, room)
      if (room.phase !== 'open') throw closed()
      await this.putWords(q, room, me.id, words)
    })
  }

  private async putWords(q: Queries, room: RoomRow, memberId: number, words: string[]) {
    if (words.length !== room.words_per_person) throw invalid(`Envie ${room.words_per_person} palavras.`)
    const problems = checkWords(words)
    if (problems.some(Boolean)) throw invalid('Revise as palavras marcadas.', { problems })
    await q.query('DELETE FROM words WHERE member_id = $1', [memberId])
    for (const [i, w] of words.entries()) {
      await q.query('INSERT INTO words (member_id, position, text) VALUES ($1, $2, $3)', [memberId, i, cleanText(w)])
    }
    await q.query('UPDATE members SET ready = TRUE WHERE id = $1', [memberId])
  }

  // ---------- fechamento ----------

  /** Idempotente: repetir devolve o mesmo pacote. */
  close(session: number, code: string): Promise<GamePackage> {
    return this.change(code, async (q, room) => {
      this.assertHost(session, room)
      if (room.package) return JSON.parse(room.package) as GamePackage
      const settings = JSON.parse(room.settings) as RoomSettings
      const members = await this.members(q, room.id)
      const missing = closeBlockers(members.map((m) => toView(m, session)), settings.teamNames)
      if (missing.length) throw new ApiError(409, 'not_ready', missing.join('. '), { missing })

      const words = await q.query<{ text: string }>(
        'SELECT w.text FROM words w JOIN members m ON m.id = w.member_id WHERE m.room_id = $1', [room.id],
      )
      const team = (t: TeamIndex) => ({
        name: settings.teamNames[t],
        players: members.filter((m) => m.team === t).map((m) => ({ id: m.public_id, name: m.name })),
      })
      const teams: GamePackage['teams'] = [team(0), team(1)]
      const queue = (t: TeamIndex) => shuffle(teams[t].players.map((p) => p.id), cryptoRng)
      const pkg: GamePackage = {
        version: 1,
        gameId: randomId(),
        roomCode: room.code,
        turnSeconds: settings.turnSeconds,
        rules: settings.rules,
        teams,
        startingTeam: randomInt(2) as TeamIndex,
        queues: [queue(0), queue(1)],
        cards: shuffle(words, cryptoRng).map((w) => ({ id: randomId(6), text: w.text })),
      }
      await q.query("UPDATE rooms SET phase = 'closed', package = $1 WHERE id = $2", [JSON.stringify(pkg), room.id])
      // O pacote basta daqui em diante; a relação palavra e autor deixa de existir.
      await q.query('DELETE FROM words WHERE member_id IN (SELECT id FROM members WHERE room_id = $1)', [room.id])
      return pkg
    })
  }

  async package(session: number, code: string): Promise<GamePackage> {
    const room = await this.room(this.db, code)
    this.assertHost(session, room)
    if (!room.package) throw new ApiError(409, 'not_closed', 'A sala ainda está aberta.')
    return JSON.parse(room.package) as GamePackage
  }

  async end(session: number, code: string): Promise<void> {
    await this.change(code, async (q, room) => {
      this.assertHost(session, room)
      await this.wipe(q, room.id, 'ended')
    })
  }

  private async wipe(q: Queries, roomId: number, phase: 'ended' | 'expired') {
    await q.query('DELETE FROM members WHERE room_id = $1', [roomId])
    await q.query(
      `UPDATE rooms SET phase = $1, host_session = NULL, request_id = NULL, host_name = '', settings = '{}',
       package = NULL, last_activity = $2 WHERE id = $3`,
      [phase, this.now(), roomId],
    )
  }

  /** Apaga dados de salas inativas e, depois, códigos e sessões antigos. */
  async cleanup(): Promise<void> {
    const now = this.now()
    await this.db.transaction(async (q) => {
      // Duas limpezas ao mesmo tempo dividem as salas em vez de esperar uma pela outra.
      const stale = await q.query<{ id: number }>(
        "SELECT id FROM rooms WHERE phase IN ('open','closed') AND last_activity < $1 ORDER BY id FOR UPDATE SKIP LOCKED",
        [now - ROOM_TTL_MS],
      )
      for (const r of stale) await this.wipe(q, r.id, 'expired')
    })
    await this.db.query("DELETE FROM rooms WHERE phase IN ('ended','expired') AND last_activity < $1", [now - TOMBSTONE_MS])
    await this.db.query('DELETE FROM sessions WHERE last_seen < $1', [now - SESSION_MS])
    await this.db.query('DELETE FROM rate_limits WHERE reset_at < $1', [now])
  }
}

const toView = (m: MemberRow, session: number): MemberView => ({
  id: m.public_id, name: m.name, team: m.team, ready: m.ready, isHost: m.is_host, addedByMe: m.added_by === session,
})

function suggestName(name: string, taken: Set<string>): string {
  for (let i = 2; ; i++) {
    const suffix = ` ${i}`
    const candidate = [...name].slice(0, NAME_MAX - suffix.length).join('').trimEnd() + suffix
    if (!taken.has(textKey(candidate))) return candidate
  }
}
