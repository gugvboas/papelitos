import { describe, expect, it } from 'vitest'
import { closeBlockers } from '../../shared/lobby.ts'
import { isValidRoundRules, isValidRule } from '../../shared/rules.ts'
import { checkWords, isValidCode, isValidName, normalizeCode } from '../../shared/text.ts'
import { FREE, limited, NONE } from './helpers.ts'

describe('regras de pulo', () => {
  it('aceita as combinações previstas', () => {
    for (const r of [FREE, NONE, limited(1, 'turn'), limited(10, 'teamRound', 2)]) expect(isValidRule(r)).toBe(true)
  })
  it('rejeita as demais', () => {
    const bad = [
      { ...NONE, costPoints: 1 }, { ...FREE, limit: 2 }, { ...FREE, scope: 'turn' }, { ...FREE, costPoints: 3 },
      limited(0, 'turn'), limited(11, 'turn'), limited(1.5, 'turn'), { ...limited(2, 'turn'), scope: null }, { ...FREE, mode: 'x' }, null,
    ]
    for (const r of bad) expect(isValidRule(r)).toBe(false)
    for (const [n, ok] of [[3, false], [4, true], [5, true], [6, false]] as const) {
      expect(isValidRoundRules(Array(n).fill(FREE))).toBe(ok)
    }
  })
})

describe('textos', () => {
  it('compara sem caixa nem espaços extras e preserva acentos', () => {
    expect(checkWords(['Pão  de queijo', ' pão de QUEIJO '])).toEqual([null, 'duplicate'])
    expect(checkWords(['avô', 'avó'])).toEqual([null, null])
    expect(checkWords(['  ', 'x'.repeat(61), 'x'.repeat(60)])).toEqual(['empty', 'too_long', null])
  })
  it('valida nomes e códigos', () => {
    expect(isValidName(' ')).toBe(false)
    expect(isValidName('a'.repeat(24))).toBe(true)
    expect(isValidName('a'.repeat(25))).toBe(false)
    expect(isValidCode(normalizeCode('abc-234'))).toBe(true)
    expect(isValidCode('ABC1O0')).toBe(false)
  })
})

it('diz o que falta para fechar', () => {
  const m = (name: string, team: 0 | 1, ready: boolean) => ({ name, team, ready })
  expect(closeBlockers([m('Ju', 0, true), m('Gu', 0, false), m('Bia', 1, true)], ['Coral', 'Turquesa']))
    .toEqual(['Time Turquesa: falta 1 pessoa', 'Faltam as palavras de Gu'])
})
