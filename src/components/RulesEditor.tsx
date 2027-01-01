import { useState } from 'react'
import { DEFAULT_SKIP_RULE, ROUNDS, SKIP_LIMIT } from '../../shared/config.ts'
import { areUniform, describeRule, uniformRules, type RoundRules, type SkipRule } from '../../shared/rules.ts'
import { Choice, Confirm } from './ui.tsx'

const MODES = [
  { value: 'disabled', label: 'Sem pulos' },
  { value: 'unlimited', label: 'Livres' },
  { value: 'limited', label: 'Limitados' },
] as const
const SCOPES = [
  { value: 'turn', label: 'Por turno' },
  { value: 'teamRound', label: 'Por equipe na rodada' },
] as const
const COSTS = [
  { value: 0, label: 'Sem desconto' },
  { value: 1, label: '−1 ponto' },
  { value: 2, label: '−2 pontos' },
] as const

function withMode(rule: SkipRule, mode: SkipRule['mode']): SkipRule {
  if (mode === 'disabled') return { mode, limit: null, scope: null, costPoints: 0 }
  if (mode === 'unlimited') return { mode, limit: null, scope: null, costPoints: rule.costPoints }
  return { mode, limit: rule.limit ?? SKIP_LIMIT.default, scope: rule.scope ?? 'turn', costPoints: rule.costPoints }
}

function RuleFields({ rule, onChange }: { rule: SkipRule; onChange: (r: SkipRule) => void }) {
  const step = (d: number) => onChange({ ...rule, limit: rule.limit! + d })
  return (
    <div className="rule-fields">
      <Choice legend="Pulos" value={rule.mode} options={MODES} onChange={(m) => onChange(withMode(rule, m))} />
      {rule.mode === 'limited' && (
        <>
          <div className="stepper" role="group" aria-label="Quantidade de pulos">
            <span>Quantidade</span>
            <button type="button" aria-label="Menos um pulo" disabled={rule.limit! <= SKIP_LIMIT.min} onClick={() => step(-1)}>−</button>
            <output>{rule.limit}</output>
            <button type="button" aria-label="Mais um pulo" disabled={rule.limit! >= SKIP_LIMIT.max} onClick={() => step(1)}>+</button>
          </div>
          <Choice legend="A cota vale" value={rule.scope!} options={SCOPES} onChange={(scope) => onChange({ ...rule, scope })} />
        </>
      )}
      {rule.mode !== 'disabled' && (
        <Choice legend="Custo por pulo" value={rule.costPoints} options={COSTS} onChange={(costPoints) => onChange({ ...rule, costPoints })} />
      )}
    </div>
  )
}

export function RulesEditor({ rules, onChange }: { rules: RoundRules; onChange: (r: RoundRules) => void }) {
  const [custom, setCustom] = useState(!areUniform(rules))
  const [common, setCommon] = useState<SkipRule>(areUniform(rules) ? rules[0] : DEFAULT_SKIP_RULE)
  const [confirming, setConfirming] = useState(false)

  const useCommon = () => { setCustom(false); onChange(uniformRules(common)) }
  const toggle = () => {
    if (!custom) setCustom(true)
    else if (rules.every((r) => describeRule(r) === describeRule(common))) useCommon()
    else setConfirming(true)
  }
  return (
    <section className="rules-editor">
      {!custom && <RuleFields rule={common} onChange={(r) => { setCommon(r); onChange(uniformRules(r)) }} />}
      <label className="switch">
        <input type="checkbox" checked={custom} onChange={toggle} />
        <span>Personalizar por rodada</span>
      </label>
      {custom && ROUNDS.slice(0, rules.length).map((round, i) => (
        <details key={round.name} className="round-rule">
          <summary><strong>{i + 1}. {round.name}</strong><small>{describeRule(rules[i]!)}</small></summary>
          <RuleFields rule={rules[i]!} onChange={(r) => onChange(rules.map((old, j) => (j === i ? r : old)) as RoundRules)} />
        </details>
      ))}
      {confirming && (
        <Confirm title="Voltar à regra única?" confirm="Usar a mesma regra" onConfirm={useCommon} onClose={() => setConfirming(false)}>
          <p>As diferenças entre as rodadas serão descartadas. Todas passam a usar: {describeRule(common)}.</p>
        </Confirm>
      )}
    </section>
  )
}

export function RulesSummary({ rules }: { rules: RoundRules }) {
  if (areUniform(rules)) return <span>{describeRule(rules[0])}</span>
  return (
    <ul className="rules-summary">
      {ROUNDS.slice(0, rules.length).map((r, i) => <li key={r.name}><strong>{r.name}:</strong> {describeRule(rules[i]!)}</li>)}
    </ul>
  )
}
