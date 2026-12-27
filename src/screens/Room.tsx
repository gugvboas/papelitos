import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { LOBBY_POLL_MS, NAME_MAX } from '../../shared/config.ts'
import type { RoomView } from '../../shared/types.ts'
import { Brand, Notice, Page } from '../components/ui.tsx'
import { api, messageOf, RequestError } from '../lib/api.ts'
import { navigate } from '../lib/router.ts'
import { HostClosed, HostLobby } from './HostLobby.tsx'
import { isLending, LendPhone, LendSection } from './LendPhone.tsx'
import { readDraft, WordsForm } from './WordsForm.tsx'

type Status =
  | { kind: 'loading' }
  | { kind: 'join'; closed: boolean; removed: boolean }
  | { kind: 'gone'; message: string }
  | { kind: 'member'; view: RoomView }

export function Room({ code }: { code: string }) {
  const [status, setStatus] = useState<Status>({ kind: 'loading' })
  const [problem, setProblem] = useState('')
  const lastRequest = useRef(0)

  const refresh = useCallback(async () => {
    // Uma resposta atrasada nunca sobrescreve outra mais nova.
    const id = ++lastRequest.current
    try {
      const view = await api.room(code)
      if (id !== lastRequest.current) return
      setStatus({ kind: 'member', view })
      setProblem('')
    } catch (e) {
      if (id !== lastRequest.current) return
      if (e instanceof RequestError && e.code === 'not_member') {
        setStatus((s) => ({ kind: 'join', closed: e.extra.phase === 'closed', removed: s.kind === 'member' || (s.kind === 'join' && s.removed) }))
        setProblem('')
      } else if (e instanceof RequestError && ['room_not_found', 'room_ended', 'room_expired'].includes(e.code)) {
        setStatus({ kind: 'gone', message: e.message })
      } else setProblem(messageOf(e))
    }
  }, [code])

  const settled = status.kind === 'gone' || (status.kind === 'member' && status.view.phase === 'closed')
  useEffect(() => {
    if (settled) return
    void refresh()
    const timer = setInterval(() => { if (!document.hidden) void refresh() }, LOBBY_POLL_MS)
    const onVisible = () => { if (!document.hidden) void refresh() }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
      lastRequest.current++
    }
  }, [refresh, settled])

  const warning = problem && <Notice tone="error">{problem}</Notice>

  if (status.kind === 'loading') {
    return <Page><Brand />{warning || <Notice>Abrindo a sala…</Notice>}{problem && <button className="btn" onClick={() => void refresh()}>Tentar de novo</button>}</Page>
  }
  if (status.kind === 'gone') {
    return (
      <Page>
        <Brand />
        <h1>Sala indisponível</h1>
        <p>{status.message}</p>
        <button className="btn primary" onClick={() => navigate('/')}>Ir para o início</button>
      </Page>
    )
  }
  if (status.kind === 'join') return <Join code={code} closed={status.closed} removed={status.removed} onJoined={refresh} />

  const { view } = status
  if (view.isHost) {
    return view.phase === 'closed' ? <HostClosed code={code} /> : <HostLobby view={view} refresh={refresh} warning={warning} />
  }
  return <Guest view={view} refresh={refresh} warning={warning} />
}

function Join({ code, closed, removed, onJoined }: { code: string; closed: boolean; removed: boolean; onJoined: () => Promise<void> }) {
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [suggestion, setSuggestion] = useState('')
  const [busy, setBusy] = useState(false)

  const join = async (chosen: string) => {
    if (busy) return
    setBusy(true)
    setError('')
    setSuggestion('')
    try {
      await api.join(code, chosen)
      await onJoined()
    } catch (e) {
      setError(messageOf(e))
      if (e instanceof RequestError && typeof e.extra.suggestion === 'string') setSuggestion(e.extra.suggestion)
      setBusy(false)
    }
  }
  if (closed) {
    return (
      <Page>
        <Brand />
        <h1>A coleta já terminou</h1>
        <p>Esta sala foi fechada e a partida acontece no aparelho do anfitrião.</p>
        <button className="btn" onClick={() => navigate('/')}>Ir para o início</button>
      </Page>
    )
  }
  return (
    <Page>
      <Brand />
      <p className="room-tag">Sala <strong>{code}</strong></p>
      <h1>Como te chamam?</h1>
      {removed && <Notice>Sua inscrição foi removida pelo anfitrião. Se foi engano, entre de novo.</Notice>}
      <form className="stack" onSubmit={(e: FormEvent) => { e.preventDefault(); void join(name) }}>
        <label className="field">
          <span>Apelido</span>
          <input value={name} maxLength={NAME_MAX} required autoFocus autoComplete="nickname" onChange={(e) => setName(e.target.value)} />
        </label>
        {error && <Notice tone="error">{error}</Notice>}
        {suggestion && <button type="button" className="btn" onClick={() => { setName(suggestion); void join(suggestion) }}>Entrar como “{suggestion}”</button>}
        <button className="btn primary big" disabled={busy}>{busy ? 'Entrando…' : 'Entrar na sala'}</button>
      </form>
    </Page>
  )
}

function Guest({ view, refresh, warning }: { view: RoomView; refresh: () => Promise<void>; warning: React.ReactNode }) {
  const [lending, setLending] = useState(() => isLending(view.code))
  const me = view.members.find((m) => m.id === view.meId)!
  if (view.phase === 'closed') {
    return (
      <Page>
        <Brand />
        <h1>Pode guardar o celular</h1>
        <p className="lead">A partida vai acontecer no aparelho do anfitrião.</p>
        {readDraft(view.code, me.id) && <Notice>A sala fechou antes de você salvar a última edição. Ela não entrou na partida.</Notice>}
        <p>Você joga pelo time <strong className={`team-name team-${me.team}`}>{view.teamNames[me.team]}</strong>.</p>
        {view.members.filter((m) => m.addedByMe).map((m) => (
          <p key={m.id}>{m.name} joga pelo time <strong className={`team-name team-${m.team}`}>{view.teamNames[m.team]}</strong>.</p>
        ))}
      </Page>
    )
  }
  if (lending) return <LendPhone view={view} warning={warning} onChanged={() => void refresh()} onDone={() => setLending(false)} />
  const readyCount = view.members.filter((m) => m.ready).length
  return (
    <Page>
      <Brand />
      <p className="room-tag">Sala <strong>{view.code}</strong> · {me.name}</p>
      {warning}
      <WordsForm code={view.code} me={me.id} count={view.wordsPerPerson} ready={me.ready} onSaved={() => void refresh()} />
      <LendSection view={view} onLend={() => setLending(true)} refresh={refresh} />
      <p className="muted">{readyCount} de {view.members.length} já enviaram. Anfitrião: {view.hostName}.</p>
    </Page>
  )
}
