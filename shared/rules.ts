import { BASE_ROUND_COUNT, DEFAULT_SKIP_RULE, ROUND_COUNT, ROUNDS, SKIP_COSTS, SKIP_LIMIT } from './config.ts'

export interface SkipRule {
  mode: 'disabled' | 'unlimited' | 'limited'
  limit: number | null
  scope: 'turn' | 'teamRound' | null
  costPoints: 0 | 1 | 2
}
/** Uma regra por rodada. O tamanho define quantas rodadas a partida tem. */
export type RoundRules = [SkipRule, ...SkipRule[]]

export function isValidRule(r: unknown): r is SkipRule {
  if (typeof r !== 'object' || r === null) return false
  const { mode, limit, scope, costPoints } = r as Record<string, unknown>
  if (!(SKIP_COSTS as readonly unknown[]).includes(costPoints)) return false
  if (mode === 'limited') {
    return (
      Number.isInteger(limit) &&
      (limit as number) >= SKIP_LIMIT.min &&
      (limit as number) <= SKIP_LIMIT.max &&
      (scope === 'turn' || scope === 'teamRound')
    )
  }
  if (limit !== null || scope !== null) return false
  return mode === 'unlimited' || (mode === 'disabled' && costPoints === 0)
}

export const isValidRoundRules = (r: unknown): r is RoundRules =>
  Array.isArray(r) && r.length >= BASE_ROUND_COUNT && r.length <= ROUND_COUNT && r.every(isValidRule)

export const sameRule = (a: SkipRule, b: SkipRule) =>
  a.mode === b.mode && a.limit === b.limit && a.scope === b.scope && a.costPoints === b.costPoints

export const uniformRules = (r: SkipRule, rounds: number = BASE_ROUND_COUNT): RoundRules =>
  Array.from({ length: rounds }, () => ({ ...r })) as RoundRules
export const areUniform = (rules: RoundRules) => rules.every((r) => sameRule(r, rules[0]))

/** Partidas de versões sem o campo de regras jogam com pulos livres sem desconto. */
export const rulesOrDefault = (r: unknown): RoundRules =>
  isValidRoundRules(r) ? r : uniformRules(DEFAULT_SKIP_RULE)

export function describeRule(r: SkipRule): string {
  if (r.mode === 'disabled') return 'Sem pulos'
  const amount =
    r.mode === 'unlimited'
      ? 'Pulos livres'
      : `${r.limit} ${r.limit === 1 ? 'pulo' : 'pulos'} ${r.scope === 'turn' ? 'por turno' : 'por equipe na rodada'}`
  return `${amount}, ${r.costPoints === 0 ? 'sem desconto' : `−${r.costPoints} pt cada`}`
}

export const describeRounds = (rules: RoundRules): string =>
  [String(rules.length), ...ROUNDS.slice(BASE_ROUND_COUNT, rules.length).map((r) => `com ${r.name}`)].join(', ')
