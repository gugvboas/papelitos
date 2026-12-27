import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { ROUNDS, URGENT_SECONDS } from '../../shared/config.ts'
import {
  activePlayer, currentCard, currentRule, otherTeam, playerAt, skipBlock, skipsLeft, tally, timeLeft, winner,
  type Action, type GameState,
} from '../../shared/engine.ts'
import { describeRule } from '../../shared/rules.ts'
import type { TeamIndex } from '../../shared/types.ts'
import { HoldCard } from '../components/HoldCard.tsx'
import { RulesSummary } from '../components/RulesEditor.tsx'
import { Brand, Confirm, Dialog, Notice, Page } from '../components/ui.tsx'
import { api } from '../lib/api.ts'
import { deleteGame } from '../lib/gameStore.ts'
import { waitOfflineReady } from '../lib/offline.ts'
import { navigate } from '../lib/router.ts'
import { useBackGuard, useGame, useWakeLock } from '../lib/useGame.ts'

const TEAMS: TeamIndex[] = [0, 1]
const num = (n: number) => (n < 0 ? `−${-n}` : String(n))
const signed = (n: number) => (n > 0 ? `+${n}` : num(n))
const pts = (n: number) => `${num(n)} ${Math.abs(n) === 1 ? 'ponto' : 'pontos'}`
const clock = (ms: number) => {
  const s = Math.ceil(ms / 1000)
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

interface Props { s: GameState; dispatch: (a: Action) => void }

export function Game() {
  const { load, state, now, saveFailed, dispatch, retake, detach } = useGame()
  const [leaving, setLeaving] = useState(false)
  const playing = load === 'playing' && state !== null
  useWakeLock(playing && !['preview', 'final'].includes(state.phase))
  useBackGuard(playing, () => {
    if (state?.phase === 'turn') dispatch({ type: 'PAUSE' })
    else setLeaving(true)
  })

  const erase = async (to: string) => {
    detach()
    const room = state?.pkg.roomCode
    await deleteGame().catch(() => undefined)
    // Sem rede, o servidor apaga sozinho após o prazo de inatividade.
    if (room) void api.end(room).catch(() => undefined)
    navigate(to, true)
  }

  if (load === 'lost') {
    return (
      <Page>
        <Brand />
        <h1>Partida aberta em outra aba</h1>
        <p>Só uma aba comanda a partida por vez, para o placar não se dividir.</p>
        <button className="btn primary big" onClick={retake}>Jogar nesta aba</button>
        <button className="btn link" onClick={() => navigate('/', true)}>Ir para o início</button>
      </Page>
    )
  }
  if (load === 'unreadable') {
    return (
      <Page>
        <Brand />
        <h1>Não consegui ler a partida</h1>
        <p>O navegador bloqueou o armazenamento deste aparelho. Feche outras abas do jogo, saia do modo anônimo e tente de novo. Com internet, a sala fechada também devolve o pacote inicial.</p>
        <button className="btn primary big" onClick={retake}>Tentar de novo</button>
      </Page>
    )
  }
  if (load === 'missing') {
    return (
      <Page>
        <Brand />
        <h1>Nenhuma partida neste aparelho</h1>
        <button className="btn primary big" onClick={() => navigate('/', true)}>Ir para o início</button>
      </Page>
    )
  }
  if (!playing) return <Page><Notice>Abrindo a partida…</Notice></Page>

  const props = { s: state, dispatch }
  const leave = () => setLeaving(true)
  return (
    <>
      {saveFailed && <div className="save-failed" role="alert">Não consegui gravar o último lance. Não recarregue a página; libere espaço no aparelho.</div>}
      {state.phase === 'preview' && <Preview {...props} onLeave={leave} />}
      {state.phase === 'handoff' && <Handoff {...props} onLeave={leave} />}
      {state.phase === 'ready' && <Ready {...props} />}
      {state.phase === 'countdown' && <Countdown s={state} now={now} />}
      {state.phase === 'turn' && <Turn {...props} now={now} />}
      {state.phase === 'paused' && <Paused {...props} onLeave={leave} />}
      {state.phase === 'turnSummary' && <TurnSummary {...props} />}
      {state.phase === 'roundSummary' && <RoundSummary {...props} />}
      {state.phase === 'final' && <Final {...props} onNewRoom={() => void erase('/criar')} onLeave={leave} />}
      {leaving && (
        <Dialog title="Sair da partida?" onClose={() => setLeaving(false)} actions={
          <>
            <button className="btn primary" onClick={() => setLeaving(false)}>Ficar na partida</button>
            <button className="btn" onClick={() => navigate('/', true)}>Sair e continuar depois</button>
            <button className="btn danger" onClick={() => void erase('/')}>Apagar a partida</button>
          </>
        }>
          <p>Saindo, a partida fica salva só neste aparelho. Apagar remove palavras e placar daqui e encerra a sala: não dá para retomar.</p>
        </Dialog>
      )}
    </>
  )
}

const TeamName = ({ s, t }: { s: GameState; t: TeamIndex }) => <span className={`team-name team-${t}`}>Time {s.pkg.teams[t].name}</span>
const roundLabel = (s: GameState) => `Rodada ${s.round + 1} de ${ROUNDS.length} · ${ROUNDS[s.round]!.name}`

function Preview({ s, dispatch, onLeave }: Props & { onLeave: () => void }) {
  const [offline, setOffline] = useState<boolean | null>(null)
  useEffect(() => {
    let alive = true
    void waitOfflineReady().then((ok) => alive && setOffline(ok))
    return () => { alive = false }
  }, [])
  return (
    <Page footer={<button className="btn primary big" onClick={() => dispatch({ type: 'START' })}>Iniciar partida</button>}>
      <Brand />
      <h1>Pronto para jogar</h1>
      <ul className="checks">
        <li className="ok">Os {s.pkg.cards.length} papelitos estão gravados neste aparelho. A partida segue sem internet.</li>
        {offline === null && <li>Verificando a recarga sem internet…</li>}
        {offline === true && <li className="ok">Recarregar a página sem internet também funciona.</li>}
        {offline === false && <li className="warn">Recarga sem internet indisponível aqui. Mantenha esta página aberta ou recarregue com conexão. Ela exige HTTPS.</li>}
      </ul>
      <p className="lead">Quem começa: <TeamName s={s} t={s.activeTeam} /></p>
      <div className="teams">
        {TEAMS.map((t) => (
          <div key={t} className={`team-box team-${t}`}>
            <h3>Time {s.pkg.teams[t].name}</h3>
            <ol>{s.queues[t].map((_, i) => <li key={i}>{playerAt(s, t, i).name}</li>)}</ol>
          </div>
        ))}
      </div>
      <dl className="facts">
        <div><dt>Turno</dt><dd>{s.pkg.turnSeconds} segundos</dd></div>
        <div><dt>Pulos</dt><dd><RulesSummary rules={s.pkg.rules} /></dd></div>
      </dl>
      <button className="btn link" onClick={onLeave}>Sair</button>
    </Page>
  )
}

function Handoff({ s, dispatch, onLeave }: Props & { onLeave: () => void }) {
  const player = activePlayer(s)
  return (
    <div className={`stage team-bg-${s.activeTeam}`}>
      <button className="corner" onClick={onLeave}>Sair</button>
      <div className="stage-middle">
        <h1>Passe o celular para {player.name}</h1>
        <p className="lead">Time {s.pkg.teams[s.activeTeam].name}<br />{roundLabel(s)}</p>
        <p>{ROUNDS[s.round]!.hint}<br />{describeRule(currentRule(s))}.</p>
      </div>
      <button className="btn big on-team" onClick={() => dispatch({ type: 'TAKE_PHONE' })}>Estou com o celular</button>
    </div>
  )
}

function Ready({ s, dispatch }: Props) {
  const round = ROUNDS[s.round]!
  return (
    <div className="stage">
      <div className="stage-middle left">
        <p><TeamName s={s} t={s.activeTeam} /> · {activePlayer(s).name}</p>
        <h1>{round.name}</h1>
        <p className="rule can"><strong>Pode</strong>{round.can}</p>
        <p className="rule cannot"><strong>Não vale</strong>{round.cannot}</p>
        <p className="rule"><strong>Pulos</strong>{describeRule(currentRule(s))}.</p>
        <p className="muted">A palavra só aparece enquanto você segura a carta. Soltou, escondeu.</p>
      </div>
      <button className="btn primary big" onClick={() => dispatch({ type: 'BEGIN' })}>Começar</button>
    </div>
  )
}

function Countdown({ s, now }: { s: GameState; now: number }) {
  const n = Math.min(3, Math.max(1, Math.ceil((s.countdownEndsAt! - now) / 1000)))
  return (
    <div className="stage">
      <div className="stage-middle">
        <p className="lead">Prepare-se</p>
        <p key={n} className="countdown" role="timer">{n}</p>
      </div>
    </div>
  )
}

const BLOCKED = {
  skip_disabled: 'proibido nesta rodada',
  skip_quota: 'cota esgotada',
  skip_last_card: 'última carta',
} as const

function skipLabel(s: GameState): string {
  const block = skipBlock(s)
  const rule = currentRule(s)
  if (block === 'skip_quota') return `${BLOCKED[block]} ${rule.scope === 'turn' ? 'no turno' : 'na rodada'}`
  if (block) return BLOCKED[block]
  const parts: string[] = []
  const left = skipsLeft(s)
  if (left !== null) parts.push(`${left} ${left === 1 ? 'restante' : 'restantes'} ${rule.scope === 'turn' ? 'no turno' : 'da equipe'}`)
  if (rule.costPoints) parts.push(`−${rule.costPoints}\u00a0pt`)
  return parts.join(' · ')
}

/** Com um dedo segurando a carta, o navegador não gera clique para o segundo: ele conta ao soltar o botão. */
const tap = (act: () => void) => ({
  onClick: act,
  onPointerUp: (e: PointerEvent<HTMLButtonElement>) => {
    const b = e.currentTarget
    if (!e.isPrimary && !b.disabled && b.contains(document.elementFromPoint(e.clientX, e.clientY))) act()
  },
})

function Turn({ s, dispatch, now }: Props & { now: number }) {
  const card = currentCard(s)!
  const left = timeLeft(s, now)
  const urgent = left <= URGENT_SECONDS * 1000
  const info = skipLabel(s)
  const blocked = skipBlock(s) !== null
  const { turnId, concealed } = s
  return (
    <div className={`turn ${urgent ? 'urgent' : ''}`}>
      <header>
        <p><TeamName s={s} t={s.activeTeam} /> · {activePlayer(s).name}<br /><small>{s.round + 1} de {ROUNDS.length} · {ROUNDS[s.round]!.name}</small></p>
        <button className="btn small" onClick={() => dispatch({ type: 'PAUSE' })}>Pausar</button>
      </header>
      <div className="timer">
        <span role="timer" aria-live="off">{clock(left)}</span>
        {urgent && <strong>Acabando</strong>}
        <div className="bar"><i style={{ transform: `scaleX(${left / (s.pkg.turnSeconds * 1000)})` }} /></div>
      </div>
      <HoldCard text={card.text} concealed={concealed} onReveal={() => dispatch({ type: 'REVEAL' })} />
      <p className="hint">{ROUNDS[s.round]!.hint}</p>
      <p className="counts"><span>{s.pending.length} {s.pending.length === 1 ? 'restante' : 'restantes'}</span><span>{signed(tally(s, { turn: turnId }).net)} no turno</span></p>
      <div className="actions">
        <button className="btn skip" disabled={blocked || concealed} {...tap(() => dispatch({ type: 'SKIP', turnId, cardId: card.id }))}>
          Pular{info && <small>{info}</small>}
        </button>
        <button className="btn hit" disabled={concealed} {...tap(() => dispatch({ type: 'HIT', turnId, cardId: card.id }))}>Acertou</button>
        <button className="btn undo" disabled={!s.lastEvent} onClick={() => dispatch({ type: 'UNDO', turnId })}>
          {s.lastEvent ? `Desfazer ${s.lastEvent.kind === 'hit' ? 'acerto' : 'pulo'}` : 'Desfazer'}
        </button>
      </div>
    </div>
  )
}

function Paused({ s, dispatch, onLeave }: Props & { onLeave: () => void }) {
  const [passing, setPassing] = useState(false)
  return (
    <div className="stage">
      <div className="stage-middle">
        <h1>Pausado</h1>
        <p className="countdown small">{clock(s.remainingMs!)}</p>
        <p><TeamName s={s} t={s.activeTeam} /> · {activePlayer(s).name}<br />{roundLabel(s)}</p>
      </div>
      <div className="stack">
        <button className="btn primary big" onClick={() => dispatch({ type: 'RESUME' })}>Continuar</button>
        <button className="btn" onClick={() => setPassing(true)}>Passar a vez</button>
        <button className="btn link" onClick={onLeave}>Sair</button>
      </div>
      {passing && (
        <Confirm title="Passar a vez?" confirm="Passar a vez" onConfirm={() => dispatch({ type: 'PASS' })} onClose={() => setPassing(false)}>
          <p>O turno acaba agora, sem desconto. A carta continua no jogo e os pontos do turno ficam.</p>
        </Confirm>
      )}
    </div>
  )
}

const Scoreboard = ({ s }: { s: GameState }) => (
  <div className="scoreboard" aria-label="Placar acumulado">
    {TEAMS.map((t) => (
      <div key={t} className={`score team-bg-${t}`}>
        <span>Time {s.pkg.teams[t].name}</span>
        <strong data-testid={`score-${t}`}>{num(tally(s, { team: t }).net)}</strong>
      </div>
    ))}
  </div>
)

function UndoLast({ s, dispatch }: Props) {
  if (!s.lastEvent) return null
  return (
    <button className="btn" onClick={() => dispatch({ type: 'UNDO', turnId: s.turnId })}>
      Desfazer último {s.lastEvent.kind === 'hit' ? 'acerto' : 'pulo'}
    </button>
  )
}

function TurnSummary({ s, dispatch }: Props) {
  const turn = tally(s, { turn: s.turnId })
  const next = otherTeam(s.activeTeam)
  const timeout = s.turnEnd === 'timeout'
  const buzzed = useRef(false)
  useEffect(() => {
    if (timeout && !buzzed.current) navigator.vibrate?.([200, 100, 200])
    buzzed.current = true
  }, [timeout])
  return (
    <Page footer={
      <>
        <button className="btn primary big" onClick={() => dispatch({ type: 'CONTINUE' })}>Passar para o time {s.pkg.teams[next].name}</button>
        <UndoLast s={s} dispatch={dispatch} />
      </>
    }>
      <div role="status"><h1 className="shout">{timeout ? 'Tempo!' : 'Vez passada'}</h1></div>
      <p className="lead"><TeamName s={s} t={s.activeTeam} /> · {activePlayer(s).name}: <strong>{pts(turn.net)}</strong> no turno</p>
      <p>{turn.hits} {turn.hits === 1 ? 'acerto' : 'acertos'}, {turn.skips} {turn.skips === 1 ? 'pulo' : 'pulos'}{turn.discount > 0 && `, −${turn.discount} de desconto`}. Restam {s.pending.length} na rodada.</p>
      <Scoreboard s={s} />
    </Page>
  )
}

function RoundTable({ s, round }: { s: GameState; round?: number }) {
  const rows = [
    ['Acertos', (t: TeamIndex) => String(tally(s, { team: t, round }).hits)],
    ['Pulos', (t: TeamIndex) => String(tally(s, { team: t, round }).skips)],
    ['Descontos', (t: TeamIndex) => num(-tally(s, { team: t, round }).discount || 0)],
    ['Pontos', (t: TeamIndex) => num(tally(s, { team: t, round }).net)],
  ] as const
  return (
    <table>
      <thead><tr><td />{TEAMS.map((t) => <th key={t} scope="col" className={`team-name team-${t}`}>{s.pkg.teams[t].name}</th>)}</tr></thead>
      <tbody>{rows.map(([label, get]) => <tr key={label}><th scope="row">{label}</th>{TEAMS.map((t) => <td key={t}>{get(t)}</td>)}</tr>)}</tbody>
    </table>
  )
}

function RoundSummary({ s, dispatch }: Props) {
  const last = s.round === ROUNDS.length - 1
  return (
    <Page footer={
      <>
        <button className="btn primary big" onClick={() => dispatch({ type: 'CONTINUE' })}>{last ? 'Ver resultado final' : `Ir para ${ROUNDS[s.round + 1]!.name}`}</button>
        <UndoLast s={s} dispatch={dispatch} />
      </>
    }>
      <p>{roundLabel(s)}</p>
      <h1>Acabaram os papelitos!</h1>
      <RoundTable s={s} round={s.round} />
      <h2>Acumulado</h2>
      <Scoreboard s={s} />
      {!last && <p>Os {s.pkg.cards.length} papelitos voltam embaralhados. Quem abre é o <TeamName s={s} t={otherTeam(s.activeTeam)} />, com o tempo cheio.</p>}
    </Page>
  )
}

function Final({ s, dispatch, onNewRoom, onLeave }: Props & { onNewRoom: () => void; onLeave: () => void }) {
  const [confirming, setConfirming] = useState(false)
  const w = winner(s)
  return (
    <Page footer={
      <>
        <button className="btn primary big" onClick={() => dispatch({ type: 'REMATCH' })}>Jogar de novo com as mesmas palavras</button>
        <button className="btn" onClick={() => setConfirming(true)}>Criar outra sala</button>
      </>
    }>
      <p>Resultado final</p>
      <h1 className="shout">{w === null ? 'Empate' : <><TeamName s={s} t={w} /> venceu!</>}</h1>
      <Scoreboard s={s} />
      <table>
        <thead><tr><th scope="col">Rodada</th>{TEAMS.map((t) => <th key={t} scope="col" className={`team-name team-${t}`}>{s.pkg.teams[t].name}</th>)}</tr></thead>
        <tbody>
          {ROUNDS.map((r, i) => <tr key={r.name}><th scope="row">{i + 1}. {r.name}</th>{TEAMS.map((t) => <td key={t}>{num(tally(s, { team: t, round: i }).net)}</td>)}</tr>)}
        </tbody>
      </table>
      <h2>Somando tudo</h2>
      <RoundTable s={s} />
      <button className="btn link" onClick={onLeave}>Sair</button>
      {confirming && (
        <Confirm title="Criar outra sala?" confirm="Apagar e criar" onConfirm={onNewRoom} onClose={() => setConfirming(false)}>
          <p>As palavras e o placar desta partida serão apagados do aparelho e do servidor.</p>
        </Confirm>
      )}
    </Page>
  )
}
