import { describe, expect, it } from 'vitest'
import { createGame, activePlayer, skipBlock, skipsLeft, spreadRepeats, tally, timeLeft, winner, type GameState } from '../../shared/engine.ts'
import { shuffle } from '../../shared/random.ts'
import type { RoundRules } from '../../shared/rules.ts'
import { Driver, FREE, limited, makePackage, NONE, seeded } from './helpers.ts'

function checkInvariants(s: GameState) {
  const guessed = s.hits.filter((h) => h.round === s.round).map((h) => h.cardId)
  if (s.phase !== 'final') {
    expect([...s.pending, ...guessed].sort()).toEqual(s.pkg.cards.map((c) => c.id).sort())
  }
}

describe('partida completa', () => {
  it('12 papelitos rendem 12 acertos por rodada e 60 no fim', () => {
    const d = new Driver()
    for (let round = 0; round < 5; round++) {
      expect(d.s.round).toBe(round)
      expect(d.s.pending).toHaveLength(12)
      d.begin().clearRound()
      expect(d.s.phase).toBe('roundSummary')
      expect(tally(d.s, { round }).hits).toBe(12)
      d.next()
    }
    expect(d.s.phase).toBe('final')
    // Times alternam as rodadas inteiras: a primeira equipe fica com três.
    expect([tally(d.s, { team: 0 }).net, tally(d.s, { team: 1 }).net]).toEqual([36, 24])
    expect(winner(d.s)).toBe(0)
  })

  it('mantém os invariantes em partidas aleatórias com pulos, pausas e desfazer', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const rng = seeded(seed)
      const rules: RoundRules = [NONE, limited(1, 'turn'), limited(3, 'teamRound', 1), { ...FREE, costPoints: 2 }, limited(2, 'turn', 1)]
      const d = new Driver(makePackage({ rules, words: ['a', 'A', 'b', 'c', 'c', 'd', 'e', 'f'] }))
      for (let i = 0; i < 5000 && d.s.phase !== 'final'; i++) {
        const r = rng()
        if (d.s.phase === 'turn') {
          if (d.s.concealed) d.do({ type: 'REVEAL' })
          else if (r < 0.45) d.hit()
          else if (r < 0.65) d.skip()
          else if (r < 0.72) d.undo()
          else if (r < 0.78) d.do({ type: 'PAUSE' })
          else if (r < 0.80) d.do({ type: 'CONCEAL' })
          else if (r < 0.84) d.do({ type: 'COVER' })
          else d.wait(rng() * 30_000).raw({ type: 'TICK' })
        } else if (d.s.phase === 'paused') d.do({ type: r < 0.6 ? 'RESUME' : 'PASS' })
        else if (d.s.phase === 'countdown') d.countdown()
        else if (d.s.phase === 'turnSummary' || d.s.phase === 'roundSummary') r < 0.2 ? d.undo() : d.next()
        else d.begin()
        checkInvariants(d.s)
      }
      expect(d.s.phase).toBe('final')
      for (let round = 0; round < 5; round++) expect(tally(d.s, { round }).hits).toBe(8)
      const total = tally(d.s, {})
      expect(tally(d.s, { team: 0 }).net + tally(d.s, { team: 1 }).net).toBe(5 * 8 - total.discount)
    }
  })

  it('31 a 29 com dois descontos de 1 no primeiro time vira empate em 29', () => {
    const d = new Driver(makePackage({ rules: { ...FREE, costPoints: 1 } }))
    // R1: Coral 12. R2: Turquesa 11, Coral 1. R3: Turquesa 12. R4: Coral 12. R5: 6 a 6.
    d.begin().skip().skip().clearRound().next().begin()
    for (let i = 0; i < 11; i++) d.hit()
    d.otherTurn().clearRound().next().begin().clearRound().next().begin().clearRound().next().begin()
    for (let i = 0; i < 6; i++) d.hit()
    d.otherTurn().clearRound().next()
    expect(d.s.phase).toBe('final')
    expect([tally(d.s, { team: 0 }).hits, tally(d.s, { team: 1 }).hits]).toEqual([31, 29])
    expect([tally(d.s, { team: 0 }).net, tally(d.s, { team: 1 }).net]).toEqual([29, 29])
    expect(tally(d.s, {}).net).toBe(58)
    expect(winner(d.s)).toBeNull()
  })

  it('revanche zera tudo e mantém palavras, times e regras', () => {
    const d = new Driver(makePackage({ rules: limited(2, 'teamRound', 1) }))
    for (let r = 0; r < 5; r++) d.begin().skip().clearRound().next()
    const before = d.s
    d.do({ type: 'REMATCH' })
    expect(d.s.phase).toBe('preview')
    expect(d.s.pkg).toBe(before.pkg)
    expect(d.s.matchId).not.toBe(before.matchId)
    expect(tally(d.s, {})).toEqual({ hits: 0, skips: 0, discount: 0, net: 0 })
    expect(skipsLeft(d.s)).toBe(2)
    expect(timeLeft(d.s, d.now)).toBe(60_000)
    expect([...d.s.pending].sort()).toEqual(before.pkg.cards.map((c) => c.id).sort())
    d.begin()
    expect(d.s.phase).toBe('turn')
  })
})

describe('cronômetro', () => {
  it('5 acertos em 23 s deixam 37 s e não reiniciam o prazo', () => {
    const d = new Driver().begin()
    const start = d.now
    for (let i = 0; i < 5; i++) d.hit()
    d.now = start + 23_000
    expect(timeLeft(d.s, d.now)).toBe(37_000)
    expect(d.s.deadline).toBe(start + 60_000)
  })

  it('a contagem preparatória não consome tempo e entra junto com a palavra', () => {
    const d = new Driver().do({ type: 'START' }).do({ type: 'TAKE_PHONE' }).do({ type: 'BEGIN' })
    d.wait(2999).raw({ type: 'TICK' })
    expect(d.s.phase).toBe('countdown')
    d.wait(1).raw({ type: 'TICK' })
    expect(d.s.phase).toBe('turn')
    expect(timeLeft(d.s, d.now)).toBe(60_000)
  })

  it('no instante zero prevalece o fim do tempo e o acerto não vale', () => {
    const d = new Driver().begin()
    const open = d.s.pending[0]!
    d.now = d.s.deadline!
    d.raw({ type: 'HIT', turnId: d.s.turnId, cardId: open })
    expect(d.rejected).toBe('expired')
    expect(d.s.phase).toBe('turnSummary')
    expect(d.s.hits).toHaveLength(0)
    expect(d.s.pending.at(-1)).toBe(open)
  })

  it('processa o fim do tempo uma única vez', () => {
    const d = new Driver().begin().timeout()
    const after = d.s
    d.raw({ type: 'TICK' }).raw({ type: 'TICK' })
    expect(d.s).toBe(after)
  })

  it('pausa conserva o saldo e a retomada passa por nova preparação', () => {
    const d = new Driver().begin().wait(20_000)
    d.raw({ type: 'PAUSE' })
    expect(d.s.remainingMs).toBe(40_000)
    d.wait(500_000).do({ type: 'RESUME' }).countdown()
    expect(timeLeft(d.s, d.now)).toBe(40_000)
  })

  it('tela bloqueada mantém o prazo, esconde a carta e exige revelar', () => {
    const d = new Driver().begin().do({ type: 'CONCEAL' })
    const { deadline } = d.s
    d.wait(10_000).hit()
    expect(d.rejected).toBe('concealed')
    d.do({ type: 'REVEAL' })
    expect(d.s.deadline).toBe(deadline)
    d.do({ type: 'CONCEAL' })
    d.now = deadline! + 90_000
    d.raw({ type: 'TICK' })
    expect(d.s.phase).toBe('turnSummary')
  })

  it('preparação interrompida volta para a entrega, ou para a pausa se era retomada', () => {
    const d = new Driver().do({ type: 'START' }).do({ type: 'TAKE_PHONE' }).do({ type: 'BEGIN' }).raw({ type: 'CONCEAL' })
    expect(d.s.phase).toBe('handoff')
    d.begin().wait(10_000).raw({ type: 'PAUSE' })
    const saved = d.s.remainingMs
    d.do({ type: 'RESUME' }).raw({ type: 'RELOAD' })
    expect(d.s.phase).toBe('paused')
    expect(d.s.remainingMs).toBe(saved)
  })
})

describe('pulos', () => {
  it('regra padrão: vários pulos não mexem no tempo nem no placar', () => {
    const d = new Driver().begin()
    const { deadline } = d.s
    for (let i = 0; i < 15; i++) d.skip()
    expect(d.s.deadline).toBe(deadline)
    expect(tally(d.s, {}).net).toBe(0)
    expect(d.s.pending).toHaveLength(12)
    expect(skipsLeft(d.s)).toBeNull()
  })

  it.each([
    ['skip_disabled', NONE, 0],
    ['skip_quota', limited(1, 'turn', 2), 1],
  ] as const)('%s: evento rejeitado sem mudar nada', (reason, rule, uses) => {
    const d = new Driver(makePackage({ rules: rule })).begin()
    for (let i = 0; i < uses; i++) d.skip()
    const before = d.s
    d.skip()
    expect(d.rejected).toBe(reason)
    expect(d.s).toBe(before)
  })

  it('última carta não pode ser pulada', () => {
    const d = new Driver(makePackage({ words: ['a', 'b'] })).begin().hit()
    expect(skipBlock(d.s)).toBe('skip_last_card')
    const before = d.s
    d.skip()
    expect(d.s).toBe(before)
  })

  it('2 por turno: terceiro bloqueado e cota renovada no turno seguinte', () => {
    const d = new Driver(makePackage({ rules: limited(2, 'turn') })).begin().skip().skip().skip()
    expect(d.rejected).toBe('skip_quota')
    d.otherTurn()
    expect(skipsLeft(d.s)).toBe(2)
  })

  it('3 por equipe na rodada: a sobra é do time e reinicia na rodada seguinte', () => {
    const d = new Driver(makePackage({ rules: limited(3, 'teamRound') })).begin().skip().skip()
    d.otherTurn()
    expect(d.s.activeTeam).toBe(1)
    expect(skipsLeft(d.s)).toBe(3)
    d.otherTurn()
    expect(activePlayer(d.s).name).toBe('Gu')
    // Recarga e pausa não renovam a cota.
    d.s = JSON.parse(JSON.stringify(d.s))
    d.raw({ type: 'RELOAD' }).do({ type: 'REVEAL' }).do({ type: 'PAUSE' }).do({ type: 'RESUME' }).countdown()
    expect(skipsLeft(d.s)).toBe(1)
    d.clearRound().next().begin().otherTurn()
    expect(d.s.activeTeam).toBe(0)
    expect(skipsLeft(d.s)).toBe(3)
  })

  it('custo 2 com placar zerado dá −2, e desfazer restaura carta, saldo e cota sem devolver tempo', () => {
    const d = new Driver(makePackage({ rules: limited(2, 'turn', 2) })).begin()
    const { pending, deadline } = d.s
    d.skip()
    expect(tally(d.s, { team: 0 }).net).toBe(-2)
    expect(skipsLeft(d.s)).toBe(1)
    d.undo()
    expect(tally(d.s, { team: 0 }).net).toBe(0)
    expect(skipsLeft(d.s)).toBe(2)
    expect(d.s.pending).toEqual(pending)
    expect(d.s.deadline).toBe(deadline)
    d.undo()
    expect(d.rejected).toBe('nothing_to_undo')
  })

  it('toque duplo gera uma mudança, um pulo e uma cobrança', () => {
    const d = new Driver(makePackage({ rules: { ...FREE, costPoints: 1 } })).begin()
    const first = d.s.pending[0]!
    d.skip()
    const { s } = d
    // Mesmo evento repetido, e também um segundo toque já mirando a carta nova.
    d.wait(80).raw({ type: 'SKIP', turnId: s.turnId, cardId: first })
    d.raw({ type: 'SKIP', turnId: s.turnId, cardId: s.pending[0]! })
    expect(d.rejected).toBe('double_tap')
    expect(d.s).toBe(s)
    d.do({ type: 'SKIP', turnId: s.turnId, cardId: first })
    expect(d.rejected).toBe('stale')
    expect(d.s.skips).toHaveLength(1)
  })

  it('exemplo personalizado da seção 2, com descontos preservados entre rodadas', () => {
    const rules: RoundRules = [NONE, limited(1, 'turn'), limited(3, 'teamRound', 1), { ...FREE, costPoints: 2 }]
    const d = new Driver(makePackage({ rules })).begin().skip()
    expect(d.rejected).toBe('skip_disabled')
    d.clearRound().next().begin().skip().skip()
    expect(d.rejected).toBe('skip_quota')
    d.clearRound().next().begin().skip().skip().skip().skip()
    expect(d.rejected).toBe('skip_quota')
    expect(tally(d.s, { team: 0 }).discount).toBe(3)
    d.clearRound().next().begin()
    expect(tally(d.s, { team: 0 }).net).toBe(12 + 12 - 3)
    d.skip().skip()
    expect(tally(d.s, { team: 1, round: 3 }).discount).toBe(4)
  })

  it('partida antiga sem regras usa pulos livres sem desconto', () => {
    const old = { ...makePackage(), rules: undefined } as unknown as ReturnType<typeof makePackage>
    expect(createGame(old).pkg.rules).toEqual([FREE, FREE, FREE, FREE, FREE])
  })

  it('partida criada com quatro rodadas termina na quarta, com as regras dela', () => {
    const rules: RoundRules = [NONE, limited(1, 'turn'), limited(3, 'teamRound', 1), FREE]
    const d = new Driver(makePackage({ rules }))
    expect(d.s.pkg.rules).toEqual(rules)
    for (let r = 0; r < 4; r++) d.begin().clearRound().next()
    expect(d.s.phase).toBe('final')
    d.do({ type: 'REMATCH' })
    expect(d.s.pkg.rules).toHaveLength(4)
  })
})

describe('troca de turno e desfazer', () => {
  it('passar a vez e fim do tempo não cobram e mantêm a carta pendente', () => {
    const d = new Driver(makePackage({ rules: { ...FREE, costPoints: 2 } })).begin().hit()
    const open = d.s.pending[0]!
    d.do({ type: 'PAUSE' }).do({ type: 'PASS' })
    expect(d.s.turnEnd).toBe('passed')
    expect(d.s.pending).toContain(open)
    expect(tally(d.s, { team: 0 })).toEqual({ hits: 1, skips: 0, discount: 0, net: 1 })
    d.next()
    expect(d.s.activeTeam).toBe(1)
    expect(d.s.phase).toBe('handoff')
  })

  it('cada fila avança só quando o próprio time joga', () => {
    const d = new Driver().begin()
    const seen = [activePlayer(d.s).name]
    for (let i = 0; i < 4; i++) seen.push(activePlayer(d.otherTurn().s).name)
    expect(seen).toEqual(['Ju', 'Bia', 'Gu', 'Leo', 'Ju'])
  })

  it('quem fecha a rodada cede a abertura da próxima, com tempo integral', () => {
    const d = new Driver().begin().clearRound().next()
    expect(d.s.round).toBe(1)
    expect(d.s.activeTeam).toBe(1)
    d.begin()
    expect(timeLeft(d.s, d.now)).toBe(60_000)
    expect(d.s.pending).toHaveLength(12)
  })

  it('desfazer o último acerto da rodada dentro do prazo retoma escondido, sem devolver tempo', () => {
    const d = new Driver(makePackage({ words: ['a', 'b'] })).begin().hit().hit()
    const { deadline } = d.s
    expect(d.s.phase).toBe('roundSummary')
    d.wait(5000).undo()
    expect(d.s).toMatchObject({ phase: 'turn', concealed: true, deadline })
    expect(d.s.pending).toHaveLength(1)
  })

  it('desfazer o último acerto depois do prazo devolve a palavra e passa ao outro time', () => {
    const d = new Driver(makePackage({ words: ['a', 'b'] })).begin().hit().hit()
    d.now = d.s.deadline! + 1
    d.undo()
    expect(d.s.phase).toBe('turnSummary')
    expect(d.s.hits).toHaveLength(1)
    d.next()
    expect(d.s).toMatchObject({ round: 0, activeTeam: 1, phase: 'handoff' })
  })

  it('desfazer no resumo do turno devolve o papelito; depois da transição não dá mais', () => {
    const d = new Driver().begin().hit()
    const card = d.s.hits[0]!.cardId
    d.timeout().undo()
    expect(d.s.hits).toHaveLength(0)
    expect(d.s.pending).toContain(card)
    expect(d.s.pending).toHaveLength(12)
    d.next().begin().hit().timeout().next().undo()
    expect(d.rejected).toBe('phase')
  })
})

describe('textos repetidos', () => {
  const text = (id: string, words: string[]) => words[Number(id.slice(1)) - 1]!.toLowerCase()

  it('só ficam vizinhos quando não há alternativa', () => {
    const words = ['a', 'a', 'A', 'b', 'c']
    for (let seed = 1; seed < 60; seed++) {
      const order = spreadRepeats(shuffle(makePackage({ words }).cards, seeded(seed))).map((id) => text(id, words))
      order.forEach((t, i) => i && expect(t).not.toBe(order[i - 1]))
    }
  })

  it('acerto e pulo antecipam uma carta de texto diferente', () => {
    const words = ['a', 'b', 'A']
    const d = new Driver(makePackage({ words })).begin()
    d.s = { ...d.s, pending: ['c1', 'c3', 'c2'] }
    d.skip()
    expect(d.s.pending[0]).toBe('c2')
    checkInvariants(d.s)
  })
})

describe('esconder a palavra', () => {
  it('escondida depois de vista aceita acerto; a próxima chega escondida e travada', () => {
    const d = new Driver().begin().do({ type: 'COVER' })
    const [first, second] = d.s.pending
    d.hit()
    expect(d.s.hits.map((h) => h.cardId)).toEqual([first])
    expect(d.s).toMatchObject({ concealed: true, cover: 'new' })
    expect(d.s.pending[0]).toBe(second)
    d.hit()
    expect(d.rejected).toBe('concealed')
    d.skip()
    expect(d.rejected).toBe('concealed')
    expect(d.s.hits).toHaveLength(1)
    d.do({ type: 'REVEAL' }).hit()
    expect(d.s.hits).toHaveLength(2)
    // Vista no momento do acerto: a seguinte volta a aparecer direto.
    expect(d.s).toMatchObject({ concealed: false, cover: null })
  })

  it('acerto no instante em que a palavra se esconde conta, e o segundo toque não', () => {
    const d = new Driver().begin().do({ type: 'COVER' })
    const hit = { type: 'HIT' as const, turnId: d.s.turnId, cardId: d.s.pending[0]! }
    d.wait(50).raw(hit)
    expect(d.s.hits).toHaveLength(1)
    d.wait(50).raw({ ...hit, cardId: d.s.pending[0]! })
    expect(d.rejected).toBe('double_tap')
    expect(d.s.hits).toHaveLength(1)
  })

  it('pular escondida também traz a próxima travada, e desfazer não expõe a que volta', () => {
    const d = new Driver().begin().do({ type: 'COVER' })
    const first = d.s.pending[0]
    d.skip()
    expect(d.s).toMatchObject({ concealed: true, cover: 'new' })
    d.undo()
    expect(d.s.pending[0]).toBe(first)
    expect(d.s).toMatchObject({ concealed: true, cover: null, skips: [] })
  })

  it('pausa mantém escondida; turno novo e fim de rodada começam visíveis', () => {
    const d = new Driver().begin().do({ type: 'COVER' }).do({ type: 'PAUSE' }).do({ type: 'RESUME' }).countdown()
    expect(d.s).toMatchObject({ phase: 'turn', concealed: true })
    d.otherTurn()
    expect(d.s).toMatchObject({ phase: 'turn', concealed: false, cover: null })
    while (d.s.pending.length > 1) d.hit()
    d.do({ type: 'COVER' }).hit()
    expect(d.s).toMatchObject({ phase: 'roundSummary', concealed: false, cover: null })
  })
})
