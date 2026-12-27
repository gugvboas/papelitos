import { createHash, randomBytes, randomInt } from 'node:crypto'
import {
  CODE_ALPHABET, CODE_LENGTH, MAX_MEMBERS, NAME_MAX, ROOM_TTL_MS, TURN_SECONDS, WORDS_PER_PERSON,
} from '../shared/config.ts'
import { closeBlockers } from '../shared/lobby.ts'
import { cryptoRng, randomId, shuffle } from '../shared/random.ts'
import { isValidRoundRules } from '../shared/rules.ts'
import { checkWords, cleanText, isValidCode, isValidName, isValidTeamName, normalizeCode, textKey } from '../shared/text.ts'
import type { CreateRoomInput, GamePackage, MemberView, RoomSettings, RoomView, TeamIndex } from '../shared/types.ts'
import { transaction, type Db } from './db.ts'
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
  session_id: number
  name: string
  name_key: string
  team: TeamIndex
  is_host: number
  ready: number
}

const TOUCH_EVERY_MS = 5 * 60 * 1000
const TOMBSTONE_MS = 7 * 24 * 60 * 60 * 1000
const SESSION_MS = 30 * 24 * 60 * 60 * 1000

const hash = (token: string) => createHash('sha256').update(token).digest('hex')
const invalid = (message: string, extra?: Record<string, unknown>) => new ApiError(400, 'invalid', message, extra)
const closed = () => new ApiError(409, 'room_closed', 'A sala já foi fechada. Esta alteração não entrou na partida.')

type Body = Record<string, unknown>
export const asBody = (v: unknown): Body => {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw invalid('Requisição inválida.')
  return v as Body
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

  createSession(): string {
    const token = randomBytes(32).toString('base64url')
    this.db.prepare('INSERT INTO sessions (token_hash, last_seen) VALUES (?, ?)').run(hash(token), this.now())
    return token
  }

  findSession(token: string | undefined): number | null {
    if (!token) return null
    const row = this.db.prepare('SELECT id, last_seen FROM sessions WHERE token_hash = ?').get(hash(token)) as
      | { id: number; last_seen: number } | undefined
    if (!row) return null
    if (this.now() - row.last_seen > TOUCH_EVERY_MS) {
      this.db.prepare('UPDATE sessions SET last_seen = ? WHERE id = ?').run(this.now(), row.id)
    }
    return row.id
  }

  // ---------- acesso ----------

  private room(rawCode: string): RoomRow {
    const code = normalizeCode(rawCode)
    const row = isValidCode(code)
      ? (this.db.prepare('SELECT * FROM rooms WHERE code = ?').get(code) as unknown as RoomRow | undefined)
      : undefined
    if (!row) throw new ApiError(404, 'room_not_found', 'Não achamos essa sala. Confira o código.')
    if (row.phase === 'ended') throw new ApiError(410, 'room_ended', 'Esta sala foi encerrada pelo anfitrião.')
    if (row.phase === 'expired' || this.now() - row.last_activity > ROOM_TTL_MS) {
      throw new ApiError(410, 'room_expired', 'Esta sala expirou por falta de uso. Peça um convite novo.')
    }
    return row
  }

  private hostRoom(session: number, code: string): RoomRow {
    const room = this.room(code)
    if (room.host_session !== session) throw new ApiError(403, 'not_host', 'Só o anfitrião pode fazer isso.')
    return room
  }

  private openHostRoom(session: number, code: string): RoomRow {
    const room = this.hostRoom(session, code)
    if (room.phase !== 'open') throw closed()
    return room
  }

  private touch(room: RoomRow, force = true) {
    if (force || this.now() - room.last_activity > TOUCH_EVERY_MS) {
      this.db.prepare('UPDATE rooms SET last_activity = ? WHERE id = ?').run(this.now(), room.id)
    }
  }

  private members(roomId: number): MemberRow[] {
    return this.db.prepare('SELECT * FROM members WHERE room_id = ? ORDER BY id').all(roomId) as unknown as MemberRow[]
  }

  private me(session: number, room: RoomRow): MemberRow {
    const row = this.db.prepare('SELECT * FROM members WHERE room_id = ? AND session_id = ?').get(room.id, session)
    if (!row) throw new ApiError(403, 'not_member', 'Entre na sala para continuar.')
    return row as unknown as MemberRow
  }

  // ---------- sala ----------

  create(session: number, raw: unknown): { code: string } {
    const b = asBody(raw) as Body & Partial<CreateRoomInput>
    const settings = parseSettings(b)
    const hostName = parseName(b.hostName)
    const { requestId, hostPlays, wordsPerPerson: n } = b
    if (typeof requestId !== 'string' || requestId.length < 8 || requestId.length > 64) throw invalid('Requisição inválida.')
    if (typeof hostPlays !== 'boolean') throw invalid('Requisição inválida.')
    if (!Number.isInteger(n) || n! < WORDS_PER_PERSON.min || n! > WORDS_PER_PERSON.max) {
      throw invalid(`Cada pessoa envia de ${WORDS_PER_PERSON.min} a ${WORDS_PER_PERSON.max} palavras.`)
    }
    return transaction(this.db, () => {
      // Reenvio da mesma criação devolve a sala que já existe.
      const existing = this.db.prepare('SELECT code FROM rooms WHERE host_session = ? AND request_id = ?').get(session, requestId)
      if (existing) return { code: existing.code as string }
      const code = this.freshCode()
      const { lastInsertRowid } = this.db.prepare(
        `INSERT INTO rooms (code, phase, host_session, request_id, host_name, words_per_person, settings, last_activity)
         VALUES (?, 'open', ?, ?, ?, ?, ?, ?)`,
      ).run(code, session, requestId, hostName, n!, JSON.stringify(settings), this.now())
      if (hostPlays) this.insertMember(Number(lastInsertRowid), session, hostName, 0, true)
      return { code }
    })
  }

  private freshCode(): string {
    for (;;) {
      const code = Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('')
      if (!this.db.prepare('SELECT 1 FROM rooms WHERE code = ?').get(code)) return code
    }
  }

  private insertMember(roomId: number, session: number, name: string, team: TeamIndex, isHost: boolean) {
    this.db.prepare(
      'INSERT INTO members (public_id, room_id, session_id, name, name_key, team, is_host) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run(randomId(), roomId, session, name, textKey(name), team, isHost ? 1 : 0)
  }

  join(session: number, code: string, raw: unknown): void {
    const name = parseName(asBody(raw).name)
    transaction(this.db, () => {
      const room = this.room(code)
      // Repetir a entrada (rede instável, toque duplo) mantém a inscrição existente.
      const members = this.members(room.id)
      if (members.some((m) => m.session_id === session)) return
      if (room.phase !== 'open') throw new ApiError(409, 'room_closed', 'A coleta desta sala já terminou.')
      if (room.host_session === session) throw new ApiError(409, 'is_host', 'Você está organizando esta sala.')
      if (members.length >= MAX_MEMBERS) throw new ApiError(409, 'room_full', 'A sala está cheia.')
      const taken = new Set(members.map((m) => m.name_key))
      if (taken.has(textKey(name))) {
        throw new ApiError(409, 'name_taken', 'Já tem alguém com esse nome.', { suggestion: suggestName(name, taken) })
      }
      const count = (t: TeamIndex) => members.filter((m) => m.team === t).length
      this.insertMember(room.id, session, name, count(1) < count(0) ? 1 : 0, false)
      this.touch(room)
    })
  }

  view(session: number, code: string, inviteOrigin: string | null): RoomView {
    const room = this.room(code)
    const isHost = room.host_session === session
    const rows = this.members(room.id)
    const me = rows.find((m) => m.session_id === session)
    if (!isHost && !me) throw new ApiError(403, 'not_member', 'Entre na sala para continuar.', { phase: room.phase })
    this.touch(room, false)
    return {
      ...(JSON.parse(room.settings) as RoomSettings),
      code: room.code,
      phase: room.phase as 'open' | 'closed',
      hostName: room.host_name,
      wordsPerPerson: room.words_per_person,
      members: rows.map(toView),
      isHost,
      meId: me?.public_id ?? null,
      inviteUrl: isHost && inviteOrigin ? `${inviteOrigin}/sala/${room.code}` : null,
    }
  }

  updateSettings(session: number, code: string, raw: unknown): void {
    const settings = parseSettings(asBody(raw))
    transaction(this.db, () => {
      const room = this.openHostRoom(session, code)
      this.db.prepare('UPDATE rooms SET settings = ? WHERE id = ?').run(JSON.stringify(settings), room.id)
      this.touch(room)
    })
  }

  shuffleTeams(session: number, code: string): void {
    transaction(this.db, () => {
      const room = this.openHostRoom(session, code)
      const first = randomInt(2)
      const set = this.db.prepare('UPDATE members SET team = ? WHERE id = ?')
      shuffle(this.members(room.id), cryptoRng).forEach((m, i) => set.run((i + first) % 2, m.id))
      this.touch(room)
    })
  }

  moveMember(session: number, code: string, memberId: string, raw: unknown): void {
    const { team } = asBody(raw)
    if (team !== 0 && team !== 1) throw invalid('Time inválido.')
    transaction(this.db, () => {
      const room = this.openHostRoom(session, code)
      this.db.prepare('UPDATE members SET team = ? WHERE room_id = ? AND public_id = ?').run(team, room.id, memberId)
      this.touch(room)
    })
  }

  removeMember(session: number, code: string, memberId: string): void {
    transaction(this.db, () => {
      const room = this.openHostRoom(session, code)
      this.db.prepare('DELETE FROM members WHERE room_id = ? AND public_id = ?').run(room.id, memberId)
      this.touch(room)
    })
  }

  // ---------- palavras ----------

  myWords(session: number, code: string): string[] {
    const room = this.room(code)
    const me = this.me(session, room)
    if (room.phase !== 'open') throw closed()
    return this.db.prepare('SELECT text FROM words WHERE member_id = ? ORDER BY position').all(me.id).map((r) => r.text as string)
  }

  saveWords(session: number, code: string, raw: unknown): void {
    const { words } = asBody(raw)
    if (!Array.isArray(words) || !words.every((w) => typeof w === 'string')) throw invalid('Lista inválida.')
    transaction(this.db, () => {
      const room = this.room(code)
      const me = this.me(session, room)
      if (room.phase !== 'open') throw closed()
      if (words.length !== room.words_per_person) throw invalid(`Envie ${room.words_per_person} palavras.`)
      const problems = checkWords(words)
      if (problems.some(Boolean)) throw invalid('Revise as palavras marcadas.', { problems })
      this.db.prepare('DELETE FROM words WHERE member_id = ?').run(me.id)
      const insert = this.db.prepare('INSERT INTO words (member_id, position, text) VALUES (?, ?, ?)')
      words.forEach((w, i) => insert.run(me.id, i, cleanText(w)))
      this.db.prepare('UPDATE members SET ready = 1 WHERE id = ?').run(me.id)
      this.touch(room)
    })
  }

  // ---------- fechamento ----------

  /** Idempotente: repetir devolve o mesmo pacote. */
  close(session: number, code: string): GamePackage {
    return transaction(this.db, () => {
      const room = this.hostRoom(session, code)
      if (room.package) return JSON.parse(room.package) as GamePackage
      const settings = JSON.parse(room.settings) as RoomSettings
      const members = this.members(room.id)
      const missing = closeBlockers(members.map(toView), settings.teamNames)
      if (missing.length) throw new ApiError(409, 'not_ready', missing.join('. '), { missing })

      const words = this.db.prepare(
        'SELECT w.text FROM words w JOIN members m ON m.id = w.member_id WHERE m.room_id = ?',
      ).all(room.id)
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
        cards: shuffle(words, cryptoRng).map((w) => ({ id: randomId(6), text: w.text as string })),
      }
      this.db.prepare("UPDATE rooms SET phase = 'closed', package = ? WHERE id = ?").run(JSON.stringify(pkg), room.id)
      // O pacote basta daqui em diante; a relação palavra e autor deixa de existir.
      this.db.prepare('DELETE FROM words WHERE member_id IN (SELECT id FROM members WHERE room_id = ?)').run(room.id)
      this.touch(room)
      return pkg
    })
  }

  package(session: number, code: string): GamePackage {
    const room = this.hostRoom(session, code)
    if (!room.package) throw new ApiError(409, 'not_closed', 'A sala ainda está aberta.')
    return JSON.parse(room.package) as GamePackage
  }

  end(session: number, code: string): void {
    transaction(this.db, () => this.wipe(this.hostRoom(session, code).id, 'ended'))
  }

  private wipe(roomId: number, phase: 'ended' | 'expired') {
    this.db.prepare('DELETE FROM members WHERE room_id = ?').run(roomId)
    this.db.prepare(
      `UPDATE rooms SET phase = ?, host_session = NULL, request_id = NULL, host_name = '', settings = '{}',
       package = NULL, last_activity = ? WHERE id = ?`,
    ).run(phase, this.now(), roomId)
  }

  /** Apaga dados de salas inativas e, depois, códigos e sessões antigos. */
  cleanup(): void {
    const now = this.now()
    transaction(this.db, () => {
      const stale = this.db.prepare("SELECT id FROM rooms WHERE phase IN ('open','closed') AND last_activity < ?").all(now - ROOM_TTL_MS)
      for (const r of stale) this.wipe(r.id as number, 'expired')
      this.db.prepare("DELETE FROM rooms WHERE phase IN ('ended','expired') AND last_activity < ?").run(now - TOMBSTONE_MS)
      this.db.prepare('DELETE FROM sessions WHERE last_seen < ?').run(now - SESSION_MS)
    })
  }
}

const toView = (m: MemberRow): MemberView => ({
  id: m.public_id, name: m.name, team: m.team, ready: m.ready === 1, isHost: m.is_host === 1,
})

function suggestName(name: string, taken: Set<string>): string {
  for (let i = 2; ; i++) {
    const suffix = ` ${i}`
    const candidate = [...name].slice(0, NAME_MAX - suffix.length).join('').trimEnd() + suffix
    if (!taken.has(textKey(candidate))) return candidate
  }
}
