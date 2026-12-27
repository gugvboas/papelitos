import { COUNTDOWN_MS, TAP_GUARD_MS } from '../../shared/config.ts'
import { createGame, reduce, type Action, type GameState, type Rejection } from '../../shared/engine.ts'
import { uniformRules, type RoundRules, type SkipRule } from '../../shared/rules.ts'
import type { GamePackage } from '../../shared/types.ts'

export const FREE: SkipRule = { mode: 'unlimited', limit: null, scope: null, costPoints: 0 }
export const NONE: SkipRule = { mode: 'disabled', limit: null, scope: null, costPoints: 0 }
export const limited = (limit: number, scope: 'turn' | 'teamRound', costPoints: 0 | 1 | 2 = 0): SkipRule =>
  ({ mode: 'limited', limit, scope, costPoints })

export function seeded(seed = 7) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 2 ** 32
    return seed / 2 ** 32
  }
}

export function makePackage(opts: { rules?: RoundRules | SkipRule; words?: string[]; turnSeconds?: number } = {}): GamePackage {
  const words = opts.words ?? Array.from({ length: 12 }, (_, i) => `palavra ${i + 1}`)
  const rules = opts.rules ?? FREE
  return {
    version: 1, gameId: 'g1', roomCode: 'ABC234', turnSeconds: opts.turnSeconds ?? 60,
    rules: Array.isArray(rules) ? rules : uniformRules(rules),
    teams: [
      { name: 'Coral', players: [{ id: 'ju', name: 'Ju' }, { id: 'gu', name: 'Gu' }] },
      { name: 'Turquesa', players: [{ id: 'bia', name: 'Bia' }, { id: 'leo', name: 'Leo' }] },
    ],
    startingTeam: 0, queues: [['ju', 'gu'], ['bia', 'leo']],
    cards: words.map((text, i) => ({ id: `c${i + 1}`, text })),
  }
}

/** Condutor com relógio falso. Entre ações passa mais que a janela de toque duplo. */
export class Driver {
  now = 1_000_000
  s: GameState
  rejected: Rejection | undefined
  private rng = seeded()
  constructor(pkg = makePackage()) { this.s = createGame(pkg) }

  /** Aplica sem avançar o relógio. */
  raw(a: Action) {
    const r = reduce(this.s, a, { now: this.now, rng: this.rng })
    this.s = r.state
    this.rejected = r.rejected
    return this
  }
  do(a: Action) {
    this.now += TAP_GUARD_MS
    return this.raw(a)
  }
  wait(ms: number) { this.now += ms; return this }
  hit() { return this.do({ type: 'HIT', turnId: this.s.turnId, cardId: this.s.pending[0]! }) }
  skip() { return this.do({ type: 'SKIP', turnId: this.s.turnId, cardId: this.s.pending[0]! }) }
  undo() { return this.do({ type: 'UNDO', turnId: this.s.turnId }) }
  countdown() { return this.wait(COUNTDOWN_MS).raw({ type: 'TICK' }) }
  begin() {
    if (this.s.phase === 'preview') this.do({ type: 'START' })
    return this.do({ type: 'TAKE_PHONE' }).do({ type: 'BEGIN' }).countdown()
  }
  timeout() { this.now = this.s.deadline!; return this.raw({ type: 'TICK' }) }
  next() { return this.do({ type: 'CONTINUE' }) }
  /** Vence o tempo e chega ao turno do outro time. */
  otherTurn() { return this.timeout().next().begin() }
  clearRound() {
    while (this.s.phase === 'turn') this.hit()
    return this
  }
}
