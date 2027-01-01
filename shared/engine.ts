// Regras da partida como funções puras. Relógio e sorteio entram por `Ctx`.
import { COUNTDOWN_MS, TAP_GUARD_MS } from './config.ts'
import { randomId, shuffle, type Rng } from './random.ts'
import { rulesOrDefault, type SkipRule } from './rules.ts'
import { textKey } from './text.ts'
import type { Card, GamePackage, Player, TeamIndex } from './types.ts'

export interface Ctx { now: number; rng: Rng }

export interface HitEvent { cardId: string; team: TeamIndex; round: number; turn: number }
export interface SkipEvent extends HitEvent { id: string; cost: number }

export type Phase =
  | 'preview' // pacote gravado, ordem dos times à vista
  | 'handoff' // tela neutra: passe o celular
  | 'ready' // regra da rodada, já com a pessoa da vez
  | 'countdown' // 3, 2, 1
  | 'turn'
  | 'paused'
  | 'turnSummary'
  | 'roundSummary'
  | 'final'

export type TurnEnd = 'timeout' | 'passed'

export interface GameState {
  version: 1
  matchId: string
  pkg: GamePackage
  phase: Phase
  round: number
  turnId: number
  activeTeam: TeamIndex
  queues: [string[], string[]]
  queueIndex: [number, number]
  /** IDs por acertar na rodada. O primeiro é a carta atual. */
  pending: string[]
  hits: HitEvent[]
  skips: SkipEvent[]
  /** Último acerto ou pulo do turno, com a fila de antes dele. */
  lastEvent: { kind: 'hit' | 'skip'; cardId: string; prevPending: string[] } | null
  /** Instante de término do turno em curso. */
  deadline: number | null
  /** Saldo congelado: pausa manual ou preparação para retomar. */
  remainingMs: number | null
  countdownEndsAt: number | null
  /** Carta escondida com o prazo correndo (aba trocada, tela bloqueada, recarga). */
  concealed: boolean
  /**
   * Palavra escondida por quem joga. `seen`: já foi vista, então o acerto continua liberado.
   * `new`: chegou escondida porque a anterior estava; junto com `concealed`, trava o acerto até ser vista.
   * Ausente em partidas salvas por versões antigas.
   */
  cover?: 'seen' | 'new' | null
  turnEnd: TurnEnd | null
  /** Toques antes deste instante são tratados como toque duplo. */
  guardUntil: number
}

export type Action =
  | { type: 'START' }
  | { type: 'TAKE_PHONE' }
  | { type: 'BEGIN' }
  | { type: 'TICK' }
  | { type: 'HIT'; turnId: number; cardId: string }
  | { type: 'SKIP'; turnId: number; cardId: string }
  | { type: 'UNDO'; turnId: number }
  | { type: 'PAUSE' }
  | { type: 'RESUME' }
  | { type: 'PASS' }
  | { type: 'CONCEAL' }
  | { type: 'REVEAL' }
  | { type: 'COVER' }
  | { type: 'CONTINUE' }
  | { type: 'RELOAD' }
  | { type: 'REMATCH' }

export type Rejection =
  | 'phase' | 'stale' | 'double_tap' | 'expired' | 'concealed'
  | 'nothing_to_undo' | SkipBlock
export type SkipBlock = 'skip_disabled' | 'skip_quota' | 'skip_last_card'

export interface Result { state: GameState; rejected?: Rejection }

// ---------- consultas ----------

export const otherTeam = (t: TeamIndex): TeamIndex => (t === 0 ? 1 : 0)
export const currentRule = (s: GameState): SkipRule => s.pkg.rules[s.round]!
export const cardById = (s: GameState, id: string): Card => s.pkg.cards.find((c) => c.id === id)!
export const currentCard = (s: GameState): Card | null => (s.pending[0] ? cardById(s, s.pending[0]) : null)

export function playerAt(s: GameState, team: TeamIndex, offset = 0): Player {
  const q = s.queues[team]
  const id = q[(s.queueIndex[team] + offset) % q.length]!
  return s.pkg.teams[team].players.find((p) => p.id === id)!
}
export const activePlayer = (s: GameState) => playerAt(s, s.activeTeam)

/** Tempo restante do turno. Limitado à duração para tolerar ajuste do relógio do aparelho. */
export function timeLeft(s: GameState, now: number): number {
  const full = s.pkg.turnSeconds * 1000
  const raw = s.deadline !== null ? s.deadline - now : (s.remainingMs ?? full)
  return Math.min(full, Math.max(0, raw))
}

/** Pulos que ainda cabem na cota; null quando não há limite. */
export function skipsLeft(s: GameState): number | null {
  const rule = currentRule(s)
  if (rule.mode === 'disabled') return 0
  if (rule.mode === 'unlimited') return null
  const used = s.skips.filter((e) =>
    rule.scope === 'turn' ? e.turn === s.turnId : e.round === s.round && e.team === s.activeTeam,
  ).length
  return Math.max(0, rule.limit! - used)
}

export function skipBlock(s: GameState): SkipBlock | null {
  if (currentRule(s).mode === 'disabled') return 'skip_disabled'
  if (skipsLeft(s) === 0) return 'skip_quota'
  if (s.pending.length <= 1) return 'skip_last_card'
  return null
}

export interface Tally { hits: number; skips: number; discount: number; net: number }

export function tally(s: GameState, f: { team?: TeamIndex; round?: number; turn?: number }): Tally {
  const match = (e: HitEvent) =>
    (f.team === undefined || e.team === f.team) &&
    (f.round === undefined || e.round === f.round) &&
    (f.turn === undefined || e.turn === f.turn)
  const hits = s.hits.filter(match).length
  const skips = s.skips.filter(match)
  const discount = skips.reduce((sum, e) => sum + e.cost, 0)
  return { hits, skips: skips.length, discount, net: hits - discount }
}

export function winner(s: GameState): TeamIndex | null {
  const [a, b] = [tally(s, { team: 0 }).net, tally(s, { team: 1 }).net]
  return a === b ? null : a > b ? 0 : 1
}

// ---------- filas de cartas ----------

/** Se o topo repete o texto recém-exibido, antecipa a primeira carta de texto diferente. */
function avoidRepeat(s: GameState, pending: string[], lastCardId: string | null): string[] {
  if (!lastCardId || pending.length < 2) return pending
  const key = (id: string) => textKey(cardById(s, id).text)
  const last = key(lastCardId)
  if (key(pending[0]!) !== last) return pending
  const i = pending.findIndex((id) => key(id) !== last)
  if (i < 0) return pending
  return [pending[i]!, ...pending.slice(0, i), ...pending.slice(i + 1)]
}

/** Reordena o mínimo para que textos iguais só fiquem vizinhos quando for inevitável. */
export function spreadRepeats(cards: Card[]): string[] {
  const rest = cards.map((c) => ({ id: c.id, key: textKey(c.text) }))
  const counts = new Map<string, number>()
  for (const c of rest) counts.set(c.key, (counts.get(c.key) ?? 0) + 1)
  const out: string[] = []
  let prev: string | null = null
  while (rest.length) {
    // Um texto que ocupa mais da metade do que sobra precisa sair agora.
    const cap = Math.ceil((rest.length - 1) / 2)
    let i = rest.findIndex((c) => c.key !== prev && counts.get(c.key)! > cap)
    if (i < 0) i = rest.findIndex((c) => c.key !== prev)
    if (i < 0) i = 0
    const [c] = rest.splice(i, 1)
    counts.set(c!.key, counts.get(c!.key)! - 1)
    prev = c!.key
    out.push(c!.id)
  }
  return out
}

// ---------- transições ----------

const guard = (now: number) => now + TAP_GUARD_MS

function baseGame(pkg: GamePackage, matchId: string, start: TeamIndex, queues: [string[], string[]], pending: string[]): GameState {
  return {
    version: 1, matchId, pkg, phase: 'preview', round: 0, turnId: 1, activeTeam: start,
    queues, queueIndex: [0, 0], pending, hits: [], skips: [], lastEvent: null,
    deadline: null, remainingMs: null, countdownEndsAt: null, concealed: false, cover: null, turnEnd: null, guardUntil: 0,
  }
}

/** Primeira partida: usa os sorteios do pacote. */
export function createGame(raw: GamePackage): GameState {
  const pkg = { ...raw, rules: rulesOrDefault(raw.rules) }
  return baseGame(pkg, pkg.gameId, pkg.startingTeam, pkg.queues, spreadRepeats(pkg.cards))
}

function rematch(s: GameState, ctx: Ctx): GameState {
  return baseGame(
    s.pkg,
    randomId(),
    ctx.rng() < 0.5 ? 0 : 1,
    [shuffle(s.queues[0], ctx.rng), shuffle(s.queues[1], ctx.rng)],
    spreadRepeats(shuffle(s.pkg.cards, ctx.rng)),
  )
}

/** Encerra a vez: a carta aberta volta ao fim da fila e nada é cobrado. */
function endTurn(s: GameState, now: number, reason: TurnEnd): GameState {
  const [open, ...rest] = s.pending
  return {
    ...s, phase: 'turnSummary', turnEnd: reason, pending: open ? avoidRepeat(s, [...rest, open], open) : rest,
    deadline: null, remainingMs: null, countdownEndsAt: null, concealed: false, cover: null, guardUntil: guard(now),
  }
}

function nextTurn(s: GameState, now: number): GameState {
  const queueIndex: [number, number] = [...s.queueIndex]
  queueIndex[s.activeTeam] = (queueIndex[s.activeTeam] + 1) % s.queues[s.activeTeam].length
  return {
    ...s, phase: 'handoff', turnId: s.turnId + 1, activeTeam: otherTeam(s.activeTeam), queueIndex,
    lastEvent: null, deadline: null, remainingMs: null, countdownEndsAt: null, concealed: false, cover: null,
    turnEnd: null, guardUntil: guard(now),
  }
}

function undo(s: GameState, now: number): Result {
  const last = s.lastEvent
  if (!last) return { state: s, rejected: 'nothing_to_undo' }
  const base: GameState = {
    ...s, lastEvent: null, guardUntil: guard(now),
    hits: last.kind === 'hit' ? s.hits.slice(0, -1) : s.hits,
    skips: last.kind === 'skip' ? s.skips.slice(0, -1) : s.skips,
  }
  // Com o celular largado, desfazer também não expõe a carta que volta.
  if (s.phase === 'turn') return { state: { ...base, pending: last.prevPending, concealed: s.concealed || !!s.cover, cover: null } }
  if (s.phase === 'turnSummary') {
    // A vez já acabou: o papelito só volta a ficar pendente.
    return { state: { ...base, pending: last.kind === 'hit' ? [...s.pending, last.cardId] : s.pending } }
  }
  // Resumo da rodada: o prazo original continua valendo, sem devolver tempo.
  const reopened: GameState = { ...base, pending: last.prevPending, phase: 'turn', concealed: true, cover: null }
  return { state: now >= s.deadline! ? endTurn(reopened, now, 'timeout') : reopened }
}

function play(s: GameState, a: Extract<Action, { type: 'HIT' | 'SKIP' }>, now: number): Result {
  if (a.turnId !== s.turnId || a.cardId !== s.pending[0]) return { state: s, rejected: 'stale' }
  if (s.concealed) return { state: s, rejected: 'concealed' }
  const [cardId, ...rest] = s.pending as [string, ...string[]]
  const event: HitEvent = { cardId, team: s.activeTeam, round: s.round, turn: s.turnId }
  // Se a palavra estava escondida, a próxima também chega escondida.
  const common = { guardUntil: guard(now), concealed: !!s.cover, cover: s.cover ? 'new' as const : null }

  if (a.type === 'SKIP') {
    const blocked = skipBlock(s)
    if (blocked) return { state: s, rejected: blocked }
    const skip: SkipEvent = { ...event, id: randomId(), cost: currentRule(s).costPoints }
    return {
      state: {
        ...s, ...common, skips: [...s.skips, skip],
        pending: avoidRepeat(s, [...rest, cardId], cardId),
        lastEvent: { kind: 'skip', cardId, prevPending: s.pending },
      },
    }
  }
  const state: GameState = {
    ...s, ...common, hits: [...s.hits, event], pending: avoidRepeat(s, rest, cardId),
    lastEvent: { kind: 'hit', cardId, prevPending: s.pending },
  }
  // O prazo fica guardado para o caso de o último acerto ser desfeito.
  return { state: rest.length ? state : { ...state, phase: 'roundSummary', concealed: false, cover: null } }
}

const isTap = (a: Action) => !['TICK', 'CONCEAL', 'RELOAD', 'PAUSE', 'UNDO'].includes(a.type)

export function reduce(s: GameState, a: Action, ctx: Ctx): Result {
  const { now } = ctx
  const reject = (rejected: Rejection): Result => ({ state: s, rejected })

  // O prazo vence antes de qualquer ação, inclusive no instante zero.
  if (s.phase === 'turn' && now >= s.deadline!) {
    return { state: endTurn(s, now, 'timeout'), ...(a.type === 'TICK' ? {} : { rejected: 'expired' as const }) }
  }
  // O segundo limite evita travar se o relógio do aparelho for atrasado.
  const wait = s.guardUntil - now
  // Esconder a palavra (sozinha ou com um toque) não pode engolir um acerto marcado logo em seguida.
  const justCovered = s.cover === 'seen' && (a.type === 'HIT' || a.type === 'SKIP')
  if (isTap(a) && !justCovered && wait > 0 && wait <= TAP_GUARD_MS) return reject('double_tap')

  const at = (...phases: Phase[]) => phases.includes(s.phase)

  switch (a.type) {
    case 'START':
      return at('preview') ? { state: { ...s, phase: 'handoff', guardUntil: guard(now) } } : reject('phase')

    case 'TAKE_PHONE':
      return at('handoff') ? { state: { ...s, phase: 'ready', guardUntil: guard(now) } } : reject('phase')

    case 'BEGIN':
      return at('ready') ? { state: { ...s, phase: 'countdown', countdownEndsAt: now + COUNTDOWN_MS } } : reject('phase')

    case 'TICK': {
      if (!at('countdown') || now < s.countdownEndsAt!) return { state: s }
      const duration = s.remainingMs ?? s.pkg.turnSeconds * 1000
      return {
        state: {
          ...s, phase: 'turn', deadline: now + duration, remainingMs: null, countdownEndsAt: null,
          // Quem pausou com a palavra escondida volta com ela escondida.
          concealed: !!s.cover, cover: s.cover === 'new' ? 'new' : null, guardUntil: guard(now),
        },
      }
    }

    case 'HIT':
    case 'SKIP':
      return at('turn') ? play(s, a, now) : reject('phase')

    case 'UNDO':
      if (a.turnId !== s.turnId) return reject('stale')
      return at('turn', 'turnSummary', 'roundSummary') ? undo(s, now) : reject('phase')

    case 'PAUSE':
      return at('turn')
        ? { state: { ...s, phase: 'paused', remainingMs: timeLeft(s, now), deadline: null, concealed: false, guardUntil: guard(now) } }
        : reject('phase')

    case 'RESUME':
      return at('paused') ? { state: { ...s, phase: 'countdown', countdownEndsAt: now + COUNTDOWN_MS } } : reject('phase')

    case 'PASS':
      return at('paused') ? { state: endTurn(s, now, 'passed') } : reject('phase')

    case 'CONCEAL':
      if (at('turn')) return { state: s.concealed ? s : { ...s, concealed: true, cover: null } }
      // Preparação interrompida volta para antes dela, sem revelar carta.
      if (at('countdown')) {
        return { state: { ...s, phase: s.remainingMs === null ? 'handoff' : 'paused', countdownEndsAt: null } }
      }
      return { state: s }

    case 'REVEAL':
      return at('turn') && (s.concealed || s.cover)
        ? { state: { ...s, concealed: false, cover: null, guardUntil: guard(now) } }
        : reject('phase')

    case 'COVER':
      return at('turn') && !s.concealed && !s.cover
        ? { state: { ...s, cover: 'seen', guardUntil: guard(now) } }
        : reject('phase')

    case 'RELOAD':
      if (at('ready')) return { state: { ...s, phase: 'handoff' } }
      return reduce(s, { type: 'CONCEAL' }, ctx)

    case 'CONTINUE': {
      if (at('turnSummary')) return { state: nextTurn(s, now) }
      if (!at('roundSummary')) return reject('phase')
      if (s.round === s.pkg.rules.length - 1) {
        return { state: { ...s, phase: 'final', lastEvent: null, deadline: null, guardUntil: guard(now) } }
      }
      const lastCard = s.hits.at(-1)!.cardId
      const pending = avoidRepeat(s, spreadRepeats(shuffle(s.pkg.cards, ctx.rng)), lastCard)
      return { state: { ...nextTurn(s, now), round: s.round + 1, pending } }
    }

    case 'REMATCH':
      return at('final') ? { state: rematch(s, ctx) } : reject('phase')
  }
}
